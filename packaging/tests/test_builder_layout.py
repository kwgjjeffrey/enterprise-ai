"""The packaged modules must scaffold and inspect data outside the source checkout."""
import hashlib,importlib.util,io,json,subprocess,sys,tarfile,tempfile,unittest,contextlib
from unittest.mock import patch
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('builder_release',ROOT/'packaging/release.py')
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)

class BuilderLayoutTest(unittest.TestCase):
    def test_component_update_preserves_business_files_and_restores_metadata_on_failure(self):
        sys.path.insert(0,str(ROOT/'skill/recruitment-superpower/builder/page'))
        import build_page
        with tempfile.TemporaryDirectory() as directory:
            project=Path(directory)/'page'
            with contextlib.redirect_stdout(io.StringIO()):build_page.scaffold(project,'example',template='report')
            sources={p:p.read_bytes() for p in (project/'src').iterdir()}
            package=(project/'package.json').read_bytes();lock=project/'package-lock.json';lock.write_text('{"preserved":true}')
            with patch.object(build_page.subprocess,'run',side_effect=subprocess.CalledProcessError(1,['npm'])),self.assertRaises(subprocess.CalledProcessError):build_page.update_components(project)
            self.assertEqual((project/'package.json').read_bytes(),package)
            self.assertEqual(lock.read_text(),'{"preserved":true}')
            self.assertTrue(all(p.read_bytes()==content for p,content in sources.items()))
            with patch.object(build_page.subprocess,'run'),contextlib.redirect_stdout(io.StringIO()):build_page.update_components(project)
            self.assertEqual(json.loads((project/'package.json').read_text())['recruitmentPage'],json.loads(package)['recruitmentPage'])
            self.assertTrue(all(p.read_bytes()==content for p,content in sources.items()))

    def test_packaged_module_entries_find_shared_helpers_templates_and_sdk(self):
        _,metadata=release.validate_source()
        files=release.skill_files(metadata)
        root_files={p for p in files if p.startswith('builder/') and p.count('/')==1}
        self.assertEqual(root_files,{'builder/SKILL.md'})
        self.assertIn('builder/page/sdk/runtime.ts',files)
        self.assertIn('builder/page/templates/talent/package.json',files)
        self.assertIn('builder/page/templates/funnel/src/page.viz.ts',files)
        self.assertIn('builder/table/requirements-import.txt',files)
        with tempfile.TemporaryDirectory() as directory:
            home=Path(directory);archive=home/'skill.tgz';release.archive(archive,files)
            with tarfile.open(archive) as bundle:bundle.extractall(home/'unpacked')
            skill=home/'unpacked/package';project=home/'user-project'
            created=subprocess.run([sys.executable,'-I',str(skill/'builder/page/build_page.py'),'new',str(project),'--name','example'],cwd=home,check=True,capture_output=True,text=True)
            self.assertEqual(json.loads(created.stdout)['name'],'example')
            self.assertFalse((project/'src/sdk').exists())
            self.assertFalse((project/'src/components').exists())
            self.assertFalse((project/'tooling').exists())
            dependency=json.loads((project/'package.json').read_text())['dependencies']['@recruitment/page']
            with tarfile.open(project/dependency.removeprefix('file:')) as component:
                self.assertEqual(component.extractfile('package/src/contracts/runtime.ts').read(),(ROOT/'page-runtime/contracts/runtime.ts').read_bytes())
                self.assertIn('package/src/viz/Viz.tsx',component.getnames())
                self.assertIn('package/src/viz/MetricReport.tsx',component.getnames())
                self.assertIn('package/tooling/check_page_project.ts',component.getnames())
                self.assertNotIn('package/runner/main.ts',component.getnames())
            # The generated dependency is portable and contains no checkout path.
            self.assertNotIn(str(ROOT),json.dumps(json.loads((project/'package.json').read_text())))
            funnel=home/'funnel-project'
            subprocess.run([sys.executable,str(skill/'builder/page/build_page.py'),'new',str(funnel),'--name','application-funnel','--template','funnel'],cwd=home,check=True,capture_output=True,text=True)
            self.assertEqual({p.name for p in (funnel/'src').iterdir()},{'page.tsx','page.schema.ts','page.viz.ts','style.css'})
            self.assertIn('application_funnel_events',(funnel/'src/page.viz.ts').read_text())
            source=home/'input.csv';source.write_text('identifier,amount\n00123,12345678901234567890.1\n')
            inspected=subprocess.run([sys.executable,str(skill/'builder/table/import_table.py'),'inspect',str(source)],cwd=home,check=True,capture_output=True,text=True)
            self.assertEqual(json.loads(inspected.stdout)['previewRows'][0],['00123','12345678901234567890.1'])

if __name__=='__main__':unittest.main()
