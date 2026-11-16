"""SQL consumers receive tables/DataFrames, exact values and explicit failures."""
import contextlib
from decimal import Decimal
import io
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

SKILL = Path(__file__).resolve().parents[2] / 'skill/recruitment-superpower'
sys.path.insert(0, str(SKILL))
from action import run_sql


def result(columns, rows, **extra):
    return {'ok': True, 'status': 200, 'assets': ['hidden-protocol-metadata'], 'data': {
        'columns': [{'name': name, 'type': kind} for name, kind in columns],
        'rows': rows, 'truncated': False, 'limit': 200, **extra}}


class SqlOutputTests(unittest.TestCase):
    def test_terminal_contains_only_results_and_escapes_control_characters(self):
        value = result([('name', 'TEXT'), ('n', 'INT8')], [['中文\n\x1b[31m', 12], [None, 0]])
        with patch.object(run_sql, 'request', return_value=value), contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(run_sql.main(['SELECT example']), 0)
        self.assertIn('中文\\n\\x1b[31m', out.getvalue())
        self.assertIn('NULL', out.getvalue())
        self.assertTrue(out.getvalue().endswith('(2 rows)\n'))
        self.assertNotIn('assets', out.getvalue())
        self.assertNotIn('hidden-protocol', out.getvalue())
        self.assertEqual(err.getvalue(), '')

    def test_error_is_not_an_empty_result_or_successful_exit(self):
        for response in [{'ok': False, 'status': 403, 'data': {'message': 'Permission denied'}}, {'ok': False, 'error': {'message': 'Permission denied'}}]:
            with patch.object(run_sql, 'request', return_value=response), contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()) as err:
                self.assertEqual(run_sql.main(['SELECT example']), 1)
            self.assertEqual(out.getvalue(), '')
            self.assertEqual(err.getvalue(), 'ERROR: Permission denied\n')

    def test_terminal_needs_no_pandas_or_site_packages(self):
        code = 'import sys;sys.path.insert(0,sys.argv[1]);from action import run_sql;m={"ok":True,"data":{"columns":[{"name":"n","type":"INT8"}],"rows":[[1]]}};run_sql.request=lambda action:m;raise SystemExit(run_sql.main(["SELECT 1"]))'
        process = subprocess.run([sys.executable, '-S', '-c', code, str(SKILL)], capture_output=True, text=True, check=True)
        self.assertIn('(1 row)', process.stdout)
        self.assertEqual(process.stderr, '')

    def test_dataframe_types_empty_columns_and_duplicate_names(self):
        import pandas as pd
        value = result([('n', 'INT8'), ('n', 'NUMERIC'), ('active', 'BOOL'), ('when', 'TIMESTAMPTZ')], [[9223372036854775807, Decimal('12345678901234567890.123456789'), True, '2026-11-16T12:00:00+08:00'], [None, None, None, None]])
        with patch.object(run_sql, 'request', return_value=value), contextlib.redirect_stdout(io.StringIO()) as output:
            frame = run_sql.run_sql('SELECT example')
        self.assertIsInstance(frame, pd.DataFrame)
        self.assertEqual(list(frame.columns), ['n', 'n', 'active', 'when'])
        self.assertEqual(str(frame.iloc[:, 0].dtype), 'Int64')
        self.assertEqual(frame.iloc[0, 0], 9223372036854775807)
        self.assertEqual(frame.iloc[0, 1], Decimal('12345678901234567890.123456789'))
        self.assertEqual(str(frame.iloc[:, 2].dtype), 'boolean')
        self.assertEqual(frame.iloc[0, 3].isoformat(), '2026-11-16T04:00:00+00:00')
        self.assertEqual(output.getvalue(), '')
        value['data']['rows'] = []
        with patch.object(run_sql, 'request', return_value=value):
            empty = run_sql.run('SELECT example WHERE false')
        self.assertEqual(empty.shape, (0, 4))
        self.assertEqual(list(empty.columns), ['n', 'n', 'active', 'when'])
        self.assertEqual(str(empty.iloc[:, 0].dtype), 'Int64')

    def test_truncation_is_visible_and_dataframe_never_silently_partial(self):
        value = result([('n', 'INT8')], [[1]], truncated=True)
        with patch.object(run_sql, 'request', return_value=value):
            with self.assertRaisesRegex(run_sql.SqlError, 'partial DataFrame'):
                run_sql.run('SELECT example')
            with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()) as err:
                self.assertEqual(run_sql.main(['SELECT example']), 2)
            self.assertIn('(1 row)', out.getvalue())
            self.assertIn('incomplete', err.getvalue())

    def test_missing_pandas_fails_before_querying(self):
        with patch.dict(sys.modules, {'pandas': None}), patch.object(run_sql, 'request') as request:
            with self.assertRaisesRegex(run_sql.SqlError, 'require pandas'):
                run_sql.run('SELECT example')
            request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
