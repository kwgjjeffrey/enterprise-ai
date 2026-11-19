"""Deterministic import preflight and bounded-write behavior; API acceptance is separate."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('table_import', ROOT/'skill/recruitment-superpower/builder/table/import_table.py')
module = importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class TableImportTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
    def csv(self, content):
        path=self.root/'data.csv';path.write_text(content,encoding='utf-8-sig');return path
    def test_identifiers_exact_values_headers_and_multiline(self):
        path=self.csv('编号,amount,large_id,active,note\n00123,12345678901234567890.123456789,9223372036854775807,true,"a,b\nsecond line"\n00456,0.01,4,false,\n')
        plan=module.inspect_file(path)
        self.assertEqual([c['type'] for c in plan['columns']],['text','numeric','bigint','boolean','text'])
        self.assertEqual(plan['previewRows'][0],['00123','12345678901234567890.123456789','9223372036854775807','true','a,b\nsecond line'])
        self.assertEqual(plan['rowCount'],2)
    def test_entire_file_validates_an_explicit_schema_before_write(self):
        path=self.csv('amount\n1\nwrong\n')
        with patch.object(module,'function') as call:
            with self.assertRaisesRegex(ValueError,'Row 2'):module.upload_file(path,'mine',schema=[{'name':'amount','type':'numeric'}],receipt=self.root/'receipt.json')
            call.assert_not_called()
        with self.assertRaisesRegex(ValueError,'more fields'):module.inspect_file(self.csv('one\na,b\n'))
    def test_json_unions_fields_and_keeps_exact_decimals(self):
        path=self.root/'data.json';path.write_text('[{"id":"001","amount":12345678901234567890.123456789},{"id":"002","later":"field"}]')
        plan=module.inspect_file(path)
        self.assertEqual(plan['sourceHeaders'],['id','amount','later'])
        self.assertEqual(plan['previewRows'][0][1],'12345678901234567890.123456789')
    def test_batches_fit_daemon_limit_and_receipt_counts_acknowledged_rows(self):
        path=self.csv('id,note\n'+''.join(f'{i},'+('界'*80)+'\n' for i in range(1201)));sent=[]
        def api(name,params):
            self.assertLess(len(module.encoded({'operation':'action.function','asset_path':'recruitment/api/user-tables/'+name,'params':params})),128*1024)
            if name=='namespace':return {'ownerId':'owner'}
            if name=='import-begin':return {'id':'table-id','assetPath':'users/owner/tables/mine','status':'importing'}
            if name=='import-complete':return {'id':'table-id','assetPath':'users/owner/tables/mine','status':'ready','importedRows':len(sent)}
            sent.extend(params['rows']);return {'insertedRows':len(params['rows']),'importedRows':len(sent)}
        receipt=self.root/'receipt.json'
        with patch.object(module,'function',side_effect=api):result=module.upload_file(path,'mine',receipt=receipt)
        self.assertEqual(len(sent),1201);self.assertEqual(result['importedRows'],1201)
        state=json.loads(receipt.read_text());self.assertEqual(state['committedRows'],1201);self.assertEqual(state['status'],'complete')
        self.assertEqual(receipt.stat().st_mode & 0o777,0o600)
    def test_lost_batch_response_replays_without_duplicate_rows(self):
        path=self.csv('id\n1\n2\n');receipt=self.root/'receipt.json';batches={};lost=[False]
        def api(name,params):
            if name=='namespace':return {'ownerId':'owner'}
            if name=='import-begin':return {'id':'id','assetPath':'users/owner/tables/mine','status':'importing'}
            if name=='import-complete':return {'id':'id','assetPath':'users/owner/tables/mine','status':'ready','importedRows':sum(map(len,batches.values()))}
            batches.setdefault(params['index'],params['rows'])
            if not lost[0]:lost[0]=True;raise ConnectionError('lost response after commit')
            return {'insertedRows':len(params['rows']),'importedRows':sum(map(len,batches.values())),'replayed':True}
        with patch.object(module,'function',side_effect=api):
            with self.assertRaises(ConnectionError):module.upload_file(path,'mine',receipt=receipt)
            result=module.upload_file(path,'mine',receipt=receipt)
        self.assertEqual(result['importedRows'],2);self.assertEqual(len(batches),1)

    def test_legacy_receipt_requires_current_owner_table_before_resuming(self):
        path=self.csv('id\n1\n2\n');receipt=self.root/'receipt.json'
        owner=['49730002-8f0a-495c-99ee-90d2db50b1d0'];visible=[True];writes=[]
        def api(name,params):
            if name=='namespace':return {'ownerId':owner[0]}
            if name=='list':return {'tables':[{'id':'same-table','assetPath':f'users/{owner[0]}/tables/mine'}] if visible[0] else []}
            writes.append(name)
            return {'id':'same-table','assetPath':f'users/{owner[0]}/tables/mine','status':'ready','importedRows':2}
        with patch.object(module,'function',side_effect=api):
            module.upload_file(path,'mine',receipt=receipt)
            owner[0]='alice';visible[0]=False;writes.clear()
            with self.assertRaisesRegex(ValueError,'another account'):module.upload_file(path,'mine',receipt=receipt)
            self.assertEqual(writes,[])
            visible[0]=True
            result=module.upload_file(path,'mine',receipt=receipt)
        self.assertEqual(result['assetPath'],'users/alice/tables/mine')
        self.assertEqual(json.loads(receipt.read_text())['ownerId'],'alice')
        self.assertNotIn('import-batch',writes)
        self.assertEqual(json.loads(receipt.read_text())['status'],'complete')
    def test_xlsx_sheet_selection(self):
        from openpyxl import Workbook
        book=Workbook();book.active.title='Ignore';book.active.append(['wrong']);sheet=book.create_sheet('Metrics');sheet.append(['Code','Amount']);sheet.append(['001','12345678901234567890.123456789']);path=self.root/'data.xlsx';book.save(path)
        plan=module.inspect_file(path,sheet='Metrics')
        self.assertEqual(plan['worksheets'],['Ignore','Metrics']);self.assertEqual(plan['selectedSheet'],'Metrics')
        self.assertEqual(plan['previewRows'],[['001','12345678901234567890.123456789']])

if __name__=='__main__':unittest.main()
