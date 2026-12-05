// "Erneut bestellen": alte Bestellung → Warenkorb (nachbestellen.js) und wo es in
// index.html hängt. Läuft ohne Datenbank und Netz: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const { korbAusBestellung, zusammenfuehren } = require('../nachbestellen');

const SOSSE = { typ: 'checkbox', pflicht: false, optionen: ['Cocktailsauce', 'Tzatziki', 'Chili Sauce', 'Joghurtsauce', 'ohne Soße'].map(label => ({ label, aufpreis: 0 })) };
const BEILAGE = { typ: 'radio', pflicht: true, optionen: [{ label: 'Pommes', aufpreis: 0 }, { label: 'Reis', aufpreis: 0 }] };
const WEG = { typ: 'checkbox', pflicht: false, optionen: [{ label: 'ohne Zwiebeln', aufpreis: 0 }, { label: 'ohne Salat', aufpreis: 0 }] };
const radio = (...l) => ({ typ: 'radio', pflicht: true, optionen: l.map(label => ({ label, aufpreis: 0 })) });

// Karte, wie karteLesen in index.html sie hereinreicht (Preise wie auf der Seite)
function karte(jetzt = {}) {
  const extraPreis = (z, g) => !['Mais', 'Salami'].includes(z) ? null
    : z === 'Salami' ? { 22: 1.5, 30: 2, 50: 7 }[g] : { 22: 1, 30: 1, 50: 3 }[g];
  const e = (name, x) => [{ name, ausverkauft: false, ...x }];
  return {
    idBasis: 1000,
    artikel: {
      '40 Margherita':         e('40 Margherita', { art: 'pizza', preise: { 22: 6, 30: 7, 50: 16 }, extraPreis }),
      '41 Salami':             e('41 Salami', { art: 'pizza', preise: { 22: 7, 30: 8, 50: null }, extraPreis }),
      '1 Atas-Tasche':         e('1 Atas-Tasche', { art: 'fleisch', preise: { 'Hähnchen': 7, 'Rind': 8, 'Steak': 11 }, gruppen: [SOSSE, WEG] }),
      '20 Atas-Teller':        e('20 Atas-Teller', { art: 'fleisch', preise: { 'Hähnchen': 12, 'Rind': 13 }, gruppen: [BEILAGE, SOSSE] }),
      '110 Pommes klein':      e('110 Pommes klein', { art: 'quick', preis: 3.5, pfand: 0, gruppen: [] }),
      '133 Tzatziki':          e('133 Tzatziki', { art: 'quick', preis: 1, pfand: 0, gruppen: [], ausverkauft: true }),
      '7 Atas-Bowl Box Steak': e('7 Atas-Bowl Box Steak', { art: 'quick', preis: 9, pfand: 0, zeit: 'steak', gruppen: [] }),
      '128 Hähnchenschenkel':  e('128 Hähnchenschenkel', { art: 'quick', preis: 12, pfand: 0, zeit: 'grill', gruppen: [radio('Reis', 'Pommes')] }),
      'Menü 2: Atas-Tasche':   e('Menü 2: Atas-Tasche', { art: 'quick', preis: 8.5, pfand: 0.25, zeit: 'mittag',
                                  gruppen: [radio('Hähnchen', 'Rind'), radio('Cola', 'Fanta')] }),
      'Mineralwasser':         e('Mineralwasser', { art: 'quick', preis: 1.75, pfand: 0.25, gruppen: [] }),
      // Sorte in 0,33 l und 1 l
      'Cola': [{ name: 'Cola', art: 'quick', preis: 2, pfand: 0.25, gruppen: [], ausverkauft: false },
               { name: 'Cola', art: 'quick', preis: 4, pfand: 0.25, gruppen: [], ausverkauft: false }],
      'Coca Cola 0,33 L':      e('Coca Cola 0,33 L', { art: 'fest', preis: 2.5 }),
    },
    jetzt: { mittag: false, abholung: false, steak: false, rind: true, grill: false, ...jetzt },
  };
}

test('Preise kommen aus der Karte, nie aus der alten Bestellung', () => {
  const r = korbAusBestellung([{ name: '110 Pommes klein', price: 0.01, qty: 2, extraDetails: [], note: '' }], karte());
  assert.deepEqual(r.fehlt, []);
  assert.equal(r.korb.length, 1);
  assert.equal(r.korb[0].basePreis, 3.5);
  assert.equal(r.korb[0].preis, 7);
  assert.equal(r.korb[0].qty, 2);
});

test('Format wie speiseInWarenkorb', () => {
  const [p] = korbAusBestellung([{ name: '110 Pommes klein', price: 3.5, qty: 1, extraDetails: [], note: 'knusprig', _id: 'x' }], karte()).korb;
  assert.deepEqual(Object.keys(p).sort(), ['basePreis', 'extraDetails', 'id', 'name', 'note', 'preis', 'qty']);
  assert.equal(typeof p.id, 'number');
  assert.equal(p.note, 'knusprig');
});

test('Pizza: Grundpreis der Größe plus Extra-Preise der Größe', () => {
  const r = korbAusBestellung([
    { name: '40 Margherita', price: 99, qty: 1, extraDetails: [{ name: '50 cm', price: 0 }, { name: 'Mais', price: 9 }, { name: 'Salami', price: 9 }] },
    { name: '40 Margherita', price: 99, qty: 3, extraDetails: [{ name: '22 cm', price: 0 }] },
  ], karte());
  assert.deepEqual(r.fehlt, []);
  assert.equal(r.korb[0].basePreis, 16 + 3 + 7);
  assert.deepEqual(r.korb[0].extraDetails, [{ name: '50 cm', price: 0 }, { name: 'Mais', price: 3 }, { name: 'Salami', price: 7 }]);
  assert.equal(r.korb[1].preis, 18);
});

test('Pizza: Größe weg, unbekanntes Extra oder ohne Größe → weglassen und melden', () => {
  const r = korbAusBestellung([
    { name: '41 Salami', qty: 1, extraDetails: [{ name: '50 cm', price: 0 }] },
    { name: '40 Margherita', qty: 1, extraDetails: [{ name: '30 cm', price: 0 }, { name: 'Trüffel', price: 5 }] },
    { name: '40 Margherita', qty: 1, extraDetails: [] },
  ], karte());
  assert.equal(r.korb.length, 0);
  assert.deepEqual(r.fehlt, ['41 Salami', '40 Margherita', '40 Margherita']);
});

test('Fleischwahl: Preis der Sorte, Soße und Weglassen geprüft', () => {
  const r = korbAusBestellung([
    { name: '1 Atas-Tasche', price: 1, qty: 1, extraDetails: [{ name: 'Rind', price: 0 }, { name: 'Tzatziki', price: 0 }, { name: 'Chili Sauce', price: 0 }, { name: 'ohne Zwiebeln', price: 0 }] },
    { name: '20 Atas-Teller', price: 1, qty: 1, extraDetails: [{ name: 'Hähnchen', price: 0 }, { name: 'Reis', price: 0 }] },
  ], karte());
  assert.deepEqual(r.fehlt, []);
  assert.equal(r.korb[0].basePreis, 8);
  assert.deepEqual(r.korb[0].extraDetails.map(e => e.name), ['Rind', 'Tzatziki', 'Chili Sauce', 'ohne Zwiebeln']);
  assert.equal(r.korb[1].basePreis, 12);
});

test('Fleischwahl: Pflicht-Beilage fehlt, Option unbekannt, Sorte fehlt → weglassen', () => {
  const r = korbAusBestellung([
    { name: '20 Atas-Teller', qty: 1, extraDetails: [{ name: 'Hähnchen', price: 0 }] },
    { name: '20 Atas-Teller', qty: 1, extraDetails: [{ name: 'Hähnchen', price: 0 }, { name: 'Pommes', price: 0 }, { name: 'BBQ', price: 0 }] },
    { name: '20 Atas-Teller', qty: 1, extraDetails: [{ name: 'Pute', price: 0 }, { name: 'Reis', price: 0 }] },
    { name: '20 Atas-Teller', qty: 1, extraDetails: [{ name: 'Hähnchen', price: 0 }, { name: 'Pommes', price: 0 }, { name: 'Reis', price: 0 }] },
  ], karte());
  assert.equal(r.korb.length, 0);
  assert.equal(r.fehlt.length, 4);
});

test('Steak nur Fr/Sa, Rind nicht Fr/Sa: außerhalb der Zeit weglassen und als zeitgebunden melden', () => {
  const pos = [
    { name: '1 Atas-Tasche', qty: 1, extraDetails: [{ name: 'Steak', price: 0 }] },
    { name: '1 Atas-Tasche', qty: 1, extraDetails: [{ name: 'Rind', price: 0 }] },
    { name: '7 Atas-Bowl Box Steak', qty: 1, extraDetails: [] },
  ];
  const werktag = korbAusBestellung(pos, karte({ steak: false, rind: true }));
  assert.deepEqual(werktag.korb.map(p => p.extraDetails[0] && p.extraDetails[0].name), ['Rind']);
  assert.deepEqual(werktag.zeit, [{ name: '1 Atas-Tasche', grund: 'steak' }, { name: '7 Atas-Bowl Box Steak', grund: 'steak' }]);
  const freitag = korbAusBestellung(pos, karte({ steak: true, rind: false }));
  assert.equal(freitag.korb.length, 2);
  assert.equal(freitag.korb[0].basePreis, 11);
  assert.deepEqual(freitag.zeit, [{ name: '1 Atas-Tasche', grund: 'rind' }]);
  assert.deepEqual(freitag.fehlt, []);
});

test('Mittagsmenü nur zur Mittagszeit und nur bei Abholung; Pfand vom heutigen Stand', () => {
  const pos = [{ name: 'Menü 2: Atas-Tasche', price: 0, qty: 1, extraDetails: [{ name: 'Hähnchen', price: 0 }, { name: 'Fanta', price: 0 }, { name: 'Pfand', price: 0.1 }] }];
  assert.deepEqual(korbAusBestellung(pos, karte({ mittag: false, abholung: true })).zeit, [{ name: 'Menü 2: Atas-Tasche', grund: 'mittag' }]);
  assert.deepEqual(korbAusBestellung(pos, karte({ mittag: true, abholung: false })).zeit, [{ name: 'Menü 2: Atas-Tasche', grund: 'mittag' }]);
  const r = korbAusBestellung(pos, karte({ mittag: true, abholung: true }));
  assert.equal(r.korb.length, 1);
  assert.equal(r.korb[0].basePreis, 8.75);
  assert.deepEqual(r.korb[0].extraDetails, [{ name: 'Hähnchen', price: 0 }, { name: 'Fanta', price: 0 }, { name: 'Pfand', price: 0.25 }]);
  // freitags kein Rind im Mittagsmenü
  const fr = korbAusBestellung([{ ...pos[0], extraDetails: [{ name: 'Rind' }, { name: 'Cola' }] }], karte({ mittag: true, abholung: true, rind: false }));
  assert.deepEqual(fr.zeit, [{ name: 'Menü 2: Atas-Tasche', grund: 'rind' }]);
});

test('Grillhähnchen nur samstags ab 13 Uhr', () => {
  const pos = [{ name: '128 Hähnchenschenkel', qty: 1, extraDetails: [{ name: 'Reis', price: 0 }] }];
  assert.deepEqual(korbAusBestellung(pos, karte({ grill: false })).zeit, [{ name: '128 Hähnchenschenkel', grund: 'grill' }]);
  assert.equal(korbAusBestellung(pos, karte({ grill: true })).korb[0].basePreis, 12);
});

test('Getränk: Pfand neu, ältere Bestellung ohne Pfand bekommt ihn; Sorte in zwei Größen über den Preis', () => {
  const r = korbAusBestellung([
    { name: 'Mineralwasser', price: 1.75, qty: 2, extraDetails: [] },
    { name: 'Cola', price: 2.25, qty: 1, extraDetails: [{ name: 'Pfand', price: 0.25 }] },
    { name: 'Cola', price: 4.25, qty: 1, extraDetails: [{ name: 'Pfand', price: 0.25 }] },
    { name: 'Cola', price: 3.10, qty: 1, extraDetails: [{ name: 'Pfand', price: 0.25 }] },
  ], karte());
  assert.deepEqual(r.korb.map(p => p.basePreis), [2, 2.25, 4.25]);
  assert.equal(r.korb[0].preis, 4);
  assert.deepEqual(r.korb[0].extraDetails, [{ name: 'Pfand', price: 0.25 }]);
  assert.deepEqual(r.fehlt, ['Cola']);
});

test('Ausverkauft, unbekannt, Gratis-Aktion und kaputte Einträge', () => {
  const r = korbAusBestellung([
    { name: '133 Tzatziki', qty: 1, extraDetails: [] },
    { name: '999 Gibt es nicht', qty: 1 },
    { name: 'Pizza Margherita 22 cm (GRATIS)', price: 0, qty: 1 },
    null, 'x', { name: '' }, { name: '__proto__' }, { name: 'constructor' },
    { name: 'Coca Cola 0,33 L', price: 9, qty: 0 },
  ], karte());
  assert.deepEqual(r.fehlt, ['133 Tzatziki', '999 Gibt es nicht', '__proto__', 'constructor']);
  assert.equal(r.korb.length, 1);
  assert.equal(r.korb[0].name, 'Coca Cola 0,33 L');
  assert.equal(r.korb[0].basePreis, 2.5);
  assert.equal(r.korb[0].qty, 1);
});

test('zusammenfuehren: gleiche Zeilen addieren, Gratis- und Zusatzzeilen nicht anfassen', () => {
  const alt = [
    { id: 1, name: '110 Pommes klein', preis: 3.5, basePreis: 3.5, qty: 1, extraDetails: [], note: '' },
    { id: 2, name: 'Pizza Margherita 22 cm (GRATIS)', preis: 0, basePreis: 0, isFree: true },
    { id: 3, name: 'Coca Cola 0,33 L', preis: 2.5, upsell: true },
  ];
  const neu = korbAusBestellung([
    { name: '110 Pommes klein', qty: 2, extraDetails: [] },
    { name: 'Coca Cola 0,33 L', qty: 1, extraDetails: [] },
  ], karte()).korb;
  const k = zusammenfuehren(alt, neu);
  assert.equal(k.length, 4);
  assert.equal(k[0].qty, 3);
  assert.equal(k[0].preis, 10.5);
  assert.equal(k[2].preis, 2.5);
  assert.equal(alt[0].qty, 3); // gleiche Objekte, wie speiseInWarenkorb es auch macht
});

// ─── Wo es hängt (nur gelesen) ───
const index = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('index.html: lädt nachbestellen.js, liest und löscht reorderItems/reorderMode', () => {
  assert.match(index, /<script src="nachbestellen\.js"><\/script>/);
  assert.match(index, /localStorage\.removeItem\(EINTRAEGE\)/);
  assert.match(index, /localStorage\.removeItem\(ART\)/);
  assert.match(index, /Nachbestellen\.korbAusBestellung\(g\.items, karteLesen\(gesperrt\)\)/);
  assert.match(index, /addFreePizzaIfNeeded\(\);\s*renderWarenkorb\(\);/);
});

test('account.html: Anmerkung im Verlauf als Text, nicht als „(${i.note})“', () => {
  const konto = fs.readFileSync(path.join(__dirname, '..', 'account.html'), 'utf8');
  assert.doesNotMatch(konto, /'[^'`]*\(\$\{i\.note\}\)[^'`]*'/);
  assert.match(konto, /\(\$\{esc\(i\.note\)\}\)/);
});
