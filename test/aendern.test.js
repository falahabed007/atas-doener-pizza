// „Ändern“ im Warenkorb (aendern.js): eingebunden, auf der Auslieferungsliste, Grenzen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const pfad = f => path.join(__dirname, '..', f);
const lies = f => fs.readFileSync(pfad(f), 'utf8');
const TAG = '<script src="aendern.js"></script>';

test('aendern.js genau einmal eingebunden, nach den Warenkorb-Funktionen', () => {
  const index = lies('index.html');
  assert.equal(index.split(TAG).length, 2);
  for (const n of ['speiseInWarenkorb', 'renderWarenkorb', 'renderMobileCartOverlay', 'artikelQtyChange']) {
    const i = index.indexOf('function ' + n + '(');
    assert.ok(i > 0, n + ' fehlt');
    assert.ok(index.indexOf(TAG) > i, 'Skript steht vor ' + n);
  }
  // Zeilen werden über ihre Mengen-Knöpfe gefunden
  assert.match(index, /onclick="artikelQtyChange\(\$\{index\},/);
  assert.match(index, /onclick="artikelQtyChangeMobile\(\$\{index\},/);
});

test('keine Knöpfe an Gratis-, Upsell- und Gratis-Getränk-Zeilen; Bestelldaten bleiben unverändert', () => {
  const q = lies('aendern.js');
  assert.match(q, /i\.isFree \|\| i\.upsell \|\| i\.promoDrink/);
  assert.doesNotMatch(q, /\b(item|neu|alt|i)\.(_\w+|wahl|karte)\s*=[^=]/, 'nichts an die Zeile hängen');
  assert.doesNotMatch(q, /fetch\(|XMLHttpRequest|sendBeacon/);
  assert.doesNotThrow(() => new Function(q));
});

test('ausgeliefert: aendern.js steht auf der Liste (Pages-Workflow bzw. Server)', () => {
  const listen = [
    ['.github/workflows/deploy.yml', /for f in [^;]*; do/],
    ['../.github/workflows/deploy-amoura.yml', /for f in [^;]*; do/],
    ['server.js', /const SEITEN_DATEIEN = \[[^\]]*\]/],
  ];
  let geprueft = 0;
  for (const [f, muster] of listen) {
    if (!fs.existsSync(pfad(f))) continue;
    const m = lies(f).match(muster);
    if (!m) continue;
    geprueft++;
    assert.match(m[0], /\baendern\.js\b/, f);
  }
  if (!geprueft) assert.ok(true, 'keine Liste: alle Dateien werden ausgeliefert');
});
