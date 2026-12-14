// Sucht einmal pro Woche Angebote bei kaufDA für beobachtete und oft gekaufte Produkte
// und schreibt sie in Firestore (Sammlung "deals"). Läuft als GitHub-Action.
// Wenn kaufDA seine Seite umbaut, findet das Skript nichts mehr, bricht mit Fehler ab
// und GitHub schickt eine E-Mail. Die alten Angebote bleiben dann unangetastet.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const sa = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!sa) { console.error('Secret FIREBASE_SERVICE_ACCOUNT fehlt.'); process.exit(1); }
initializeApp({ credential: cert(JSON.parse(sa)) });
const db = getFirestore();

const STORES = [
  [/aldi/i, 'aldi'], [/lidl/i, 'lidl'], [/penny/i, 'penny'], [/netto marken|^netto$/i, 'netto'],
  [/kaufland/i, 'kaufland'], [/rewe/i, 'rewe'], [/edeka|e center|marktkauf/i, 'edeka'],
];
const storeOf = s => { for (const [re, id] of STORES) if (re.test(s || '')) return id; return null; };
const num = v => { if (typeof v === 'number') return v; if (typeof v === 'string') { const n = parseFloat(v.replace(/[^\d,.-]/g, '').replace(',', '.')); return isFinite(n) ? n : NaN; } if (v && typeof v === 'object') return num(v.value ?? v.amount ?? v.price); return NaN; };
const str = v => typeof v === 'string' ? v : (v && typeof v === 'object' ? (v.name || v.title || '') : '');
const today = new Date();
const fmt = d => `${d.getDate()}.${d.getMonth() + 1}.`;

function* walk(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 40) return;
  yield o;
  for (const v of Array.isArray(o) ? o : Object.values(o)) yield* walk(v, depth + 1);
}

function candidates(json) {
  const out = [];
  for (const o of walk(json)) {
    const price = num(o.price ?? o.currentPrice ?? o.offerPrice ?? o.offers?.price ?? o.deal?.price);
    if (!(price > 0 && price < 200)) continue;
    const retailer = str(o.publisher) || str(o.retailer) || str(o.advertiser) || str(o.seller) || str(o.offers?.seller) || str(o.store) || o.publisherName || o.retailerName || '';
    const store = storeOf(retailer);
    if (!store) continue;
    const product = [str(o.brand), str(o.product) || o.name || o.title || o.productName || ''].filter(Boolean).join(' ').trim();
    if (!product) continue;
    const was = num(o.referencePrice ?? o.oldPrice ?? o.regularPrice ?? o.uvp ?? o.strikePrice);
    const from = new Date(o.validFrom || o.validityStart || o.offers?.validFrom || o.validity?.from || NaN);
    const to = new Date(o.validUntil || o.validTo || o.validityEnd || o.priceValidUntil || o.offers?.priceValidUntil || o.validity?.to || NaN);
    if (!isNaN(to) && to < new Date(today.toDateString())) continue;           // abgelaufen
    if (!isNaN(from) && from > new Date(today.getTime() + 2 * 864e5)) continue; // erst nächste Woche
    out.push({ product, store, price: Math.round(price * 100) / 100, was: was > price ? Math.round(was * 100) / 100 : 0,
      valid: !isNaN(from) && !isNaN(to) ? `${fmt(from)}–${fmt(to)}` : '' });
  }
  return out;
}

function jsonBlobs(html) {
  const blobs = [];
  const re = /<script[^>]*type="application\/(?:ld\+)?json"[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) { try { blobs.push(JSON.parse(m[1])); } catch {} }
  return blobs;
}

const matches = (item, product) => {
  const w = item.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // "Vollmilch" passt zu Milch, "Butterkekse" oder "Butter-Spekulatius" nicht zu Butter
  return new RegExp(`${w}(?![a-zäöüß]|-[a-zäöüß])`, 'i').test(product);
};

async function dealsFor(item) {
  const url = 'https://www.kaufda.de/Angebote/' + encodeURIComponent(item);
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 'accept-language': 'de-DE' } });
  if (!res.ok) { console.warn(item, 'HTTP', res.status); return null; }
  const html = await res.text();
  const blobs = jsonBlobs(html);
  if (process.env.DEBUG) {
    console.log('DEBUG', item, 'html', html.length, 'blobs', blobs.length, 'scripts', (html.match(/<script[^>]*>/g) || []).slice(0, 15).join(' '));
    let shown = 0;
    for (const bl of blobs) for (const o of walk(bl)) {
      if (shown >= 4 || Array.isArray(o)) continue;
      if (Object.keys(o).some(k => /price/i.test(k))) { console.log('DEBUG obj', JSON.stringify(o).slice(0, 900)); shown++; }
    }
    const nd = blobs.find(b => b && b.props);
    if (nd) {
      const pp = nd.props.pageProps || {}; console.log('DEBUG ppkeys', Object.keys(pp).join(','));
      let c = 0;
      const rec = (o, path) => { if (!o || typeof o !== 'object' || c > 6 || path.includes('_nextI18Next')) return;
        if (!Array.isArray(o) && Object.keys(o).some(k => /price|publisher/i.test(k))) { c++; console.log('DEBUG at', path, JSON.stringify(o).slice(0, 1200)); return; }
        for (const [k, v] of Object.entries(o)) rec(v, path + '.' + k); };
      const offs = pp.pageInformation?.offers || {}; console.log('DEBUG offkeys', Object.keys(offs).join(','), Object.entries(offs).map(([k, v]) => k + ':' + (v?.items?.length ?? '?')).join(' '));
      const it = offs.main?.items?.[0]; if (it) { const c2 = { ...it }; delete c2.categoryPaths; delete c2.offerImages; delete c2.parentContent; console.log('DEBUG item', JSON.stringify(c2).slice(0, 2500)); }
    }
    const i = html.search(/€|EUR/); console.log('DEBUG text', i, html.slice(Math.max(0, i - 400), i + 200).replace(/\s+/g, ' '));
  }
  if (!blobs.length) { console.warn(item, 'keine JSON-Daten in der Seite gefunden'); return null; }
  const seen = new Set();
  return blobs.flatMap(candidates)
    .filter(d => matches(item, d.product))
    .filter(d => { const k = d.store + d.product + d.price; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.price - b.price).slice(0, 6);
}

const watch = (await db.collection('watch').get()).docs.map(d => d.data().name).filter(Boolean);
const stats = (await db.collection('stats').get()).docs.map(d => d.data()).sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 10).map(s => s.name).filter(Boolean);
const items = [...new Map([...watch, ...stats].map(n => [n.toLowerCase(), n])).values()].slice(0, 15);
console.log('Produkte:', items.join(', ') || '(keine)');

const found = []; let parsedAny = false;
for (const item of items) {
  const ds = await dealsFor(item);
  if (ds) parsedAny = true;
  for (const d of ds || []) found.push({ item, ...d });
  console.log(item, '→', ds ? ds.length : 'Fehler');
  await new Promise(r => setTimeout(r, 1500)); // höflich bleiben
}

if (items.length && !parsedAny) {
  console.error('kaufDA liefert keine lesbaren Daten mehr. Skript muss angepasst werden.');
  process.exit(1);
}

const batch = db.batch();
for (const d of (await db.collection('deals').get()).docs) batch.delete(d.ref);
found.forEach((d, i) => batch.set(db.collection('deals').doc(`${d.store}-${i}`), d));
batch.set(db.doc('meta/deals'), { updated: Date.now(), source: 'kaufda.de', count: found.length });
await batch.commit();
console.log(`${found.length} Angebote gespeichert.`);
