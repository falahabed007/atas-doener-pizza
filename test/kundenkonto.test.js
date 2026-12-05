// Bestellung dem Kundenkonto zuordnen (kundenkonto.js) und wo es in server.js
// und index.html hängt. Läuft ohne Datenbank und ohne .env: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const jwt    = require('jsonwebtoken');
const { kundenIdAusKopf } = require('../kundenkonto');

const GEHEIM = 'test-geheimnis';
const pruefen = t => jwt.verify(t, GEHEIM);
const ID = '65a1b2c3d4e5f60718293a4b';

test('gültiges Kunden-Token → Kunden-ID', () => {
  const t = jwt.sign({ id: ID, email: 'gast@example.org' }, GEHEIM, { expiresIn: '30d' });
  assert.equal(kundenIdAusKopf('Bearer ' + t, pruefen), ID);
});

test('ohne Token oder ohne Bearer → Gastbestellung', () => {
  for (const kopf of [undefined, null, '', 'Bearer ', 'Bearer    ', 'Basic abc', ['Bearer x'], 42]) {
    assert.equal(kundenIdAusKopf(kopf, pruefen), null, String(kopf));
  }
});

test('abgelaufenes, kaputtes oder fremd signiertes Token → Gastbestellung, kein Fehler', () => {
  const abgelaufen = jwt.sign({ id: ID, exp: Math.floor(Date.now() / 1000) - 60 }, GEHEIM);
  const fremd = jwt.sign({ id: ID }, 'anderes-geheimnis');
  for (const t of [abgelaufen, fremd, 'kaputt', 'a.b.c']) {
    assert.doesNotThrow(() => kundenIdAusKopf('Bearer ' + t, pruefen));
    assert.equal(kundenIdAusKopf('Bearer ' + t, pruefen), null);
  }
});

test('Admin-Token (gleiches Geheimnis) ist kein Kunde', () => {
  const admin = jwt.sign({ role: 'admin', id: ID }, GEHEIM);
  assert.equal(kundenIdAusKopf('Bearer ' + admin, pruefen), null);
});

test('Token ohne brauchbare ID → Gastbestellung', () => {
  for (const id of [undefined, '', 'abc', { $ne: null }, 12345, ID + 'ff']) {
    const t = jwt.sign({ id }, GEHEIM);
    assert.equal(kundenIdAusKopf('Bearer ' + t, pruefen), null, JSON.stringify(id));
  }
});

// ─── Wo es hängt (nur gelesen, ohne Start) ───
const wurzel = path.join(__dirname, '..');
const ohneKommentare = t => t.split('\n').map(z => z.replace(/(^|\s)\/\/.*$/, '$1')).join('\n');
const server = ohneKommentare(fs.readFileSync(path.join(wurzel, 'server.js'), 'utf8'));
const index  = fs.readFileSync(path.join(wurzel, 'index.html'), 'utf8');
const route = (start, ende) => {
  const i = server.indexOf(start);
  assert.ok(i > 0, start);
  return server.slice(i, server.indexOf(ende, i + start.length));
};

test('server.js: Bar-, Stripe- und PayPal-Weg speichern die Kunden-ID', () => {
  assert.match(server, /require\('\.\/kundenkonto'\)/);
  const bar = route("app.post('/api/orders'", "app.get('/api/orders/status/");
  assert.match(bar, /const userId = kundeAusAnfrage\(req\);/);
  assert.match(bar, /new Order\(\{[\s\S]*userId/);
  const online = route("app.post('/api/create-stripe-checkout'", "app.post('/api/stripe-webhook'");
  assert.match(online, /new Order\(\{[\s\S]*userId: kundeAusAnfrage\(req\)/);
  const paypal = route("app.post('/api/create-paypal-order'", "app.post('/api/paypal-capture'");
  assert.match(paypal, /new Order\(\{[\s\S]*userId: kundeAusAnfrage\(req\)/);
  // Verlauf und "Erneut bestellen" suchen über userId
  assert.match(route("app.get('/api/account/orders'", 'app.post('), /Order\.find\(\{ userId: req\.user\.id \}\)/);
});

test('index.html: Bar- und Online-Bestellung schicken das Kunden-Token mit', () => {
  assert.match(index, /function bestellKopf\(\)[\s\S]*?localStorage\.getItem\('customerToken'\)[\s\S]*?'Bearer ' \+ t/);
  const bar = index.slice(index.indexOf("fetch(BACKEND_URL + '/api/orders'"));
  assert.match(bar.slice(0, 200), /headers: bestellKopf\(\)/);
  const online = index.slice(index.indexOf('fetch(`${BACKEND_URL}${endpoint}`'));
  assert.match(online.slice(0, 200), /headers: bestellKopf\(\)/);
});
