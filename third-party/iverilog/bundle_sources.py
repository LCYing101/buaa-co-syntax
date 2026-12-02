"""Collect and verify the source archives for the bundled Icarus toolchain."""
from argparse import ArgumentParser
import hashlib
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from urllib.error import URLError
from urllib.request import urlopen
from zipfile import ZipFile

NOTICES = Path(__file__).resolve().parent
DIST = NOTICES.parents[1] / 'dist'
UPSTREAM = 'https://raw.githubusercontent.com/stone926/BUAA-CO-Toolkit/202cba650de04d2c915c9f2602e71c3be6686b49/'


def download(url, path):
    try:
        with urlopen(url, timeout=60) as response, path.open('wb') as output:
            shutil.copyfileobj(response, output)
    except URLError as error:
        raise SystemExit(f'Could not download {url}: {error.reason}') from error


def digest(path):
    sha256 = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            sha256.update(block)
    return sha256.hexdigest()


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--archives-dir', type=Path, help='Use source archives already downloaded to this directory.')
    args = parser.parse_args()
    sources = json.loads((NOTICES / 'CORRESPONDING_SOURCES.json').read_text(encoding='utf-8'))['sources']
    patch = json.loads((NOTICES / 'UTF8_MANIFEST_PATCH.json').read_text(encoding='utf-8'))
    DIST.mkdir(exist_ok=True)
    output = DIST / 'iverilog-corresponding-sources.zip'
    with TemporaryDirectory(dir=DIST) as temp:
        staging = Path(temp)
        candidate = staging / output.name
        with ZipFile(candidate, 'w') as archive:
            checksums = []
            for source in sources:
                name = source['file']
                path = (args.archives_dir or staging) / name
                if not args.archives_dir:
                    download(source['url'], path)
                if not path.is_file():
                    raise SystemExit('Missing source archive: ' + str(path))
                if path.stat().st_size != source['sizeBytes'] or digest(path) != source['sha256']:
                    raise SystemExit('Source archive does not match index: ' + name)
                archive.write(path, name)
                checksums.append(source['sha256'] + '  ' + name)
            for name in (patch['manifestSource'], patch['patchScriptSource']):
                path = staging / Path(name).name
                download(UPSTREAM + name, path)
                sha256 = digest(path)
                if name == patch['manifestSource'] and sha256 != patch['manifestSourceSha256']:
                    raise SystemExit('UTF-8 manifest does not match index: ' + name)
                archive.write(path, name)
                checksums.append(sha256 + '  ' + name)
            for name in ('CORRESPONDING_SOURCES.json', 'UTF8_MANIFEST_PATCH.json', 'THIRD_PARTY_NOTICES.md'):
                archive.write(NOTICES / name, name)
            for license in sorted((NOTICES / 'licenses').glob('*.txt')):
                archive.write(license, 'licenses/' + license.name)
            archive.writestr('SHA256SUMS', '\n'.join(checksums) + '\n')
        candidate.replace(output)
    print(f'{digest(output)}  {output}')


if __name__ == '__main__':
    main()
