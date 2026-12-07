// Generator für Google-Angaben (seo-einsetzen.js): beide Fälle (echter Laden, Testbetrieb),
// gültiges JSON-LD, nichts erfunden, und der Stand im Repo. Läuft ohne Netz: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const { execFileSync } = require('node:child_process');
const G = require('../seo-einsetzen');

const wurzel = path.join(__dirname, '..');

// Kleine Beispiel-Stammdaten (ein erfundener Laden, nur für den Test)
const BEISPIEL = {
  name_lang: 'Pizzeria Beispiel', name_kurz: 'Beispiel', ort: 'Musterstadt', plz: '12345',
  strasse: 'Hauptstr. 1', telefon_href: '+491234567', domain: 'pizzeria-beispiel.de',
  lieferorte: [{ ort: 'Musterstadt' }, { ort: 'Nachbardorf' }, { ort: 'Außerhalb (bis 5 km)' }],
  abholung: true,
  seo: { kueche: ['Pizza', 'Pasta'], bild: 'img/pizza.jpg' },
  oeffnungszeiten_tage: { mo: [['11:00', '22:00']], di: [['11:00', '22:00']], mi: [], do: [['11:00', '22:00']],
                          fr: [['11:00', '00:00']], sa: [['12:00', '14:00'], ['17:00', '23:00']], so: [] },
  palette: { akzent: '#123456', grund: '#fafafa' },
};
const KOPF_LIVE = '<!DOCTYPE html>\n<html lang="de">\n<head>\n<meta charset="UTF-8">\n    <title>Alt – Bestellen</title>\n    <meta name="description" content="alt">\n</head>\n<body></body>\n</html>\n';
const KOPF_TEST = KOPF_LIVE.replace('<head>\n', '<head>\n<meta name="robots" content="noindex, nofollow">  <!-- TESTBETRIEB: entfernen, sobald der Standort live geht -->\n');

function ldAus(html) {
  const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, 'JSON-LD fehlt');
  return JSON.parse(m[1]);
}

test('echter Laden: Titel, Beschreibung, canonical, Open Graph, indexierbar mit Sitemap', () => {
  const r = G.erzeugen({ stamm: BEISPIEL, html: KOPF_LIVE });
  assert.equal(r.test, false);
  assert.equal(r.titel, 'Pizzeria Beispiel Musterstadt – Pizza online bestellen | Lieferung & Abholung');
  assert.ok(r.beschreibung.length <= G.MAX_BESCHREIBUNG, r.beschreibung);
  assert.match(r.beschreibung, /Musterstadt/);
  assert.match(r.beschreibung, /Nachbardorf/);
  assert.match(r.beschreibung, /Umgebung \(bis 5 km\)/);
  assert.match(r.block, /<link rel="canonical" href="https:\/\/pizzeria-beispiel\.de\/">/);
  for (const p of ['og:title', 'og:description', 'og:url', 'og:type', 'og:image']) assert.match(r.block, new RegExp(`property="${p}"`));
  assert.match(r.block, /og:image" content="https:\/\/pizzeria-beispiel\.de\/img\/pizza\.jpg"/);
  assert.equal(r.robots, 'User-agent: *\nAllow: /\n\nSitemap: https://pizzeria-beispiel.de/sitemap.xml\n');
  assert.match(r.sitemap, /<loc>https:\/\/pizzeria-beispiel\.de\/<\/loc>/);
  assert.doesNotMatch(r.sitemap, /account\.html/);
  assert.deepEqual(r.fehlt, []);
});

test('Testbetrieb: noindex bleibt, robots.txt sperrt alles und nennt keine Sitemap', () => {
  const r = G.erzeugen({ stamm: BEISPIEL, html: KOPF_TEST });
  assert.equal(r.test, true);
  assert.match(r.robots, /User-agent: \*\nDisallow: \/\n/);
  assert.doesNotMatch(r.robots, /Sitemap/);
  const neu = G.einsetzen(KOPF_TEST, r.block);
  assert.match(neu, /<meta name="robots" content="noindex, nofollow">  <!-- TESTBETRIEB/);
});

test('JSON-LD Restaurant: gültiges JSON, Pflichtangaben, nichts erfunden', () => {
  const r = G.erzeugen({ stamm: BEISPIEL, html: KOPF_LIVE });
  const ld = ldAus(G.einsetzen(KOPF_LIVE, r.block));
  assert.equal(ld['@context'], 'https://schema.org');
  assert.equal(ld['@type'], 'Restaurant');
  assert.equal(ld.name, 'Pizzeria Beispiel');
  assert.equal(ld.url, 'https://pizzeria-beispiel.de/');
  assert.equal(ld.telephone, '+491234567');
  assert.deepEqual(ld.address, { '@type': 'PostalAddress', streetAddress: 'Hauptstr. 1', postalCode: '12345',
                                 addressLocality: 'Musterstadt', addressCountry: 'DE' });
  assert.deepEqual(ld.servesCuisine, ['Pizza', 'Pasta']);
  assert.equal(ld.menu, 'https://pizzeria-beispiel.de/#speisekarte');
  assert.equal(ld.potentialAction['@type'], 'OrderAction');
  assert.equal(ld.potentialAction.target.urlTemplate, 'https://pizzeria-beispiel.de/');
  for (const verboten of ['aggregateRating', 'review', 'priceRange', 'geo']) assert.ok(!(verboten in ld), verboten);
  // Öffnungszeiten: gleiche Zeiten zusammen, zwei Zeiträume am Samstag, Mitternacht als 23:59
  assert.deepEqual(ld.openingHoursSpecification.map(o => [o.dayOfWeek.join(','), o.opens, o.closes]), [
    ['Monday,Tuesday,Thursday', '11:00', '22:00'], ['Friday', '11:00', '23:59'],
    ['Saturday', '12:00', '14:00'], ['Saturday', '17:00', '23:00']]);
});

test('Öffnungszeiten aus oeffnungszeiten.js haben Vorrang vor stammdaten.json', () => {
  const OZ = { 0: null, 1: { von: 600, bis: 1200 }, 2: null, 3: null, 4: null, 5: null, 6: { von: 660, bis: 1440 } };
  const ld = ldAus(G.erzeugen({ stamm: BEISPIEL, oeffnungszeiten: OZ, html: KOPF_LIVE }).block);
  assert.deepEqual(ld.openingHoursSpecification.map(o => [o.dayOfWeek.join(','), o.opens, o.closes]),
    [['Monday', '10:00', '20:00'], ['Saturday', '11:00', '23:59']]);
});

test('fehlende Stammdaten (FEHLT_) werden weggelassen und gemeldet', () => {
  const stamm = { ...BEISPIEL, telefon_href: 'FEHLT_TELEFON', domain: 'FEHLT_DOMAIN', seo: { kueche: [], bild: 'img/fehlt.jpg' } };
  const r = G.erzeugen({ stamm, html: KOPF_LIVE, dateiDa: f => f !== 'img/fehlt.jpg' });
  const ld = ldAus(r.block);
  assert.ok(!('telephone' in ld));
  assert.ok(!('url' in ld) && !('menu' in ld) && !('potentialAction' in ld) && !('image' in ld));
  assert.doesNotMatch(r.block, /canonical|og:url|og:image|FEHLT_/);
  assert.match(r.titel, /– Pizza online bestellen/);          // Titel bleibt nach Muster
  for (const f of ['telefon_href', 'domain', 'seo.kueche']) assert.ok(r.fehlt.includes(f), f);
  assert.ok(r.fehlt.some(f => f.startsWith('seo.bild')));
  assert.doesNotMatch(r.robots, /Sitemap/);
});

test('einsetzen: alter Titel und doppelte Angaben raus, zweiter Lauf ändert nichts', () => {
  const r = G.erzeugen({ stamm: BEISPIEL, html: KOPF_LIVE });
  const einmal = G.einsetzen(KOPF_LIVE, r.block);
  assert.doesNotMatch(einmal, /Alt – Bestellen|content="alt"/);
  assert.equal((einmal.match(/<title>/g) || []).length, 1);
  assert.equal((einmal.match(/name="description"/g) || []).length, 1);
  assert.equal(G.einsetzen(einmal, r.block), einmal);
  // Doppelte Angabe außerhalb des Blocks (von Hand nachgetragen) fliegt beim nächsten Lauf raus
  const doppelt = einmal.replace('</head>', '    <meta property="og:title" content="von Hand">\n</head>');
  assert.equal(G.einsetzen(doppelt, r.block), einmal);
  assert.throws(() => G.einsetzen(einmal.replace(G.ENDE, ''), r.block), /Marker/);
});

test('Repo: index.html, robots.txt, sitemap.xml und manifest.webmanifest sind auf dem Stand (node seo-einsetzen.js --pruefen)', () => {
  const aus = execFileSync(process.execPath, [path.join(wurzel, 'seo-einsetzen.js'), '--pruefen'], { encoding: 'utf8' });
  assert.doesNotMatch(aus, /ANDERS/);
  const index = fs.readFileSync(path.join(wurzel, 'index.html'), 'utf8');
  const ld = ldAus(index);
  assert.equal(ld['@type'], 'Restaurant');
  assert.equal((index.match(/<title>/g) || []).length, 1);
  // ATAS ist live: keine noindex-Zeile, Sitemap in robots.txt
  assert.doesNotMatch(index, /name="robots"[^>]*noindex/);
  assert.match(fs.readFileSync(path.join(wurzel, 'robots.txt'), 'utf8'), /Sitemap: https:\/\/atas-doener-pizza\.com\/sitemap\.xml/);
  // Sprungziel "menu" gibt es auf der Seite
  assert.equal(ld.menu, 'https://atas-doener-pizza.com/#speisekarte');
  assert.match(index, /id="speisekarte"/);
  // Die Nummer im Impressum ist formal keine USt-IdNr.: nie in den Google-Angaben
  const block = index.slice(index.indexOf('<!-- SEO:START'), index.indexOf(G.ENDE));
  assert.doesNotMatch(block, /DE49256708416|vatID|taxID/);
  const yml = fs.readFileSync(path.join(wurzel, '.github', 'workflows', 'deploy.yml'), 'utf8');
  for (const f of ['robots.txt', 'sitemap.xml', 'manifest.webmanifest']) assert.match(yml, new RegExp(`\\b${f.replace('.', '\\.')}\\b`), f);
  assert.doesNotMatch(/for f in ([\s\S]*?); do/.exec(yml)[1], /seo-einsetzen\.js|stammdaten\.json/);
});
