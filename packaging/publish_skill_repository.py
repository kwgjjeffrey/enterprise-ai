"""Publish verified release contents for npx skills; never publish the ATS checkout.

Run after signed-channel consumer acceptance and promotion. The GitHub tree is
an exact consumer artifact mirror; the runtime remains a separate signed asset.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import release


def command(*argv, cwd=None, capture=False):
    if argv[0] == 'git':
        transport = ('-c', 'http.version=HTTP/1.1')
        if os.environ.get('RECRUITMENT_GITHUB_SSH_443') == '1':
            transport += ('-c', 'url.ssh://git@ssh.github.com:443/.insteadOf=https://github.com/',
                          '-c', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=12 -o HostKeyAlias=github.com -o StrictHostKeyChecking=yes')
        argv = ('git', *transport, *argv[1:])
    result = subprocess.run(argv, cwd=cwd, check=True, text=True,
                            timeout=180, stdout=subprocess.PIPE if capture else None)
    return result.stdout.strip() if capture else None


def publish(output, repository):
    config, _ = release.validate_source()
    state = release.read(output / 'state.json')
    if state.get('status') != 'promoted':
        raise ValueError('Promote the verified signed release before exposing a npx entry.')
    repo = config['source']['distributionRepository']
    url = 'https://github.com/' + repo
    manifest_url = config['provider']['baseUrl'] + '/versions/' + config['version'] + '/manifest.json'
    client = release.lifecycle()
    manifest, _ = client.verified_manifest(manifest_url)
    if manifest['sourceCommit'] != state['sourceCommit']:
        raise ValueError('Published source provenance differs from this release.')
    artifact = manifest['components']['skill']['artifact']
    archive = output / artifact['url'].rsplit('/', 1)[1]
    content = archive.read_bytes()
    if hashlib.sha256(content).hexdigest() != artifact['sha256']:
        raise ValueError('Skill artifact checksum mismatch.')
    if repository.exists():
        actual = command('git', 'config', '--get', 'remote.origin.url', cwd=repository, capture=True)
        if actual.removesuffix('.git') != url:
            raise ValueError('Refuse an unrelated distribution checkout.')
        if command('git', 'status', '--porcelain', cwd=repository, capture=True):
            raise ValueError('Distribution checkout has pending edits; inspect before retry.')
        # A first push can fail before the new repository has a default branch.
        # Reconcile that state instead of attempting to pull a missing branch.
        remote_main = command('git', 'ls-remote', 'origin', 'refs/heads/main', cwd=repository, capture=True)
        if remote_main:
            command('git', 'pull', '--ff-only', 'origin', 'main', cwd=repository)
    else:
        probe = subprocess.run(['gh', 'api', 'repos/' + repo], capture_output=True, text=True)
        if probe.returncode and 'HTTP 404' not in probe.stderr:
            raise ValueError('GitHub repository access check failed: ' + probe.stderr)
        if probe.returncode:
            command('gh', 'repo', 'create', repo, '--public', '--description',
                    'Installable Recruitment Superpower Skill artifacts for npx skills')
            repository.mkdir(parents=True)
            command('git', 'init', '-b', 'main', str(repository))
            command('git', 'remote', 'add', 'origin', url + '.git', cwd=repository)
        else:
            command('git', 'clone', url + '.git', str(repository))
    entry = repository / 'skills/recruitment-superpower'
    if entry.exists():
        shutil.rmtree(entry)
    entry.mkdir(parents=True)
    client.extract_package(content, entry)
    builder_entry=repository/'skills/recruitment-builder'
    builder_entry.mkdir(parents=True,exist_ok=True)
    builder_source=subprocess.check_output(['git','show',manifest['sourceCommit']+':skill/recruitment-builder/SKILL.md'],cwd=release.ROOT)
    (builder_entry/'SKILL.md').write_bytes(builder_source)
    files = {p.relative_to(entry).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
             for p in entry.rglob('*') if p.is_file()}
    provenance = {'bundleVersion': config['version'], 'sourceCommit': manifest['sourceCommit'],
                  'manifestUrl': manifest_url, 'skillArchiveSha256': artifact['sha256'],
                  'skillVersion': manifest['components']['skill']['version'], 'files': files,
                  'builderSkillSha256':hashlib.sha256(builder_source).hexdigest()}
    (repository / 'distribution.json').write_text(json.dumps(provenance, indent=2) + '\n')
    (repository / 'README.md').write_text('''# Recruitment Superpower\n\nThis repository distributes the verified consumer Skill artifact. The authoring source and Rust runtime remain in the ATS project's `skill/recruitment-superpower/`; `distribution.json` records its source commit and exact artifact hashes. The Rust runtime is downloaded separately from the signed release channel, without replacing the npx-owned Skill entry.\n\n```sh\nnpx --yes skills add kwgjjeffrey/recruitment-superpower --global --agent codex --skill recruitment-superpower --yes\nsh "$HOME/.agents/skills/recruitment-superpower/setup.sh"\n```\n\nCheck and apply updates with `npx --yes skills update recruitment-superpower --global --yes`, then run setup. Chat history stays owned by the local agent runtime; credentials and runtime data stay outside this repository and the Skill directory.\n''')
    command('git', 'add', 'skills', 'README.md', 'distribution.json', cwd=repository)
    changed = subprocess.run(['git', 'diff', '--cached', '--quiet'], cwd=repository).returncode
    if changed:
        command('git', 'commit', '-m', 'release: publish consumer artifacts ' + config['version'], cwd=repository)
    tag = 'v' + config['version']
    existing = subprocess.run(['git', 'rev-parse', '--verify', 'refs/tags/' + tag], cwd=repository, capture_output=True)
    if existing.returncode:
        command('git', 'tag', tag, cwd=repository)
    elif command('git', 'rev-parse', tag, cwd=repository, capture=True) != command('git', 'rev-parse', 'HEAD', cwd=repository, capture=True):
        raise ValueError('Immutable GitHub release tag already points to different contents.')
    command('git', 'push', 'origin', 'HEAD:main', '--tags', cwd=repository)
    inspected = subprocess.run(['gh', 'release', 'view', tag, '--repo', repo, '--json', 'assets'], capture_output=True, text=True)
    if inspected.returncode:
        command('gh', 'release', 'create', tag, '--repo', repo, '--verify-tag', '--draft',
                '--title', 'Recruitment Superpower ' + config['version'], '--notes-file', str(repository / 'README.md'))
        names = set()
    else:
        names = {a['name'] for a in json.loads(inspected.stdout)['assets']}
    assets = sorted([*output.glob('*.tgz'), output/'manifest.json', output/'install.sh', output/'installer.py'])
    missing = [str(p) for p in assets if p.name not in names]
    if missing:
        command('gh', 'release', 'upload', tag, '--repo', repo, *missing)
    # REST assets include GitHub's server-computed SHA-256. Verify uploaded
    # content independently of the caller's local digest or an upload receipt.
    releases = json.loads(command('gh', 'api', f'repos/{repo}/releases?per_page=100', capture=True))
    # Draft releases are listed for their owner but are not necessarily
    # addressable through the public tag lookup endpoint before publication.
    remote = next(item for item in releases if item['tag_name'] == tag)
    remote_assets = {asset['name']: asset for asset in remote['assets']}
    verification = {}
    with tempfile.TemporaryDirectory(prefix='recruitment-github-readback-') as directory:
        for path in assets:
            # The authenticated API also supports draft asset downloads. Avoid
            # routing draft downloads through the public github.com host.
            asset = remote_assets[path.name]
            local_digest = hashlib.sha256(path.read_bytes()).hexdigest()
            if asset.get('digest'):
                if asset['digest'] != 'sha256:' + local_digest or asset['size'] != path.stat().st_size:
                    raise ValueError('GitHub content digest mismatch: ' + path.name)
                verification[path.name] = 'GitHub server SHA-256 and byte count'
                continue
            api_path = asset['url'].removeprefix('https://api.github.com/')
            with (Path(directory)/path.name).open('wb') as stream:
                subprocess.run(['gh', 'api', '-H', 'Accept: application/octet-stream', api_path],
                               check=True, timeout=180, stdout=stream)
            if hashlib.sha256((Path(directory)/path.name).read_bytes()).digest() != hashlib.sha256(path.read_bytes()).digest():
                raise ValueError('GitHub release readback mismatch: ' + path.name)
            verification[path.name] = 'Authenticated asset download SHA-256'
    command('gh', 'release', 'edit', tag, '--repo', repo, '--draft=false')
    receipt = {**provenance, 'repository': url, 'release': url + '/releases/tag/' + tag,
               'distributionCommit': command('git','rev-parse','HEAD',cwd=repository,capture=True),
               'assetVerification': verification,
               'status': 'published_and_verified'}
    release.write(output/'github-publication.json', receipt)
    print(json.dumps({k: receipt[k] for k in ['status','repository','release','distributionCommit']}))


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--repository',type=Path,required=True)
    args=parser.parse_args()
    publish(args.out.resolve(),args.repository.resolve())
