"""The web setup command must install selected components before starting them."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[2]
class BootstrapTests(unittest.TestCase):
    def run_bootstrap(self, arguments):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);(root/'bin').mkdir()
            installer=root/'fixture.py'
            installer.write_text('import os,sys,json\nwith open(os.environ["BOOTSTRAP_LOG"],"a") as f:f.write(json.dumps(sys.argv[1:])+"\\n")\n')
            curl=root/'bin/curl'
            curl.write_text('#!/bin/sh\nwhile [ "$#" -gt 0 ]; do\n if [ "$1" = -o ]; then cp "$BOOTSTRAP_FIXTURE" "$2"; exit 0; fi\n shift\ndone\nexit 2\n')
            curl.chmod(0o755)
            log=root/'calls.jsonl'
            env={**os.environ,'PATH':str(root/'bin')+os.pathsep+os.environ['PATH'],'BOOTSTRAP_LOG':str(log),'BOOTSTRAP_FIXTURE':str(installer)}
            subprocess.run(['sh',str(ROOT/'packaging/install.sh'),*arguments],env=env,check=True,capture_output=True)
            return [json.loads(line) for line in log.read_text().splitlines()]
    def test_web_default_installs_then_starts_with_the_same_configuration(self):
        args=['--origin','https://app.example','--port','4184','--no-open']
        self.assertEqual(self.run_bootstrap(args),[['install',*args],['start',*args]])
    def test_explicit_management_command_is_forwarded_once(self):
        self.assertEqual(self.run_bootstrap(['status','--home','/tmp/example']),[['status','--home','/tmp/example']])
