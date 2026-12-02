"""Build the Windows offline kit and optionally package it with Microsoft vsce."""
from argparse import ArgumentParser
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
import hashlib
import json
import os
import shutil
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parent
EXT = ROOT / 'extension'
KIT = ROOT / 'offline-kit'
DIST = ROOT / 'dist'
TARGET = 'win32-x64'
VENDOR = Path('vendor/iverilog') / TARGET
DEST = EXT / VENDOR
NOTICES = ROOT / 'third-party/iverilog'

parser = ArgumentParser(description=__doc__)
parser.add_argument('--toolchain-vsix', type=Path, help='Existing offline VSIX containing the bundled Icarus toolchain.')
parser.add_argument('--marketplace', action='store_true', help='Also package the extension using Microsoft vsce (requires Node.js and npm).')
args = parser.parse_args()

package = json.loads((EXT / 'package.json').read_text(encoding='utf-8'))
version = package['version']
extension_id = package['publisher'] + '.' + package['name']
package_name = package['name'].lower()
filename = package_name + '-' + version + '.vsix'


def sha256(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def check_toolchain(directory):
    patch = json.loads((NOTICES / 'UTF8_MANIFEST_PATCH.json').read_text(encoding='utf-8'))
    for target in patch['targets']:
        file = directory / target['path']
        if not file.is_file() or sha256(file) != target['patchedSha256']:
            raise SystemExit('Icarus checksum mismatch: ' + target['path'])
    for name in ('lib/ivl/null.tgt', 'lib/ivl/null.conf', 'bin/libbz2-1.dll',
                 'bin/libgcc_s_seh-1.dll', 'bin/libreadline8.dll', 'bin/libstdc++-6.dll',
                 'bin/libtermcap-0.dll', 'bin/libwinpthread-1.dll', 'bin/zlib1.dll'):
        if not (directory / name).is_file():
            raise SystemExit('Incomplete Icarus toolchain: ' + name)


if args.toolchain_vsix or not (DEST / 'bin/iverilog.exe').is_file():
    candidates = (ROOT / 'buaa-co-syntax-1.3.0.vsix', KIT / filename)
    original = args.toolchain_vsix or next((file for file in candidates if file.is_file()), None)
    if not original:
        raise SystemExit('Pass --toolchain-vsix with a release VSIX containing the Icarus toolchain.')
    DEST.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=DEST.parent) as temp, zipfile.ZipFile(original) as archive:
        staged = Path(temp) / TARGET
        prefix = 'extension/' + VENDOR.as_posix() + '/'
        for member in archive.infolist():
            if not member.filename.startswith(prefix) or member.is_dir():
                continue
            names = member.filename[len(prefix):].split('/')
            if any(part in ('', '.', '..') or ':' in part or '\\' in part for part in names):
                raise ValueError('Invalid toolchain member: ' + member.filename)
            target = staged.joinpath(*names)
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as output:
                output.write(archive.read(member))
        check_toolchain(staged)
        if DEST.exists():
            shutil.rmtree(DEST)
        staged.rename(DEST)
else:
    check_toolchain(DEST)

for name in ('CORRESPONDING_SOURCES.json', 'UTF8_MANIFEST_PATCH.json', 'THIRD_PARTY_NOTICES.md'):
    shutil.copyfile(NOTICES / name, DEST / name)
shutil.copytree(NOTICES / 'licenses', DEST / 'licenses', dirs_exist_ok=True)

# Enable Icarus's native driver analysis without producing/running a simulation.
# Keep the original null.conf and all third-party binaries unchanged.
shutil.copyfile(EXT / 'p4lint.conf', DEST / 'lib/ivl/p4lint.conf')

settings = {
    'files.encoding': 'utf8',
    '[verilog]': {'files.encoding': 'gbk', 'files.autoGuessEncoding': False},
    '[systemverilog]': {'files.encoding': 'gbk', 'files.autoGuessEncoding': False},
    'verilog.linting.linter': 'none',
    'p4Syntax.enabled': True,
    'p4Syntax.sourceDirectories': ['src'],
    'p4Syntax.topModule': 'mips'
}
(KIT / 'templates').mkdir(parents=True, exist_ok=True)
shutil.copyfile(EXT / 'templates/project-settings.json', KIT / 'templates/project-settings.json')
installer = (KIT / 'install.cmd.in').read_text(encoding='ascii')
installer = installer.replace('@VSIX@', filename).replace('@ID@', extension_id).replace('@VERSION@', version)
(KIT / 'install.cmd').write_text(installer, encoding='ascii', newline='\r\n')
for fixture in ['中文 空格工程', 'host-workspace']:
    folder = ROOT / 'tests/fixtures' / fixture
    (folder / 'src').mkdir(parents=True, exist_ok=True)
    (folder / '.vscode').mkdir(exist_ok=True)
    (folder / '.vscode/settings.json').write_text(json.dumps(settings), encoding='utf-8')
    (folder / 'src/ALU.v').write_bytes(('// 中文注释：GBK 文件保持原样。\nmodule ALU(input a, output b); assign b=a; endmodule\n').encode('gbk'))
    (folder / 'src/mips.v').write_text("module mips; wire b; ALU alu(.a(1'b0), .b(b)); endmodule\n", encoding='ascii')
flat = ROOT / 'tests/fixtures/flat'
(flat / '.co').mkdir(parents=True, exist_ok=True)
(flat / 'offline_tools').mkdir(exist_ok=True)
(flat / 'flat.v').write_text('module flat; endmodule\n', encoding='ascii')
(flat / '.co/ignored.v').write_text('invalid fixture\n', encoding='ascii')
(flat / 'offline_tools/ignored.v').write_text('invalid fixture\n', encoding='ascii')

def write_manifest(archive):
    namespace = 'http://schemas.microsoft.com/developer/vsx-schema/2011'
    ET.register_namespace('', namespace)
    root = ET.Element('{' + namespace + '}PackageManifest', {'Version': '2.0.0'})
    metadata = ET.SubElement(root, 'Metadata')
    ET.SubElement(metadata, 'Identity', {
        'Language': 'en-US', 'Id': package['name'], 'Version': version,
        'Publisher': package['publisher'], 'TargetPlatform': TARGET,
    })
    ET.SubElement(metadata, 'DisplayName').text = package['displayName']
    ET.SubElement(metadata, 'Description', {'xml:space': 'preserve'}).text = package['description']
    ET.SubElement(metadata, 'Tags').text = ','.join(package['keywords'])
    ET.SubElement(metadata, 'Categories').text = ','.join(package['categories'])
    ET.SubElement(metadata, 'GalleryFlags').text = 'Public'
    properties = ET.SubElement(metadata, 'Properties')
    repository = package['repository']['url'].removesuffix('.git')
    for name, value in {
        'Microsoft.VisualStudio.Code.Engine': package['engines']['vscode'],
        'Microsoft.VisualStudio.Code.ExtensionDependencies': '',
        'Microsoft.VisualStudio.Code.ExtensionPack': '',
        'Microsoft.VisualStudio.Code.LocalizedLanguages': '',
        'Microsoft.VisualStudio.Code.ExecutesCode': 'true',
        'Microsoft.VisualStudio.Services.Links.Source': repository,
        'Microsoft.VisualStudio.Services.Links.GitHub': repository,
        'Microsoft.VisualStudio.Services.Links.Support': package['bugs']['url'],
        'Microsoft.VisualStudio.Services.Links.Learn': package['homepage'],
        'Microsoft.VisualStudio.Services.GitHubFlavoredMarkdown': 'true',
        'Microsoft.VisualStudio.Services.Content.Pricing': 'Free',
    }.items():
        ET.SubElement(properties, 'Property', {'Id': name, 'Value': value})
    ET.SubElement(metadata, 'License').text = 'extension/LICENSE.txt'
    installation = ET.SubElement(root, 'Installation')
    ET.SubElement(installation, 'InstallationTarget', {'Id': 'Microsoft.VisualStudio.Code'})
    ET.SubElement(root, 'Dependencies')
    assets = ET.SubElement(root, 'Assets')
    for kind, path in {
        'Microsoft.VisualStudio.Code.Manifest': 'package.json',
        'Microsoft.VisualStudio.Services.Content.Details': 'README.md',
        'Microsoft.VisualStudio.Services.Content.Changelog': 'CHANGELOG.md',
        'Microsoft.VisualStudio.Services.Content.License': 'LICENSE.txt',
    }.items():
        ET.SubElement(assets, 'Asset', {'Type': kind, 'Path': 'extension/' + path, 'Addressable': 'true'})
    archive.writestr('extension.vsixmanifest', ET.tostring(root, encoding='utf-8', xml_declaration=True))


def write_content_types(archive, files):
    namespace = 'http://schemas.openxmlformats.org/package/2006/content-types'
    ET.register_namespace('', namespace)
    root = ET.Element('{' + namespace + '}Types')
    text_types = {
        '.json': 'application/json', '.js': 'application/javascript',
        '.svg': 'image/svg+xml', '.md': 'text/markdown', '.txt': 'text/plain',
        '.vsixmanifest': 'text/xml',
    }
    for suffix in sorted({file.suffix.lower() for file in files} | {'.vsixmanifest'}):
        ET.SubElement(root, 'Default', {
            'Extension': suffix, 'ContentType': text_types.get(suffix, 'application/octet-stream'),
        })
    archive.writestr('[Content_Types].xml', ET.tostring(root, encoding='utf-8', xml_declaration=True))


def check_vsix(vsix, inventory):
    with zipfile.ZipFile(vsix) as archive:
        damaged = archive.testzip()
        if damaged:
            raise SystemExit('Corrupt VSIX member: ' + damaged)
        manifest = ET.fromstring(archive.read('extension.vsixmanifest'))
        identity = manifest.find('{*}Metadata/{*}Identity')
        expected = {
            'Publisher': package['publisher'], 'Id': package['name'],
            'Version': version, 'TargetPlatform': TARGET,
        }
        if identity is None or any(identity.get(name) != value for name, value in expected.items()):
            raise SystemExit('Unexpected VSIX extension identity or target: ' + str(vsix))
        members = set(archive.namelist())
        documentation = {name.lower() for name in members if name.lower().endswith('.md')}
        for name, digest in inventory.items():
            member = 'extension/' + name
            # vsce can rewrite documentation links and package.json metadata.
            if name.endswith('.md'):
                if member.lower() not in documentation:
                    raise SystemExit('Missing VSIX member: ' + member)
                continue
            if member not in members:
                raise SystemExit('Missing VSIX member: ' + member)
            if name != 'package.json' and hashlib.sha256(archive.read(member)).hexdigest() != digest:
                raise SystemExit('Unexpected contents in VSIX: ' + member)
        for asset in manifest.findall('{*}Assets/{*}Asset'):
            if asset.get('Path') not in members:
                raise SystemExit('Missing VSIX asset: ' + str(asset.get('Path')))


def report(file):
    print(json.dumps({
        'path': str(file.relative_to(ROOT)),
        'bytes': file.stat().st_size,
        'sha256': sha256(file),
    }))


files = [EXT / 'package.json']
for name in package['files']:
    entry = EXT / name
    if entry.is_dir():
        files.extend(file for file in entry.rglob('*') if file.is_file())
    else:
        files.append(entry)
files.sort()
inventory = {file.relative_to(EXT).as_posix(): sha256(file) for file in files}

vsix = KIT / filename
with TemporaryDirectory(dir=KIT) as temp:
    candidate = Path(temp) / filename
    with zipfile.ZipFile(candidate, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        write_manifest(archive)
        write_content_types(archive, files)
        for file in files:
            archive.writestr('extension/' + file.relative_to(EXT).as_posix(), file.read_bytes())
    check_vsix(candidate, inventory)
    candidate.replace(vsix)
(ROOT / 'extension-sha256.json').write_text(json.dumps(inventory, indent=2) + '\n', encoding='utf-8')
report(vsix)

DIST.mkdir(exist_ok=True)
offline = DIST / (vsix.stem + '-offline.zip')
with TemporaryDirectory(dir=DIST) as temp:
    candidate = Path(temp) / offline.name
    with zipfile.ZipFile(candidate, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name in (filename, 'install.cmd', '安装说明.md', 'templates/project-settings.json'):
            archive.writestr(name, (KIT / name).read_bytes())
    candidate.replace(offline)
report(offline)

if args.marketplace:
    npx = shutil.which('npx.cmd' if os.name == 'nt' else 'npx')
    if not npx:
        raise SystemExit('Install Node.js and npm to build the Marketplace package.')
    marketplace = DIST / (package_name + '-' + TARGET + '-' + version + '.vsix')
    with TemporaryDirectory(dir=DIST) as temp:
        candidate = Path(temp) / marketplace.name
        command = [
            npx, '--yes', '--package=@vscode/vsce', '--', 'vsce', 'package', '--target', TARGET,
            '--no-dependencies', '--out', os.path.relpath(candidate, EXT),
        ]
        if subprocess.run(command, cwd=EXT).returncode:
            raise SystemExit('Microsoft vsce could not create the Marketplace VSIX.')
        check_vsix(candidate, inventory)
        candidate.replace(marketplace)
    report(marketplace)
