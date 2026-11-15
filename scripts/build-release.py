"""Build customer and operator archives from explicit, public source paths."""
from pathlib import Path
from hashlib import sha256
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'downloads'
OUT.mkdir(exist_ok=True)
version = json.loads((ROOT / 'package.json').read_text())['version']
marker = 'HN27_ROAMING_VERSION=' + '.'.join(version.split('.')[:2])
login = (ROOT / 'routeros/on-login.rsc').read_bytes()
logout = (ROOT / 'routeros/on-logout.rsc').read_bytes()
assert marker.encode() in login and marker.encode() in logout
for profile in ['hashedSpeed', 'default', 'UM10USER']:
    copy = (ROOT / f'routeros/on-login-{profile}.rsc').read_bytes()
    assert copy.split(b'\n', 1)[1] == login

pages = {p.relative_to(ROOT).as_posix(): p.read_bytes()
         for p in sorted((ROOT / 'hot').rglob('*')) if p.is_file()}
for required in ['index.html', 'login.html', 'alogin.html', 'status.html', 'logout.html']:
    assert 'hot/' + required in pages

operator = {p.relative_to(ROOT).as_posix(): p.read_bytes()
            for p in sorted((ROOT / 'routeros').glob('*.rsc'))}
for name in ['README-AR.md', 'ORIGINAL-AUDIT-AR.md']:
    operator['routeros/' + name] = (ROOT / 'routeros' / name).read_bytes()
operator['ON-LOGIN.txt'] = login
operator['ON-LOGOUT.txt'] = logout
operator['INSTALL-AR.txt'] = (ROOT / 'INSTALL-AR.txt').read_bytes()


def archive(name, entries):
    path = OUT / name
    with ZipFile(path, 'w', compression=ZIP_DEFLATED, compresslevel=9) as zipped:
        for key, contents in sorted(entries.items()):
            assert not key.startswith('/') and '..' not in Path(key).parts
            info = ZipInfo(key, date_time=(2026, 11, 16, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            zipped.writestr(info, contents)
    with ZipFile(path) as zipped:
        assert zipped.testzip() is None
        assert set(zipped.namelist()) == set(entries)
        for key, contents in entries.items():
            assert zipped.read(key) == contents
    path.with_suffix('.sha256').write_text(sha256(path.read_bytes()).hexdigest() + '  ' + name + '\n')
    return {'file': name, 'files': len(entries), 'compressedBytes': path.stat().st_size,
            'expandedBytes': sum(map(len, entries.values()))}

(OUT / 'ON-LOGIN.txt').write_bytes(login)
(OUT / 'ON-LOGOUT.txt').write_bytes(logout)
print(json.dumps([archive('hot-2027.zip', pages),
                  archive('HALA-NET-2027-FINAL.zip', {**pages, **operator})], indent=2))
