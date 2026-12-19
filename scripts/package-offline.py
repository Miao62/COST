"""Create and extract-check one distributable classroom ZIP. Requires only Python 3."""
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

base = Path(__file__).resolve().parents[1]
html = (base / 'dist/index.html').read_bytes()
manifest = json.loads((base / '.cache/exercises.json').read_text(encoding='utf-8'))
if len(manifest) != 12:
    raise ValueError('Run npm run examples to refresh the example list')
parts = {
    'COS(T).html': html,
    '使用说明.txt': (base / 'docs/examples/使用说明.txt').read_bytes(),
    'licenses/OFL.txt': (base / 'assets/OFL.txt').read_bytes(),
    'licenses/NOTICES.txt': (base / 'assets/NOTICES.txt').read_bytes()
}
for item in manifest:
    name = item['file']
    if not name.endswith('.json') or '/' in name or '\\' in name or ':' in name:
        raise ValueError(name)
    parts['examples/' + name] = (base / 'docs/examples' / name).read_bytes()
if len(parts) != len(manifest) + 4:
    raise ValueError('Duplicate exercise name')
dest = base / 'COST-offline.zip'
# A fixed timestamp makes the archive repeatable, independent of checkout time.
with ZipFile(dest, 'w', compression=ZIP_DEFLATED, compresslevel=9) as f:
    for filename, content in parts.items():
        spec = ZipInfo(filename, date_time=(2026, 1, 1, 0, 0, 0))
        spec.create_system = 0
        spec.external_attr = 0x20
        f.writestr(spec, content, compress_type=ZIP_DEFLATED, compresslevel=9)
target = base / '.cache/压缩包实测 课堂版'
with ZipFile(dest) as f:
    if f.namelist() != list(parts) or f.testzip() is not None:
        raise ValueError('Verification failed')
    for name, content in parts.items():
        unpacked = Path(f.extract(name, path=target))
        if content != unpacked.read_bytes():
            raise ValueError('Extraction mismatch ' + name)
print(dest.name, dest.stat().st_size, 'bytes', len(parts), 'files')
print('ZIP', hashlib.sha256(dest.read_bytes()).hexdigest())
print('HTML', hashlib.sha256(html).hexdigest())
