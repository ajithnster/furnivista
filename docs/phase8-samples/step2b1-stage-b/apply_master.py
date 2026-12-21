"""Step 2B.1 Stage B master data: the 26 approved internal SKUs (bulk, all or nothing) and dimension status 'pending'
with its reason on the components whose dimensions await confirmation. Usage: apply_master.py BASE_URL [--dry-run]."""
import json, sys, urllib.request
base, dry = sys.argv[1], '--dry-run' in sys.argv
H = {'Content-Type': 'application/json', 'X-Remote-User': 'admin'}
def call(method, path, body=None):
    req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), method=method, headers=H)
    try:
        with urllib.request.urlopen(req) as r: return json.load(r)
    except urllib.error.HTTPError as e: raise SystemExit(f'{method} {path}: {e.code} {e.read().decode()}')
here = __file__.rsplit('/', 1)[0]
skus = json.load(open(f'{here}/skus.json')); notes = json.load(open(f'{here}/pending-notes.json'))
out = call('POST', '/parts/skus', {'field': 'sku', 'map': skus, 'dryRun': dry})
print('SKUs', 'would change' if dry else 'changed', len(out['changed']), 'unchanged', len(out['unchanged']))
parts = {p['id']: p for p in call('GET', '/')['parts']}
for pid, note in notes.items():
    p = parts[pid]; info = dict(p.get('info') or {})
    if info.get('dimensionStatus') == 'pending' and info.get('dimensionNote') == note: print('  unchanged', pid); continue
    info.update(dimensionStatus='pending', dimensionNote=note)
    if dry: print('  would mark pending', pid); continue
    call('PUT', f'/parts/{pid}', {'info': info, 'updatedAt': p['updatedAt']})
    print('  pending', pid)
