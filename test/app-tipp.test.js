// Seite als Symbol auf dem Handy: Manifest, Symbole, Tipp nach der Bestellung (app-tipp.js,
// seo-einsetzen.js, app-symbole.py). Läuft ohne Browser: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const A = require('../app-tipp');
const G = require('../seo-einsetzen');

const wurzel = path.join(__dirname, '..');
const index  = fs.readFileSync(path.join(wurzel, 'index.html'), 'utf8');
const stamm  = require('../stammdaten.json');

// Breite und Höhe aus dem PNG-Kopf (IHDR)
function pngMass(datei) {
  const b = fs.readFileSync(path.join(wurzel, datei));
  assert.equal(b.toString('ascii', 1, 4), 'PNG', datei);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test('Plattform und Text des Tipps', () => {
  assert.equal(A.plattform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X)', 5), 'ios');
  assert.equal(A.plattform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 5), 'ios');      // iPad mit Mac-Kennung
  assert.equal(A.plattform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome', 0), 'andere');
  assert.equal(A.plattform('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5), 'android');
  const t = p => A.tippText(p).map(x => x.t).join('');
  assert.match(t('ios'), /„Teilen“ und dann auf „Zum Home-Bildschirm“/);
  assert.match(t('android'), /„App installieren“/);
  assert.match(t('andere'), /iPhone: Teilen → „Zum Home-Bildschirm“\. Android: Menü → „App installieren“/);
});

test('Manifest: Name, Start mit ?von=app, eigenständig, Farben aus der Palette, Symbole vorhanden', () => {
  const m = JSON.parse(fs.readFileSync(path.join(wurzel, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.name, stamm.name_lang);
  assert.equal(m.short_name, stamm.name_kurz);
  assert.equal(m.start_url, '/?von=app');
  assert.equal(m.display, 'standalone');
  assert.equal(m.theme_color, stamm.palette.akzent);
  assert.equal(m.background_color, stamm.palette.grund);
  const soll = { 'any 192x192': [192, 192], 'any 512x512': [512, 512], 'maskable 512x512': [512, 512] };
  assert.deepEqual(m.icons.map(i => `${i.purpose} ${i.sizes}`).sort(), Object.keys(soll).sort());
  for (const i of m.icons) assert.deepEqual(pngMass(i.src), soll[`${i.purpose} ${i.sizes}`], i.src);
  assert.deepEqual(pngMass(G.SYMBOLE.apple), [180, 180]);
  // Generator schreibt das Manifest (seo-einsetzen.js --pruefen prüft es mit)
  const r = G.erzeugen({ stamm, html: index, dateiDa: f => fs.existsSync(path.join(wurzel, f)) });
  assert.equal(r.manifest, fs.readFileSync(path.join(wurzel, 'manifest.webmanifest'), 'utf8'));
});

test('Kopf: Manifest, Farbe und Symbole im SEO-Block, kein Service Worker', () => {
  const block = index.slice(index.indexOf('<!-- SEO:START'), index.indexOf(G.ENDE));
  assert.match(block, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(block, /<meta name="theme-color" content="#[0-9a-fA-F]{6}">/);
  assert.match(block, /<link rel="apple-touch-icon" href="img\/app\/apple-touch-icon\.png">/);
  assert.match(block, /<link rel="icon" href="img\/app\/symbol-192\.png"/);
  assert.doesNotMatch(index, /serviceWorker/);
  // Pages liefert bei diesem Laden das ganze Repo aus (path: '.'): Manifest, Symbole und app-tipp.js gehen mit
  const yml = fs.readFileSync(path.join(wurzel, '.github', 'workflows', 'deploy.yml'), 'utf8');
  assert.match(yml, /path: '\.'/);
});

test('Tipp hängt im Bestätigungsfenster, erscheint nach dem Absenden, nicht als App', () => {
  assert.match(index, /<p id="app-tipp" class="app-tipp" hidden><\/p>/);
  const fenster = index.slice(index.indexOf('<div id="dankeModal"'), index.indexOf('<!-- Upsell Modal -->'));
  assert.match(fenster, /id="app-tipp"/);
  assert.match(index, /function starteWarten\(daten\) \{\n\s*if \(window\.AppTipp\) AppTipp\.zeigen\(\);/);
  assert.match(index, /AppTipp\.verbergen\(\)/);
  assert.match(index, /<script src="app-tipp\.js"><\/script>/);
  const quelle = fs.readFileSync(path.join(wurzel, 'app-tipp.js'), 'utf8');
  assert.match(quelle, /display-mode: standalone/);
  assert.doesNotMatch(quelle, /localStorage|sessionStorage|innerHTML/);
});
