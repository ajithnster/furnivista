"""Showroom product data (IDs, options, variants, prices) from the cached Shopify listings.

    .venv/bin/python -m pipeline products        # -> out/showroom/products.json

One file is shared by the room composer, the House plan (openPlan3D) and the quote page; the
showroom API validates every quote against its own copy. Prices are a snapshot: run
`pipeline scrape --collection ...` again to refresh cache/shopify, then this command.
"""
import json
import time
from pathlib import Path

from .config import CACHE, OUT

# House plan (openPlan3D) catalog id for each showroom product that has a 3D model.
PLAN_IDS = {
    'raleigh-sofa': 'verona_raleigh_sofa', 'nash-sofa': 'verona_nash_sofa',
    'wallace-chair': 'verona_wallace_chair', 'emma-chair': 'verona_emma_chair',
    'kava-bed-by-bdi': 'verona_kava_bed', 'carmet-tufted-platform-bed': 'verona_carmet_bed',
    'menlo-park-bed-reimagined': 'verona_menlo_park_bed',
    'amisco-asterisk-dining-table-50549-91180': 'verona_asterisk_dining_table',
    'harrison-table': 'verona_harrison_table', 'linea-dining-chair': 'verona_linea_dining_chair',
    'cove-chair-5020': 'verona_cove_dining_chair',
    # Rockworth office chairs (openPlan3D static/models/rockworth_*.glb)
    'rockworth-aurex': 'rockworth_aurex', 'rockworth-clutch-gt': 'rockworth_clutch_gt',
    'rockworth-ergion': 'rockworth_ergion', 'rockworth-ergion-mid-back': 'rockworth_ergion_mid_back',
    'rockworth-poise': 'rockworth_poise', 'rockworth-tryst': 'rockworth_tryst',
}
STORE = 'https://veronahomefurniture.com'

# The option values the showroom picture/3D model shows. The quote starts on these (not on the
# cheapest variant), so a 3-seat sofa in the room is quoted as a 3-seat sofa. The store data
# doesn't link these photos to a variant, so they are set by hand from the photos.
PICTURED = {
    'nash-sofa': {'Size': '3 Seat Sofa'},                    # three seat cushions
    'carmet-tufted-platform-bed': {'Size': 'Queen'},
    'menlo-park-bed-reimagined': {'Size': 'Queen'},
    'kava-bed-by-bdi': {'Size': 'Queen'},
}

# Showroom prices are Indian-market retail prices, not a currency conversion: a straight USD→INR
# conversion (~₹85/$) prices these pieces far above comparable premium furniture sold in India.
# Each category gets an "INR per US$" factor for the Indian market, e.g. a $5k 3-seater sofa →
# ~₹50k, a $2.6k upholstered queen bed → ~₹26k, a $340 dining chair → ~₹3.4k.
# Variants keep their relative price steps, and prices end in 999 as Indian stores price them.
CURRENCY = 'INR'
INR_PER_USD = {'sofa': 10, 'chair': 26 / 3, 'bed': 10, 'dining-table': 32 / 3, 'dining-chair': 10, 'coffee-table': 10}
INR_PER_USD_DEFAULT = 10


def india_price(usd: float, category: str) -> int:
    inr = float(usd) * INR_PER_USD.get(category, INR_PER_USD_DEFAULT)
    step = 1000 if inr >= 10_000 else 100
    return max(step - 1, round(inr / step) * step - 1)      # ₹1,49,640 → ₹1,49,999; ₹9,520 → ₹9,499


def rockworth_products(handles: dict) -> list[dict]:
    """Office chairs from shop.rockworthindia.com (cache/rockworth/*.json, read from each product page's
    schema.org data: colour variants with SKU and INR price). Prices are Rockworth's own INR prices, so
    no conversion. Product/variant ids are the SKUs (the quote checks them against this file)."""
    out = []
    for f in sorted((CACHE / 'rockworth').glob('*.json')):
        for p in json.loads(f.read_text())['products']:
            handle = p['handle']
            if handle not in handles:
                continue
            asset = handles[handle]
            colours = [v['colour'] for v in p['variants']]
            options = [{'name': 'Colour', 'values': colours}] if all(colours) and len(colours) > 1 else []
            variants = [{
                'id': v['sku'], 'title': v['colour'] or 'Standard',
                'options': [v['colour']] if options else [],
                'price': v['price'], 'sku': v['sku'], 'available': True,
            } for v in p['variants']]
            prices = [v['price'] for v in variants]
            pictured = PICTURED_ROCKWORTH.get(handle)
            out.append({
                'handle': handle,
                'productId': f"RW-{p['slug']}",
                'code': p['variants'][0]['sku'],
                'name': asset.get('name') or p['title'],
                'category': asset.get('category', 'chair'),
                'vendor': 'Rockworth',
                'url': p['url'],
                'image': p['variants'][0]['image'],
                'planId': PLAN_IDS.get(handle),
                'pictured': {'Colour': pictured} if pictured and options else {},
                'options': options,
                'variants': variants,
                'priceFrom': min(prices), 'priceTo': max(prices),
            })
    return out


# Colour in each Rockworth chair's showroom photo (the quote starts on it).
PICTURED_ROCKWORTH = {'rockworth-aurex': 'Black', 'rockworth-ergion': 'Grey', 'rockworth-poise': 'Grey', 'rockworth-tryst': 'Black'}


def build(out_dir: Path = OUT / 'showroom') -> Path:
    handles = {p.parent.name: json.loads(p.read_text()) for p in sorted((OUT / 'assets').glob('*/asset.json'))}
    listings = {}
    for f in sorted((CACHE / 'shopify').glob('*.json')):
        data = json.loads(f.read_text())
        for p in (data.get('products', data) if isinstance(data, dict) else data):
            if isinstance(p, dict) and p.get('handle') in handles:
                listings.setdefault(p['handle'], p)
    products = []
    for handle, asset in handles.items():
        p = listings.get(handle)
        if not p:
            continue
        options = [{'name': o['name'], 'values': o.get('values', [])} for o in p.get('options', [])
                   if not (o['name'] == 'Title' and o.get('values') == ['Default Title'])]
        variants = [{
            'id': str(v['id']),
            'title': v.get('title', ''),
            'options': [v.get(f'option{i + 1}') for i in range(len(options))],
            'price': india_price(v['price'], asset.get('category', '')),
            'sku': v.get('sku') or None,
            'available': v.get('available', True),
        } for v in p.get('variants', [])]
        prices = [v['price'] for v in variants] or [0]
        image = next((i.get('src') for i in p.get('images', []) if i.get('src')), None)
        products.append({
            'handle': handle,                       # composer id
            'productId': str(p['id']),              # Shopify product id (unique)
            'code': f"VH-{str(p['id'])[-6:]}",      # short readable reference shown with the id
            'name': asset.get('name') or p.get('title', handle),
            'category': asset.get('category', ''),
            'vendor': p.get('vendor', ''),
            'url': f"{STORE}/products/{handle}",
            'image': image,
            'planId': PLAN_IDS.get(handle),
            'pictured': PICTURED.get(handle, {}),
            'options': options,
            'variants': variants,
            'priceFrom': min(prices), 'priceTo': max(prices),
        })
    products += rockworth_products(handles)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / 'products.json'
    path.write_text(json.dumps({'currency': CURRENCY, 'store': STORE,
                                'priceNote': 'Indicative Indian market prices',
                                'pricesAsOf': time.strftime('%Y-%m-%d', time.localtime(max(
                                    f.stat().st_mtime for f in (CACHE / 'shopify').glob('*.json')))),
                                'products': products}, indent=1))
    return path


if __name__ == '__main__':
    print(build())
