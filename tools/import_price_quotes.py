"""Load curated historical price quotes into the price_quotes table.

    python tools/import_price_quotes.py <quotes.json> [--apply]

Run erp/supabase/20261221_price_quotes.sql first. Without --apply it only
reports what it would insert. Rows already present (same date, item,
specification, unit and unit price) are skipped, so it is safe to run twice.
The JSON is private business data: keep it outside the public repo.
"""
import json, sys
from erp_rest import get, req

path = next((a for a in sys.argv[1:] if not a.startswith('--')), None)
if not path:
    raise SystemExit(__doc__)
quotes = json.load(open(path, encoding='utf-8'))
try:
    have = get('/rest/v1/price_quotes?select=quote_date,item,specification,unit,unit_price')
except SystemExit as e:
    raise SystemExit(f'price_quotes is not available yet: run 20261221_price_quotes.sql first. ({e})')
key = lambda q: (q['quote_date'], q['item'], q.get('specification') or '', q.get('unit') or '', float(q['unit_price']))
seen = {key(h) for h in have}
new = [q for q in quotes if key(q) not in seen]
print(f'{len(quotes)} quotes in file, {len(quotes) - len(new)} already loaded, {len(new)} to insert')
if '--apply' not in sys.argv:
    raise SystemExit('Dry run. Add --apply to insert.')
ids = [int(x['id'].split('-')[-1]) for x in get('/rest/v1/price_quotes?select=id')]
next_id = max(ids, default=0) + 1
for offset, q in enumerate(new):
    req('POST', '/rest/v1/price_quotes', {'id': f'PQ-{next_id + offset}', **q})
print('inserted', len(new))
