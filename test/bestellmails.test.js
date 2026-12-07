// Bestellmails (bestellmails.js): Angaben des Gastes werden vor dem Einsetzen ins HTML maskiert,
// sonst bleiben die Mails wie bisher; im Protokoll keine volle Kundenadresse. Ohne Datenbank: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const M = require('../bestellmails');

const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

const BOESE = '<script>alert(1)</script>';
function bestellung(extra = {}) {
  return {
    orderNum: 1042, mode: 'lieferung', payment: 'bar', paymentStatus: 'unpaid', source: 'web',
    customer: { first: 'Lea', last: 'Test', phone: '0171 1234567', email: 'lea@example.org', street: 'Weststr.', house: '4', city: 'Beckum' },
    items: [{ name: '1 Margherita', price: 7.5, qty: 2, note: 'ohne Basilikum', extraDetails: [{ name: '28 cm', price: 0 }, { name: 'Extra Käse', price: 1 }] }],
    subtotal: 15, deliveryFee: 1.5, serviceFee: 0.99, discount: 0, total: 17.49, note: 'Bitte klingeln', ...extra,
  };
}
const boeseBestellung = () => bestellung({
  customer: { first: BOESE, last: '<b>T</b>', phone: '<i>1</i>', email: 'x@y.de', street: '<img src=x onerror=1>', house: '"1"', city: "'Ort'" },
  items: [{ name: '<b>Pizza</b>', price: 7.5, qty: 1, note: '</em><script>x</script>', extraDetails: [{ name: '"><svg onload=1>', price: 1 }] }],
  note: '<a href="https://boese.example">Klick</a>',
});

test('Bestätigungsmail: wie bisher, Angaben des Gastes maskiert', () => {
  const gut = M.bestaetigungHtml(bestellung(), 30);
  assert.match(gut, /Hallo <strong>Lea<\/strong>, deine Bestellung ist in der Küche!/);
  assert.match(gut, /Weststr\. 4, Beckum/);
  assert.match(gut, /2×<\/td><td style="padding:4px 8px">1 Margherita <em>\(ohne Basilikum\)<\/em>/);
  assert.match(gut, /↳ Extra Käse \(\+1,00€\)/);
  assert.match(gut, /Voraussichtlich ~30 Minuten/);
  assert.match(gut, /📝 Anmerkung: Bitte klingeln/);
  assert.match(gut, /17,49 €/);
  const b = M.bestaetigungHtml(boeseBestellung(), 30);
  for (const roh of [BOESE, '<b>Pizza</b>', '<img src=x', '<svg', '<script>x', '<a href="https://boese']) assert.ok(!b.includes(roh), roh);
  assert.ok(b.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(b.includes('&lt;b&gt;Pizza&lt;/b&gt;'));
  assert.ok(b.includes('&lt;img src=x onerror=1&gt; &quot;1&quot;, &#39;Ort&#39;'));
});

test('Restaurant-Mail: wie bisher, Angaben des Gastes maskiert', () => {
  const gut = M.restaurantHtml(bestellung());
  assert.match(gut, /^<pre style="font-family:monospace;font-size:13px">BESTELLUNG #1042 · ONLINE/);
  assert.match(gut, /Kunde:  Lea Test\nTel:    0171 1234567\nAdresse: Weststr\. 4, Beckum/);
  assert.match(gut, /2× 1 Margherita \(ohne Basilikum\)\n   ↳ 28 cm\n   ↳ Extra Käse \(\+1\.00€\)/);
  assert.match(gut, /Anmerkung: Bitte klingeln<\/pre>$/);
  const b = M.restaurantHtml(boeseBestellung());
  for (const roh of [BOESE, '<b>', '<i>', '<img', '<svg', '<a href']) assert.ok(!b.includes(roh), roh);
  assert.match(b, /Kunde:  &lt;script&gt;/);
});

test('Stornomail: wie bisher, Name und Grund maskiert', () => {
  const gut = M.stornoHtml(bestellung({ payment: 'stripe', paymentStatus: 'refunded' }), 'Ausverkauft');
  assert.match(gut, /Hallo <strong>Lea<\/strong>, deine Bestellung wurde leider storniert\./);
  assert.match(gut, /<strong>Grund:<\/strong> Ausverkauft/);
  assert.match(gut, /Der Betrag von 17,49 € wird in 5–10 Werktagen zurückgebucht\./);
  assert.doesNotMatch(M.stornoHtml(bestellung(), ''), /Grund:|Rückerstattung/);
  const b = M.stornoHtml(boeseBestellung(), '<b>weil</b>');
  assert.ok(!b.includes(BOESE) && !b.includes('<b>weil</b>'));
  assert.ok(b.includes('&lt;b&gt;weil&lt;/b&gt;'));
});

test('server.js: alle drei Mails über bestellmails.js, im Protokoll nur gekürzte Adressen', () => {
  assert.match(server, /html: Bestellmails\.bestaetigungHtml\(order, mins\)/);
  assert.match(server, /html: Bestellmails\.restaurantHtml\(order\)/);
  assert.match(server, /html: Bestellmails\.stornoHtml\(order, reason\)/);
  assert.doesNotMatch(server, /console\.[a-z]+\([^\n]*customer\??\.email\}/);
  assert.match(server, /Bestellmails\.kurzAdresse\(order\.customer\.email\)/);
  assert.equal(M.kurzAdresse('lea@example.org'), 'l***@example.org');
  assert.equal(M.h(`<'&">`), '&lt;&#39;&amp;&quot;&gt;');
});

test('ATAS: Aussehen und Inhalt wie vorher (Kopf, Fuß, Farbe, Telefon)', () => {
  const b = M.bestaetigungHtml(bestellung(), 30);
  assert.match(b, /background:#e8a020;color:#fff;padding:22px;text-align:center[\s\S]*🍕 ATAS Döner & Pizza[\s\S]*Nordstr\. 45a · 59269 Beckum/);
  assert.match(b, /ATAS Döner & Pizza · Nordstr\. 45a · 59269 Beckum · Tel: 02521 \/ 826 48 00/);
  assert.match(M.bestaetigungHtml(bestellung({ mode: 'abholung' }), 20), /Nordstr\. 45a, 59269 Beckum/);
  assert.match(M.stornoHtml(bestellung(), ''), /Bei Fragen: <strong>02521 \/ 826 48 00<\/strong>/);
});
