"""The packaged modules must scaffold and inspect data outside the source checkout."""
import importlib.util,json,subprocess,sys,tarfile,tempfile,unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('builder_release',ROOT/'packaging/release.py')
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)

class BuilderLayoutTest(unittest.TestCase):
    def test_packaged_module_entries_find_shared_helpers_templates_and_sdk(self):
        _,metadata=release.validate_source()
        files=release.skill_files(metadata)
        root_files={p for p in files if p.startswith('builder/') and p.count('/')==1}
        self.assertEqual(root_files,{'builder/SKILL.md'})
        self.assertIn('builder/page/sdk/runtime.ts',files)
        self.assertIn('builder/page/templates/talent/package.json',files)
        self.assertIn('builder/table/requirements-import.txt',files)
        with tempfile.TemporaryDirectory() as directory:
            home=Path(directory);archive=home/'skill.tgz';release.archive(archive,files)
            with tarfile.open(archive) as bundle:bundle.extractall(home/'unpacked')
            skill=home/'unpacked/package';project=home/'user-project'
            created=subprocess.run([sys.executable,str(skill/'builder/page/build_page.py'),'new',str(project),'--name','example'],cwd=home,check=True,capture_output=True,text=True)
            self.assertEqual(json.loads(created.stdout)['name'],'example')
            self.assertEqual((project/'src/sdk/runtime.ts').read_bytes(),(ROOT/'page-runtime/contracts/runtime.ts').read_bytes())
            source=home/'input.csv';source.write_text('identifier,amount\n00123,12345678901234567890.1\n')
            inspected=subprocess.run([sys.executable,str(skill/'builder/table/import_table.py'),'inspect',str(source)],cwd=home,check=True,capture_output=True,text=True)
            self.assertEqual(json.loads(inspected.stdout)['previewRows'][0],['00123','12345678901234567890.1'])

if __name__=='__main__':unittest.main()
