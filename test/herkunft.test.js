// Herkunft an der Bestellung (OPT:ZAEHLUNG, zaehlung-server.js): nur geprüfte Werte, nie bei
// GPC/DNT, nie ein Fehler – und das Feld geht an keine Ausgabe nach außen. Läuft ohne Datenbank: npm test
const test     = require('node:test');
const assert   = require('node:assert/strict');
const fs       = require('node:fs');
const path     = require('node:path');
const mongoose = require('mongoose');
const S = require('../zaehlung-server');
const Z = require('../zaehlung');
const autoAnnahme = require('../auto-annahme');
const { webBestellungAusRequest } = require('../bestellung');

const wurzel = path.join(__dirname, '..');
const lies = f => fs.readFileSync(path.join(wurzel, f), 'utf8');

// Nachgebaute Anfrage wie bei Express (req.get liest Kopfzeilen ohne Groß/klein)
function anfrage(body, kopf = {}) {
  const k = Object.fromEntries(Object.entries(kopf).map(([a, b]) => [a.toLowerCase(), b]));
  return { body, get: n => k[String(n).toLowerCase()] };
}
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const INSTA  = SAFARI.replace('Version/17.2 ', '') + ' Instagram 312.0.0.22.114';

test('Bestellung: gültige Herkunft wird übernommen, Kopf-Regel wie beim Zählen', () => {
  assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: 'chatgpt' }, { 'User-Agent': SAFARI })), 'chatgpt');
  assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: 'flyer' }, { 'User-Agent': INSTA })), 'flyer', 'markierter Link bleibt');
  assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: 'direkt' }, { 'User-Agent': INSTA })), 'instagram');
  assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: 'direkt' }, { 'User-Agent': SAFARI })), 'direkt');
  for (const q of Z.QUELLEN) assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: q }, { 'User-Agent': SAFARI })), q, q);
});

test('Bestellung: ungültige oder fehlende Herkunft → kein Feld, nie ein Fehler', () => {
  const falsch = [undefined, null, '', 'CHATGPT', ' chatgpt', 'https://chatgpt.com/', 'unbekannt', '__proto__', 'constructor',
    42, true, ['chatgpt'], { $ne: null }, 'x'.repeat(5000)];
  for (const h of falsch) assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: h }, { 'User-Agent': SAFARI })), undefined, JSON.stringify(h));
  for (const body of [undefined, null, 'text', [], {}]) assert.equal(S.herkunftFuerBestellung(anfrage(body)), undefined, JSON.stringify(body));
  assert.equal(S.herkunftFuerBestellung({}), undefined, 'kaputte Anfrage wirft nicht');
  assert.equal(S.herkunftFuerBestellung(null), undefined);
});

test('Bestellung: Global Privacy Control oder Do Not Track → keine Herkunft', () => {
  assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: 'chatgpt' }, { 'Sec-GPC': '1' })), undefined);
  assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: 'chatgpt' }, { DNT: '1' })), undefined);
  assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: 'direkt' }, { 'Sec-GPC': '1', 'User-Agent': INSTA })), undefined);
  assert.equal(S.herkunftFuerBestellung(anfrage({ herkunft: 'chatgpt' }, { 'Sec-GPC': '0', DNT: '0' })), 'chatgpt');
});

test('Bestellung: "herkunft" aus dem Rumpf geht nie ungeprüft durch die Feldauswahl', () => {
  const r = webBestellungAusRequest({ payment: 'bar', herkunft: 'https://boese.example', mode: 'abholung' });
  assert.equal('herkunft' in r.felder, false);
});

// Dasselbe Schema-Feld wie in server.js, ohne Datenbank
const schema = new mongoose.Schema({ total: Number, status: String, items: [{ name: String }], herkunft: S.HERKUNFT_FELD }, { timestamps: true });
S.herkunftVerbergen(schema);
const Testbestellung = mongoose.model('HerkunftTestbestellung', schema);

test('Ausgabe: herkunft steht in keiner JSON-Antwort, nicht an der Kasse, nicht beim Gast', () => {
  const o = new Testbestellung({ total: 12.5, status: 'pending', items: [{ name: 'Pizza' }], herkunft: 'chatgpt' });
  assert.equal(o.herkunft, 'chatgpt', 'gespeichert wird es');
  assert.doesNotMatch(JSON.stringify(o), /herkunft|chatgpt/);
  assert.doesNotMatch(JSON.stringify({ orderNum: 1, order: o }), /herkunft/, 'Antwort von POST /api/orders');
  assert.doesNotMatch(JSON.stringify([o]), /herkunft/, 'Listen der Admin-Routen');
  assert.equal('herkunft' in autoAnnahme.fuerKasse(o), false, 'Kassen-App');
  assert.equal('herkunft' in autoAnnahme.fuerGast(o), false, 'Kundenkonto und Statusabfrage');
  // nur bei ausdrücklicher Abfrage gelesen
  assert.equal(schema.path('herkunft').options.select, false);
  // ein früherer toJSON-Transform bleibt wirksam
  const s2 = new mongoose.Schema({ a: String, geheim: String, herkunft: S.HERKUNFT_FELD });
  s2.set('toJSON', { transform: (d, r) => { delete r.geheim; return r; } });
  S.herkunftVerbergen(s2);
  const M2 = mongoose.model('HerkunftTest2', s2);
  assert.deepEqual(Object.keys(new M2({ a: 'x', geheim: 'y', herkunft: 'maps' }).toJSON()).sort(), ['_id', 'a']);
});

test('Ausgabe: server.js setzt das Feld nur in den Bestellwegen (bar, Stripe und PayPal) und liest es nirgends', () => {
  const server = lies('server.js');
  assert.match(server, /herkunft:\s+ZaehlungServer\.HERKUNFT_FELD,\n\}, \{ timestamps: true \}\);\nZaehlungServer\.herkunftVerbergen\(orderSchema\);/);
  assert.ok(server.indexOf('herkunftVerbergen(orderSchema)') < server.indexOf("mongoose.model('Order', orderSchema)"));
  assert.equal((server.match(/herkunft: ZaehlungServer\.herkunftFuerBestellung\(req\)/g) || []).length, 3, 'bar, Stripe und PayPal');
  // außer Schema und den Bestellwegen kein Zugriff (kein +herkunft, kein .herkunft)
  const zeilen = server.split('\n').map(z => z.replace(/\/\/ .*$/, '')).filter(z => /herkunft/i.test(z));
  assert.equal(zeilen.length, 5, zeilen.join('\n'));
  assert.doesNotMatch(server, /\+herkunft|\.herkunft\b/);
  // Mails, Bon, Kasse, Berichte, PDF, Kundenkonto kennen das Feld nicht
  for (const f of ['bestellmails.js', 'kasse.js', 'printnode-helper.js', 'auto-annahme.js', 'kundenkonto.js', 'werbung-server.js',
    'beliebt-server.js', 'nachbestellen.js', 'account.html']) {
    // werbung-server.js hat ein eigenes Feld "herkunft" an der Werbe-Einwilligung, nie das der Bestellung
    if (fs.existsSync(path.join(wurzel, f))) assert.doesNotMatch(lies(f), /\.herkunft\b|\+herkunft|\[['"]herkunft['"]\]/, f);
  }
  // gelesen wird es nur von der Werkzeug-Schnittstelle (hinter WERKZEUG_SCHLUESSEL), als Summe je Gruppe
  assert.match(lies('werkzeug-server.js'), /\.select\('createdAt total \+herkunft'\)/);
});
