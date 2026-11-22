#!/usr/bin/env python3
"""Launch the installed Rust daemon's native adapter acceptance probe.

This script contains no provider protocol or credentials. --send-hello explicitly
creates one native conversation with two hello turns and verifies local history
again after reconnect. WorkBuddy includes the 40-second idle regression.
"""
import argparse
import os
from pathlib import Path
import subprocess
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('agent', choices=('myflicker', 'workbuddy'))
parser.add_argument('--home', type=Path, default=Path.home()/'.local/share/recruitment-superpower')
parser.add_argument('--runtime', type=Path, help='Explicit compiled daemon for source verification')
parser.add_argument('--send-hello', action='store_true')
args = parser.parse_args()
home = args.home.expanduser().absolute()
binary = args.runtime or home/'current/skill/local-runtime/bin/ats-daemon'
command = [str(binary.absolute()), '--probe-agent', args.agent]
if args.send_hello:
    command.append('--send-hello')
env = os.environ.copy()
env['RECRUITMENT_HOME'] = str(home)
env.setdefault('RECRUITMENT_PYTHON', str(Path(sys.executable).resolve()))
raise SystemExit(subprocess.run(command, env=env).returncode)
