// Sucht jeden Morgen Angebote bei kaufDA für beobachtete und oft gekaufte Produkte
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

function jsonBlobs(html) {
  const blobs = [];
  const re = /<script[^>]*type="application\/(?:ld\+)?json"[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) { try { blobs.push(JSON.parse(m[1])); } catch {} }
  return blobs;
}

const esc = s => s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "Butterkekse" oder "Kaffeesahne" sind kein Treffer für Butter/Kaffee, "Vollmilch" schon
const wrongCompound = (item, text) => new RegExp(`${esc(item)}(?:[a-zäöüß]|-[a-zäöüß])`, 'i').test(text) && !new RegExp(`${esc(item)}(?![a-zäöüß]|-[a-zäöüß])`, 'i').test(text);

// Angebote stehen im Next.js-Datenblock unter props.pageProps.pageInformation.offers.*.items
function fromNextData(blobs) {
  const nd = blobs.find(b => b && b.props && b.props.pageProps);
  const offers = nd?.props?.pageProps?.pageInformation?.offers;
  if (!offers || typeof offers !== 'object') return null;
  return Object.values(offers).flatMap(v => Array.isArray(v?.items) ? v.items : []).filter(o => o && o.type === 'OFFER');
}

const day = d => { const x = new Date(d + 3600e3); return `${x.getUTCDate()}.${x.getUTCMonth() + 1}.`; };

async function dealsFor(item) {
  const url = 'https://www.kaufda.de/Angebote/' + encodeURIComponent(item);
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 'accept-language': 'de-DE' } });
  if (res.status === 404) { console.warn(item, 'keine kaufDA-Seite für dieses Wort'); return []; }
  if (!res.ok) { console.warn(item, 'HTTP', res.status); return null; }
  const raw = fromNextData(jsonBlobs(await res.text()));
  if (!raw) { console.warn(item, 'Angebotsdaten nicht gefunden (Seite umgebaut?)'); return null; }
  const now = Date.now(), seen = new Set(), out = [];
  for (const o of raw) {
    const store = storeOf(o.publisherName); if (!store) continue;
    const price = +o.prices?.mainPrice; if (!(price > 0) || o.prices?.priceRange) continue;
    const from = Date.parse(o.validFrom), to = Date.parse(o.validUntil);
    if (to && to < now) continue;                   // abgelaufen
    if (from && from > now + 2 * 864e5) continue;   // erst später gültig
    const product = [o.brand, o.title].filter(Boolean).join(' ').trim();
    const text = [o.title, o.description, ...(o.categories || [])].join(' ');
    if (!product || wrongCompound(item, text)) continue;
    const was = +o.prices?.secondaryPrice;
    const k = store + product + price; if (seen.has(k)) continue; seen.add(k);
    out.push({ product, store, price: Math.round(price * 100) / 100, was: was > price ? Math.round(was * 100) / 100 : 0,
      valid: from && to ? `${day(from)}–${day(to)}` : '' });
  }
  return out.sort((a, b) => a.price - b.price).slice(0, 6);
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
