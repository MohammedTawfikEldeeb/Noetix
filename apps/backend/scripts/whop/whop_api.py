import sys, json, httpx, re
env = {}
for line in open(sys.argv[1], encoding='utf-8'):
    m = re.match(r'^(WHOP_[A-Z_]+)=(.*)$', line.strip())
    if m: env[m[1]] = m[2]
BASE = env['WHOP_API_BASE'].rstrip('/'); H = {"Authorization": f"Bearer {env['WHOP_API_KEY']}"}; BIZ = env['WHOP_ACCOUNT_ID']
def call(method, path, body=None):
    r = httpx.request(method, BASE + path.replace('{biz}', BIZ), headers=H, json=body, timeout=30)
    try: d = r.json()
    except Exception: d = {'raw': r.text[:300]}
    if isinstance(d, dict): d.pop('recommended_action', None)
    return r.status_code, d
def plans():
    s, d = call('GET', '/variants?account_id={biz}&first=100')
    if s != 200: print('plans', s, d); return []
    return d.get('data', [])
if __name__ == '__main__':
    for x in plans():
        print(x['id'], '|', x.get('title'), '|', x.get('billing_type'), '| init', x.get('initial_price'), '| renew', x.get('renewal_price'), '|', x.get('visibility'), '|', (x.get('product') or {}).get('id'), '|', (x.get('description') or '')[:90])
