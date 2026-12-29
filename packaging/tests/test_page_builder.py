"""Release boundaries: stale source/output, compiled modules, repeat upload and verification."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'skill/recruitment-superpower/builder/page'))
import build_page as cli
import page_project as project

class PageBuildTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);(self.root/'dist').mkdir();(self.root/'src').mkdir()
        (self.root/'src/page.tsx').write_text('export const page = true')
        self.manifest={'name':'page_test','metaData':{'remoteEntry':{'path':'','name':'remoteEntry.js','type':'module'},'publicPath':'auto'},'exposes':[{'name':'Page','assets':{'js':{'sync':['remoteEntry.js']}}}]}
        self.page={'default_view':'main','views':{'main':{}},'runtime':{'protocol':'recruitment-page','version':1,'remote':'page_test'}}
        project.write(self.root/'dist/mf-manifest.json',self.manifest);project.write(self.root/'dist/page.json',self.page)
        (self.root/'dist/remoteEntry.js').write_text('export const mount = () => () => {};')
        self.files,_,remote=project.validate_dist(self.root)
        project.write(self.root/project.STATE/'build.json',{'sourceSha256':project.source_digest(self.root),'files':self.files,'remote':remote})

    def test_changed_source_is_rejected_before_any_authenticated_call(self):
        (self.root/'src/page.tsx').write_text('changed')
        with patch.object(cli,'call') as call,self.assertRaisesRegex(ValueError,'Source changed'):
            cli.publish(self.root,'test')
        call.assert_not_called()

    def test_changed_compiled_output_is_rejected(self):
        (self.root/'dist/remoteEntry.js').write_text('changed')
        with self.assertRaisesRegex(ValueError,'Compiled output changed'):project.inspect_build(self.root)

    def test_source_and_development_entries_are_not_releasable(self):
        for filename in ['page.tsx','page.jsx','page.ts']:
            with self.subTest(filename=filename):
                p=self.root/'dist'/filename;p.write_text('source')
                with self.assertRaisesRegex(ValueError,'compiled JavaScript'):project.validate_dist(self.root)
                p.unlink()
        self.manifest['metaData']['remoteEntry']['name']='missing.js';project.write(self.root/'dist/mf-manifest.json',self.manifest)
        with self.assertRaisesRegex(ValueError,'entry is missing'):project.validate_dist(self.root)

    def test_protocol_and_remote_identity_must_agree(self):
        self.page['runtime']['remote']='other';project.write(self.root/'dist/page.json',self.page)
        with self.assertRaisesRegex(ValueError,'protocol and MF identity'):project.validate_dist(self.root)

    def test_receipts_and_dependencies_do_not_invalidate_source(self):
        project.write(self.root/project.STATE/'verification.json',{'status':'static_verified'})
        (self.root/'node_modules').mkdir();(self.root/'node_modules/cache').write_text('generated')
        project.inspect_build(self.root)

    def test_repeated_published_version_is_activated_without_file_writes(self):
        calls=[]
        def call(name,params):
            calls.append(name)
            return {'id':'build','ready':True} if name in ('begin','source-begin') else {'buildId':'build'}
        with patch.object(cli,'call',side_effect=call),contextlib.redirect_stdout(io.StringIO()):cli.publish(self.root,'test')
        self.assertEqual(calls,['begin','source-begin','activate'])

    def test_source_snapshots_exclude_local_secrets_and_build_state(self):
        (self.root/'.env').write_text('secret')
        (self.root/'credentials.json').write_text('secret')
        (self.root/'.reference').mkdir();(self.root/'.reference/old.ts').write_text('reference only')
        paths=[item['path'] for item in project.source_files(self.root)]
        self.assertEqual(paths,['src/page.tsx'])

    def test_verification_rejects_an_inactive_build(self):
        project.write(self.root/project.STATE/'publication.json',{'buildId':'build','assetPath':'users/u/pages/test'})
        with patch.object(cli,'call',return_value={'builds':[{'id':'build','active':False}]}),self.assertRaisesRegex(ValueError,'not the active build'):cli.verify(self.root)

    def test_old_uuid_publication_receipt_follows_its_identical_active_build(self):
        old='users/49730002-8f0a-495c-99ee-90d2db50b1d0/pages/test';new='users/alice/pages/test'
        project.write(self.root/project.STATE/'publication.json',{'buildId':'build','assetPath':old,'url':'https://example.test/pages/'+old})
        active={'id':'build','active':True,'assetPath':new,'namespace':'users/alice','files':self.files}
        with patch.dict(os.environ,{'ATS_PAGE_BRIDGE':'/private/sandbox-channel'}),patch.object(cli,'call',return_value={'builds':[active]}),patch.object(cli,'request',return_value={'ok':True,'verified':True}),contextlib.redirect_stdout(io.StringIO()):
            cli.verify(self.root)
        receipt=project.read(self.root/project.STATE/'publication.json')
        self.assertEqual(receipt['assetPath'],new);self.assertEqual(receipt['url'],'https://example.test/pages/'+new)
        self.assertEqual(project.read(self.root/project.STATE/'verification.json')['checkedFiles'],len(self.files))

    def test_chat_verification_uses_native_readback_and_stops_on_a_mismatch(self):
        asset='users/u/pages/test'
        project.write(self.root/project.STATE/'publication.json',{'buildId':'build','assetPath':asset,'url':'https://example.test/pages/'+asset})
        active={'id':'build','active':True,'assetPath':asset,'namespace':'users/u','files':self.files}
        with patch.dict(os.environ,{'ATS_PAGE_BRIDGE':'/private/sandbox-channel'}),patch.object(cli,'call',return_value={'builds':[active]}),patch.object(cli.subprocess,'run') as curl,patch.object(cli,'request',return_value={'ok':True,'verified':True}) as request,contextlib.redirect_stdout(io.StringIO()):
            cli.verify(self.root)
        curl.assert_not_called()
        self.assertEqual(len(request.call_args_list),len(self.files))
        self.assertTrue(all(c.args[0]['operation']=='builder.verify-file' and c.args[0]['build_id']=='build' for c in request.call_args_list))
        (self.root/project.STATE/'verification.json').unlink()
        with patch.dict(os.environ,{'ATS_PAGE_BRIDGE':'/private/sandbox-channel'}),patch.object(cli,'call',return_value={'builds':[active]}),patch.object(cli,'request',return_value={'ok':False,'error':'checksum mismatch'}),self.assertRaisesRegex(RuntimeError,'checksum mismatch'):
            cli.verify(self.root)
        self.assertFalse((self.root/project.STATE/'verification.json').exists())

    def test_static_transport_and_browser_identity_are_verified_without_persisting_rows(self):
        asset='users/u/pages/test'
        project.write(self.root/project.STATE/'publication.json',{'buildId':'build','assetPath':asset,'url':'https://example.test/pages/'+asset})
        active={'id':'build','active':True,'assetPath':asset,'namespace':'users/u','files':self.files}
        calls=[]
        def fetch(action):
            if action['operation']=='action.page':return observed
            self.assertEqual(action['operation'],'builder.verify-file')
            self.assertEqual(action['build_id'],'build')
            calls.append({key:action[key] for key in ('path','size','sha256')})
            return {'ok':True,'verified':True}
        observed={'ok':True,'buildId':'build','state':{'private_row':'not-in-receipt'}}
        with patch.dict(os.environ,{'ATS_PAGE_BRIDGE':''}),patch.object(cli,'call',return_value={'builds':[active]}),patch.object(cli.subprocess,'run') as curl,patch.object(cli,'request',side_effect=fetch) as request,contextlib.redirect_stdout(io.StringIO()):
            cli.verify(self.root,instance='instance')
        curl.assert_not_called()
        self.assertEqual(request.call_args.args[0]['instance_id'],'instance')
        self.assertCountEqual(calls,self.files)
        receipt=project.read(self.root/project.STATE/'verification.json')
        self.assertEqual(receipt['status'],'verified');self.assertNotIn('not-in-receipt',json.dumps(receipt))
        observed['buildId']='old-build'
        with patch.object(cli,'call',return_value={'builds':[active]}),patch.object(cli,'request',side_effect=fetch),self.assertRaisesRegex(ValueError,'another build loaded'):
            cli.verify(self.root,instance='instance')
        self.assertFalse((self.root/project.STATE/'verification.json').exists())

if __name__=='__main__':unittest.main()
