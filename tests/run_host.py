"""Install and run a packaged VSIX in an isolated VS Code profile on Windows."""
from argparse import ArgumentParser
from pathlib import Path
import json, os, shutil, subprocess, zipfile

parser = ArgumentParser(description=__doc__)
parser.add_argument('label')
parser.add_argument('code_exe', type=Path)
parser.add_argument('--vsix', type=Path)
parser.add_argument('--upgrade-from', type=Path)
parser.add_argument('--companion', type=Path)
parser.add_argument('--run-root', type=Path, help='Use a short writable directory for Windows applications with path-length limits.')
args = parser.parse_args()
assert args.label.isascii() and args.label.replace('-', '').isalnum(), 'Use a simple label for the isolated test directory.'
root = Path(__file__).resolve().parent
exe = args.code_exe.resolve(strict=True)
package = json.loads((root.parent / 'extension/package.json').read_text(encoding='utf-8'))
id = package['publisher'] + '.' + package['name']
version = package['version']
vsix = (args.vsix or root.parent / 'offline-kit' / (package['name'].lower() + '-' + version + '.vsix')).resolve(strict=True)
run = (args.run_root.resolve(strict=True) if args.run_root else root) / ('run-' + args.label)
run.mkdir()  # A fresh profile for every run; existing directories are never reused.
workspace = run / 'workspace'
shutil.copytree(root / 'fixtures/host-workspace', workspace)
user, extensions = run / 'user', run / 'extensions'
profile_args = ['--user-data-dir', str(user), '--extensions-dir', str(extensions)]
cli = next(p for p in [exe.parent / 'resources/app/out/cli.js', *exe.parent.glob('*/resources/app/out/cli.js')] if p.is_file())
env = dict(os.environ)
for key in ('ELECTRON_RUN_AS_NODE', 'VSCODE_DEV', 'VSCODE_PORTABLE'):
    env.pop(key, None)
cli_env = dict(env, ELECTRON_RUN_AS_NODE='1')
cli_batch = exe.parent / 'bin/code.cmd'
node_opt = '--ms-enable-electron-run-as-node'
cli_opts = [node_opt] if cli_batch.is_file() and node_opt in cli_batch.read_text(encoding='utf-8-sig') else []
startup = subprocess.STARTUPINFO()
startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
startup.wShowWindow = subprocess.SW_HIDE

def code_cli(*params):
    p = subprocess.run([str(exe), str(cli), *cli_opts, *profile_args, *params], cwd=root,
                       env=cli_env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                       timeout=70, startupinfo=startup)
    text = p.stdout.decode('utf-8', errors='replace')
    with (run / 'cli.log').open('a', encoding='utf-8') as f:
        f.write(text)
    assert p.returncode == 0, f'CLI exit {p.returncode}: {text}'
    return text

def identity(path):
    with zipfile.ZipFile(path) as archive:
        manifest = json.loads(archive.read('extension/package.json').decode('utf-8-sig'))
    return (manifest['publisher'] + '.' + manifest['name']).lower(), manifest['version']

if args.upgrade_from:
    old_id, old_version = identity(args.upgrade_from)
    assert old_id == id.lower() and old_version != version
    code_cli('--install-extension', str(args.upgrade_from.resolve(strict=True)), '--force')
    assert old_id + '@' + old_version in code_cli('--list-extensions', '--show-versions').lower().splitlines()
if args.companion:
    companion_id, companion_version = identity(args.companion)
    code_cli('--install-extension', str(args.companion.resolve(strict=True)), '--force')
    assert companion_id + '@' + companion_version in code_cli('--list-extensions', '--show-versions').lower().splitlines()
code_cli('--install-extension', str(vsix), '--force')
listing = code_cli('--list-extensions', '--show-versions').lower().splitlines()
assert [item for item in listing if item.startswith(id.lower() + '@')] == [id.lower() + '@' + version], listing
installed = next(p for p in extensions.iterdir() if p.is_dir() and p.name.lower() in {
    id.lower() + '-' + version,
    id.lower() + '-' + version + '-win32-x64',
})
flags = ['--skip-welcome', '--skip-release-notes', '--disable-updates', '--disable-telemetry', '--disable-gpu', '--disable-workspace-trust', '--proxy-server=127.0.0.1:9']
with (run / 'host.log').open('wb') as log:
    completed = subprocess.run([str(exe), str(workspace), *profile_args,
                                '--extensionDevelopmentPath=' + str(installed), '--extensionTestsPath=' + str(root / 'host'), *flags],
                               cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT, timeout=150, startupinfo=startup)
report = workspace / 'host-results.json'
if completed.returncode or not report.is_file():
    print((run / 'host.log').read_text(encoding='utf-8', errors='replace')[-8000:].encode('ascii', 'backslashreplace').decode('ascii'))
    raise SystemExit('Extension host validation failed')
record = json.loads(report.read_text(encoding='utf-8'))
assert record['passed'] and record['version'] == version, record
assert Path(record['extensionPath']).resolve() == installed.resolve(), record
if args.companion:
    assert any(x['installed'] and x['id'].lower() == companion_id and x['version'] == companion_version for x in record['companions']), record
record['oldVersionInstalledFirst'] = bool(args.upgrade_from)
record['companionInstalledForTest'] = bool(args.companion)
(run / 'host-results.json').write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding='utf-8')
print(record['vscode'], record['node'], 'PASS', len(record['checks']), 'checks')
