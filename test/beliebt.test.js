// „Beliebt“ (beliebt.js, beliebt-server.js): Namen zurückführen, zählen, auswählen,
// Anschlussstellen. Läuft ohne Datenbank: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const B = require('../beliebt');
const S = require('../beliebt-server');

const wurzel = path.join(__dirname, '..');
const index  = fs.readFileSync(path.join(wurzel, 'index.html'), 'utf8');
const server = fs.readFileSync(path.join(wurzel, 'server.js'), 'utf8');
const MENU = require('../Menue/menu.json');
const KARTE = B.kartenIndex(MENU);
const zu = n => { const a = B.zurueckfuehren(n, KARTE); return a ? a.name : null; };

test('Namen wie die Seite sie bildet → Kartenartikel', () => {
  assert.equal(zu('75 Margherita'), '75 Margherita');               // openPizza: Nummer + Name, Größe als Extra
  assert.equal(zu('075 Margherita'), '75 Margherita');              // mit führender Null
  assert.equal(zu('  75   margherita '), '75 Margherita');
  assert.equal(zu('1 Atas-Tasche'), '1 Atas-Tasche');               // openFleischwahl: Sorte als Extra
  assert.equal(zu('Kids-Box 1'), 'Kids-Box 1');                     // ohne Nummer
  assert.equal(zu('202 Pizzabrötchen mit Käse'), '101 Pizzabrötchen mit Käse');   // „Dazu noch etwas?“: eigene Nummer, gleicher Name
  assert.equal(zu('201 Pizzabrötchen'), '100 Pizzabrötchen');
  assert.equal(zu('Margherita (30 cm)'), '75 Margherita');          // Größe am Namen
  assert.equal(zu('Margherita 30 cm'), '75 Margherita');
  assert.equal(zu('Pizza Margherita 22 cm (GRATIS)'), null);        // Gratisgabe zählt nicht
  assert.equal(zu('Unbekanntes Gericht'), null);
  assert.equal(zu(''), null);
});

test('Getränke, Extras, Mittagsmenüs, Grillhähnchen und Steak-Bowl zählen nicht', () => {
  for (const n of ['Cola', 'Mineralwasser', 'Coca Cola 0,33 L', 'Uludağ', 'Menü 2: Atas-Tasche', 'Menü 5: Hamburger',
                   '130 Ketchup', '127 Ein Hähnchenschenkel', '7 Atas-Bowl Box Steak']) {
    const a = B.zurueckfuehren(n, KARTE);
    assert.ok(!a || a.zaehlt === false, n);
  }
  for (const n of ['75 Margherita', '1 Atas-Tasche', '14 Wrap', '101 Pizzabrötchen mit Käse', 'Kids-Box 1', '110 Pommes klein', '45 Pide mit Goudakäse']) {
    assert.equal(B.zurueckfuehren(n, KARTE).zaehlt, true, n);
  }
});

function bestellung(...items) { return { items: items.map(([name, qty]) => ({ name, qty })) }; }

test('Zählen: nach Menge sortiert, nur Namen, höchstens 12', () => {
  const liste = [];
  for (let i = 0; i < 10; i++) liste.push(bestellung(['75 Margherita', 2], ['Cola', 3], ['1 Atas-Tasche', 1]));
  liste.push(bestellung(['202 Pizzabrötchen mit Käse', 4], ['Menü 2: Atas-Tasche', 5], ['128 Hähnchenschenkel mit Reis, Pommes oder hausgemachtem Brot', 6], ['Kids-Box 1', 1]));
  const r = B.zaehlen(liste, KARTE);
  assert.equal(r.positionen, 20 + 10 + 4 + 1);                     // ohne Cola, Mittagsmenü und Grillhähnchen
  assert.deepEqual(r.artikel, ['75 Margherita', '1 Atas-Tasche', '101 Pizzabrötchen mit Käse', 'Kids-Box 1']);
  assert.ok(r.artikel.every(n => typeof n === 'string'));
  const pizza = MENU.kategorien.find(k => k.id === 'pizza').items;
  const viele = [];
  for (let i = 0; i < 20; i++) viele.push(bestellung([pizza[i].num + ' ' + pizza[i].name, 2]));
  assert.equal(B.zaehlen(viele, KARTE).artikel.length, 12);
});

test('Unter 30 gezählten Positionen: leere Liste', () => {
  const wenig = [bestellung(['75 Margherita', 10], ['Cola', 50]), bestellung(['1 Atas-Tasche', 19])];
  const r = B.zaehlen(wenig, KARTE);
  assert.equal(r.positionen, 29);
  assert.deepEqual(r.artikel, []);
  assert.deepEqual(B.zaehlen([], KARTE).artikel, []);
  assert.equal(B.zaehlen([bestellung(['75 Margherita', 30])], KARTE).artikel.length, 1);
});

test('Auswahl der Seite: nur was es gibt, nicht ausverkauft, höchstens 6', () => {
  const karte = ['75 Margherita', '78 Salami', '1 Atas-Tasche', '101 Pizzabrötchen mit Käse', 'Kids-Box 1', '14 Wrap', '36 Lahmacun', '45 Pide mit Goudakäse']
    .map(n => ({ schluessel: B.schluessel(n), ausverkauft: n === '78 Salami' }));
  const namen = ['78 Salami', '75 Margherita', 'Gibt es nicht', '1 Atas-Tasche', '101 Pizzabrötchen mit Käse', 'Kids-Box 1', '14 Wrap', '36 Lahmacun', '45 Pide mit Goudakäse'];
  assert.deepEqual(B.auswahl(namen, karte), [0, 2, 3, 4, 5, 6]);
  assert.deepEqual(B.auswahl([], karte), []);
});

test('Server: zählt nur echte Bestellungen der letzten 60 Tage, ohne Zahlen in der Antwort', async () => {
  let abfrage = null;
  const Order = { find(q) { abfrage = q; return { select() { return { lean: async () => [bestellung(['75 Margherita', 30])] }; } }; } };
  const jetzt = new Date('2026-12-06T12:00:00Z');
  const artikel = await S.berechnen({ Order, menuDatei: path.join(wurzel, 'Menue', 'menu.json'), jetzt });
  assert.deepEqual(artikel, ['75 Margherita']);
  assert.deepEqual(abfrage.status, { $nin: ['cancelled', 'awaiting_payment'] });
  assert.equal(abfrage.createdAt.$gte.toISOString(), '2026-10-07T12:00:00.000Z');
  assert.ok(!('source' in abfrage));                                // Web und Kasse
});

test('Anschlussstellen', () => {
  assert.match(server, /require\('\.\/beliebt-server'\)\(app, \{ Order, menuDatei: path\.join\(__dirname, 'Menue', 'menu\.json'\) \}\)/);
  assert.match(index, /<section id="beliebt" class="beliebt"[^>]*hidden><\/section>/);
  const i = index.indexOf('id="beliebt"');
  assert.ok(i > index.indexOf('id="wie-letztes-mal"') && i < index.indexOf('<!-- KARTE:START'));
  assert.match(index, /<script src="beliebt\.js"><\/script>/);
  assert.match(index, /Beliebt\.starten\(\{ backend: window\.FLUEVATE_BACKEND, abschnitt: 'beliebt' \}\)/);
  const quelle = fs.readFileSync(path.join(wurzel, 'beliebt.js'), 'utf8');
  assert.match(quelle, /el\.click\(\)/);                             // Original-Eintrag auslösen
  assert.doesNotMatch(quelle, /warenkorb|localStorage/);
});

test('ATAS: Namen der Karte ohne Allergen-Kennzeichen (<sup>) lesen', () => {
  const quelle = fs.readFileSync(path.join(wurzel, 'beliebt.js'), 'utf8');
  assert.match(quelle, /function ohneAllergene\(h3\)[\s\S]*querySelectorAll\('sup'\)[\s\S]*remove\(\)/);
  assert.doesNotMatch(quelle, /h3\.innerText/);
});
