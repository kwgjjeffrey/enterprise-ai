"""A Skill-only release preserves native artifact identity and source provenance."""
import hashlib,importlib.util,tempfile,unittest
from pathlib import Path
from unittest.mock import Mock,patch
spec=importlib.util.spec_from_file_location('recruitment_release',Path(__file__).resolve().parents[1]/'release.py')
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)

class RuntimeReuse(unittest.TestCase):
    def test_signed_runtime_reuses_exact_bytes_and_original_source(self):
        content=b'unchanged native archive';a={'url':'https://old/runtime.tgz','size':len(content),'sha256':hashlib.sha256(content).hexdigest()}
        previous={'components':{'runtime':{'version':'1.0.0','sourceCommit':'old-native-source','artifacts':{'darwin-arm64':a}}}}
        client=Mock();client.verified_manifest.return_value=(previous,'verified');client.download.return_value=content
        config={'version':'2.0.0','components':{'runtime':'1.0.0'},'provider':{'baseUrl':'https://new/package'}}
        with tempfile.TemporaryDirectory() as directory,patch.object(release,'lifecycle',return_value=client):
            result=release.reuse_runtime(config,Path(directory),['darwin-arm64'],'https://signed/manifest.json')
            self.assertEqual(result['sourceCommit'],'old-native-source');self.assertEqual(result['artifacts']['darwin-arm64']['sha256'],a['sha256'])
            self.assertEqual(next(Path(directory).iterdir()).read_bytes(),content)
            client.download.return_value=b'altered'
            with self.assertRaisesRegex(ValueError,'checksum'):release.reuse_runtime(config,Path(directory),['darwin-arm64'],'https://signed/manifest.json')
            config['components']['runtime']='1.0.1'
            with self.assertRaisesRegex(ValueError,'unchanged runtime'):release.reuse_runtime(config,Path(directory),['darwin-arm64'],'https://signed/manifest.json')

if __name__=='__main__':unittest.main()
