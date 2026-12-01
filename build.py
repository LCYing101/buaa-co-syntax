"""Standard-library-only offline VSIX packaging and fixture preparation."""
from argparse import ArgumentParser
from pathlib import Path
import json, shutil, hashlib, zipfile
from xml.sax.saxutils import escape

parser = ArgumentParser(description=__doc__)
parser.add_argument('--toolchain-vsix', type=Path, help='Existing offline VSIX containing the bundled Icarus toolchain.')
args = parser.parse_args()

ROOT = Path(__file__).resolve().parent
EXT = ROOT / 'extension'
package = json.loads((EXT / 'package.json').read_text(encoding='utf-8'))
version = package['version']
extension_id = package['publisher'] + '.' + package['name']
filename = 'buaa-co-syntax-' + version + '.vsix'
kit = ROOT / 'offline-kit'
DEST = EXT / 'vendor/iverilog/win32-x64'
if not (DEST / 'bin/iverilog.exe').is_file():
    # Use a known adjacent package, without consulting an unrelated installed extension.
    names = (filename, package['name'] + '-1.2.4.vsix', package['name'] + '-1.2.1.vsix')
    candidates = [folder / name for name in names for folder in (ROOT, ROOT.parent, kit)]
    original = args.toolchain_vsix or next((file for file in candidates if file.is_file()), None)
    if not original:
        raise SystemExit('Pass --toolchain-vsix with an existing offline VSIX, or place the matching release VSIX next to this source folder.')
    with zipfile.ZipFile(original) as archive:
        prefix = 'extension/vendor/iverilog/win32-x64/'
        for member in archive.namelist():
            if member.startswith(prefix) and not member.endswith('/'):
                relative = Path(member[len(prefix):])
                if relative.anchor or '..' in relative.parts:
                    raise ValueError('Invalid toolchain member: ' + member)
                target = DEST / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(archive.read(member))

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
(kit / 'templates').mkdir(parents=True, exist_ok=True)
shutil.copyfile(EXT / 'templates/project-settings.json', kit / 'templates/project-settings.json')
installer = (kit / 'install.cmd.in').read_text(encoding='ascii')
installer = installer.replace('@VSIX@', filename).replace('@ID@', extension_id).replace('@VERSION@', version)
(kit / 'install.cmd').write_text(installer, encoding='ascii', newline='\r\n')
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

repository = package.get('repository', {}).get('url', '').removesuffix('.git')
links = {
    'Source': repository,
    'GitHub': repository,
    'Support': package.get('bugs', {}).get('url'),
    'Learn': package.get('homepage'),
}
link_properties = ''.join(
    '<Property Id="Microsoft.VisualStudio.Services.Links.%s" Value="%s"/>' %
    (name, escape(url, {'"': '&quot;'}))
    for name, url in links.items() if url
)

manifest = '''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="%s" Version="%s" Publisher="%s"/>
    <DisplayName>%s</DisplayName>
    <Description xml:space="preserve">%s</Description>
    <Tags>verilog,offline,lint</Tags><Categories>Linters</Categories>
    <Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="%s"/><Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value=""/><Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value=""/><Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value=""/><Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true"/>%s</Properties>
    <License>extension/LICENSE.txt</License>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/><Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/><Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true"/></Assets>
</PackageManifest>
''' % (package['name'], version, package['publisher'], escape(package['displayName']), escape(package['description']), package['engines']['vscode'], link_properties)
content_types = '''<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/><Default Extension="svg" ContentType="image/svg+xml"/><Default Extension="md" ContentType="text/markdown"/><Default Extension="txt" ContentType="text/plain"/><Default Extension="exe" ContentType="application/octet-stream"/><Default Extension="dll" ContentType="application/octet-stream"/><Default Extension="conf" ContentType="text/plain"/><Default Extension="tgt" ContentType="application/octet-stream"/><Default Extension="vpi" ContentType="application/octet-stream"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>'''
vsix = kit / filename
with zipfile.ZipFile(vsix, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    archive.writestr('extension.vsixmanifest', manifest)
    archive.writestr('[Content_Types].xml', content_types)
    for file in sorted(EXT.rglob('*')):
        if file.is_file(): archive.write(file, 'extension/' + file.relative_to(EXT).as_posix())
inventory = {file.relative_to(EXT).as_posix(): hashlib.sha256(file.read_bytes()).hexdigest() for file in sorted(EXT.rglob('*')) if file.is_file()}
(ROOT / 'extension-sha256.json').write_text(json.dumps(inventory, indent=2), encoding='utf-8')
print(json.dumps({'vsix': str(vsix), 'bytes': vsix.stat().st_size, 'sha256': hashlib.sha256(vsix.read_bytes()).hexdigest()}, indent=2))
