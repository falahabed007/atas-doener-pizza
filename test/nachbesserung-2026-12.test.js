// Nachbesserungen vom 08.12.2026: Aktions-Hinweis, Kästen im Kundenkonto, Logo und Vorschaubild
// für Google, maschinenlesbares KI-Kennzeichen in den Bilddateien. Läuft ohne Netz: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');

const wurzel = path.join(__dirname, '..');
const lies = f => fs.readFileSync(path.join(wurzel, f), 'utf8');
const index = lies('index.html');

test('Aktions-Hinweis: kein Skript vor der Funktion, kein altes Datum, beide Hinweise hängen an isPromotionActive()', () => {
  // Früher stand direkt hinter dem Banner ein Skript, das isPromotionActive() aufrief, bevor es die Funktion gab.
  assert.doesNotMatch(index, /<div id="aktionsBanner"[\s\S]{0,1500}?<\/div>\s*<script>[\s\S]{0,300}isPromotionActive/);
  const f = /function showPromotionBanner\(\) \{([\s\S]*?)\n    \}/.exec(index);
  assert.ok(f, 'showPromotionBanner fehlt');
  assert.match(f[1], /const breit = document\.getElementById\('aktionsBanner'\);\s*if \(breit && isPromotionActive\(\)\) breit\.style\.display = 'block';/);
  assert.doesNotMatch(index, /01\.08|31\.08\.2026|August 2026/);
  // Die Aktion bleibt aus, bis jemand sie bewusst einschaltet.
  assert.match(index, /function isPromotionActive\(\) \{[\s\S]{0,400}?return false;/);
});

test('Kundenkonto: die drei Kästen haben einen Grund (kein var(--var(...)))', () => {
  const konto = lies('account.html');
  assert.doesNotMatch(konto, /var\(--var\(/);
  for (const k of ['auth-card', 'order-card', 'profile-card']) {
    const regel = new RegExp('\\.' + k + ' \\{[^}]*background: var\\(--atas-flaeche\\);').exec(konto);
    assert.ok(regel, k + ' ohne Grund');
  }
});

test('Google: Vorschaubild und Logo stehen in den Angaben, die Dateien liegen im Repo und auf der Erlaubt-Liste', () => {
  const stamm = JSON.parse(lies('stammdaten.json'));
  assert.equal(stamm.seo.bild, 'img/design/titel-doenerspiess-1200.jpg');
  assert.equal(stamm.seo.logo_suche, 'img/logo-bordeaux.png');
  // seo.logo bleibt leer: Den Schlüssel liest werbung-server.js, und der Server liefert keine Dateien aus.
  assert.equal(stamm.seo.logo, undefined);
  assert.match(index, /<meta property="og:image" content="https:\/\/atas-doener-pizza\.com\/img\/design\/titel-doenerspiess-1200\.jpg">/);
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(index)[1]);
  assert.equal(ld.image, 'https://atas-doener-pizza.com/img/design/titel-doenerspiess-1200.jpg');
  assert.equal(ld.logo, 'https://atas-doener-pizza.com/img/logo-bordeaux.png');
  for (const f of [stamm.seo.bild, stamm.seo.logo_suche]) assert.ok(fs.existsSync(path.join(wurzel, f)), f);
  const yml = lies('.github/workflows/deploy.yml').replace(/\\\n/g, ' ');
  assert.match(/for f in ([^;]+);/.exec(yml)[1], /(^|\s)img\/logo-bordeaux\.png(\s|$)/);
  assert.match(/for d in ([^;]+);/.exec(yml)[1], /(^|\s)img\/design(\s|$)/);
});

test('KI-Bilder: jede Bilddatei trägt das maschinenlesbare Kennzeichen (IPTC trainedAlgorithmicMedia)', () => {
  const dateien = [];
  for (const o of ['img/kategorien', 'img/design']) {
    for (const n of fs.readdirSync(path.join(wurzel, o))) if (/\.(webp|jpe?g|png)$/i.test(n)) dateien.push(o + '/' + n);
  }
  assert.ok(dateien.length >= 20, 'zu wenige Bilder: ' + dateien.length);
  const ohne = dateien.filter(f => !fs.readFileSync(path.join(wurzel, f)).includes('digitalsourcetype/trainedAlgorithmicMedia'));
  assert.deepEqual(ohne, []);
});
