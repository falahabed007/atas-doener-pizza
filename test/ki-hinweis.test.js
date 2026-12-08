// Kennzeichnung „KI-Beispielbild“ am Titelbild und an jedem Kategorie-Band (Art. 50 KI-VO),
// dazu der Satz über der Karte und im Fuß. Läuft ohne Browser: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');

const index = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const SATZ = 'Die Bilder sind KI-Beispiele. Das Gericht kann anders aussehen.';

test('Banner: Text „KI-Beispielbild“ im ::after, für Vorleseprogramme leer, mit dunkler Ecke', () => {
  const regel = /\.category-title\.mit-banner::after \{ content: "KI-Beispielbild"; content: "KI-Beispielbild" \/ "";([\s\S]*?)\}/.exec(index);
  assert.ok(regel, 'Regel fehlt');
  assert.match(regel[1], /justify-content: flex-end/);
  assert.match(regel[1], /align-items: flex-end/);
  assert.match(regel[1], /radial-gradient\(ellipse [^)]*at 100% 100%/);
  assert.match(regel[1], /var\(--banner, none\)/);
  // die Bänder hängen nur am Skript BANNER und an h2.category-title
  assert.match(index, /h\.classList\.add\('mit-banner'\)/);
});

test('Titelbild: Kennzeichnung direkt am Bild', () => {
  assert.match(index, /<div class="hero-bild">\s*<img [^>]*>\s*<span class="ki-marke" aria-hidden="true">KI-Beispielbild<\/span>[\s\S]*?<\/div>/);
  assert.match(index, /\.ki-marke \{ position: absolute;[^}]*pointer-events: none/);
});

test('Der Satz zu den KI-Bildern steht über der Karte und im Fuß', () => {
  assert.ok(index.includes(`<p class="bild-hinweis">${SATZ}</p>`));
  assert.ok(index.includes(`<p class="fuss-bildhinweis">${SATZ}</p>`));
  // über der Karte: vor der ersten Kategorie
  assert.ok(index.indexOf('<p class="bild-hinweis">') < index.indexOf('<!-- KARTE:START'));
});
