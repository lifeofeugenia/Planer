// Einmalig: verschiebt die bisherigen Daten (oberste Ebene) in einen Haushalt
// und trägt die Konten, die vor der Umstellung existierten, als Mitglieder ein.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = getFirestore();
const CUTOFF = Date.parse('2026-12-14T11:00:00Z'); // nur Konten, die vorher schon da waren

if (!(await db.collection('households').limit(1).get()).empty) { console.log('Es gibt schon Haushalte, nichts zu tun.'); process.exit(0); }
const users = (await getAuth().listUsers(100)).users.filter(u => Date.parse(u.metadata.creationTime) < CUTOFF);
console.log('Mitglieder:', users.length);
const h = db.collection('households').doc();
await h.set({ name: process.env.HH_NAME || 'Eugenia & Ruslan', owner: users[0]?.uid || '', at: Date.now() });
for (const u of users) await db.doc('members/' + u.uid).set({ household: h.id, name: (u.email || '').split('@')[0], at: Date.now() });
let n = 0;
for (const col of ['items', 'meals', 'events', 'prices', 'stats', 'watch', 'deals', 'dishes', 'meta']) {
  const snap = await db.collection(col).get();
  let batch = db.batch(), c = 0;
  for (const d of snap.docs) { batch.set(h.collection(col).doc(d.id), d.data()); n++; if (++c === 400) { await batch.commit(); batch = db.batch(); c = 0; } }
  if (c) await batch.commit();
  console.log(col, snap.size);
}
console.log(`${n} Einträge in den Haushalt übernommen. Die alten Einträge bleiben als Sicherung liegen.`);
