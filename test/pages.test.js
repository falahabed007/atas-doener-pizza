// GitHub Pages (.github/workflows/deploy.yml): veröffentlicht wird nur eine
// Erlaubt-Liste, nicht das ganze Repo. Prüft, dass alles, was die vier Seiten
// laden, auf der Liste steht, und Servercode, Daten und Skripte nicht.
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');

const wurzel = path.join(__dirname, '..');
const yml = fs.readFileSync(path.join(wurzel, '.github', 'workflows', 'deploy.yml'), 'utf8');
const SEITEN = ['index.html', 'account.html', 'impressum.html', 'datenschutz.html'];
const OHNE_DATEIEN = ['img/menu/banner/', 'img/menu/'];

function liste() {
  const dateien = /for f in ([\s\S]*?); do/.exec(yml);
  const ordner  = /for d in ([\s\S]*?); do/.exec(yml);
  // Bildordner: aus ihnen gehen nur die .webp-Bilder hinaus (nicht QUELLEN.md daneben)
  const bilder  = /for b in ([\s\S]*?); do\s*\n\s*mkdir -p "_site\/\$b"\s*\n\s*cp "\$b"\/\*\.webp "_site\/\$b\/"/.exec(yml);
  assert.ok(dateien && ordner && bilder, 'Erlaubt-Liste im Workflow nicht gefunden');
  const teile = t => t.replace(/\\\n/g, ' ').split(/\s+/).filter(Boolean);
  return { dateien: teile(dateien[1]), ordner: teile(ordner[1]), bilder: teile(bilder[1]) };
}

// Lokale Pfade, die eine Seite lädt: src/href-Attribute und 'img/…'-Pfade im Skript
function geladen(datei) {
  const html = fs.readFileSync(path.join(wurzel, datei), 'utf8');
  const pfade = new Set();
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#][^"']*)["']/g)) pfade.add(m[1]);
  for (const m of html.matchAll(/['"]((?:img|fonts|vendor)\/[^'"]+)['"]/g)) pfade.add(m[1]);
  // srcset nennt mehrere Bilder mit Breite ("a.webp 960w, b.webp 1920w"): jedes einzeln
  return [...pfade].flatMap(p => /\s\d+w(,|$)/.test(p) ? p.split(',').map(t => t.trim().split(/\s+/)[0]) : [p])
    .filter(p => !/^(https?:|mailto:|tel:|javascript:|data:|\/\/)/.test(p))
    .filter(p => !p.includes('${') && !p.includes("' +"))
    .map(p => p.split(/[?#]/)[0]);
}

test('Workflow lädt nur _site hoch, nicht das ganze Repo', () => {
  assert.match(yml, /upload-pages-artifact@v3\s*\n\s*with:\s*\n\s*path: '_site'/);
  assert.doesNotMatch(yml, /path: '\.'/);
});

test('alles, was die vier Seiten laden, steht auf der Erlaubt-Liste und liegt im Repo', () => {
  const { dateien, ordner, bilder } = liste();
  for (const s of SEITEN) assert.ok(dateien.includes(s), s);
  assert.ok(dateien.includes('CNAME'));
  for (const s of SEITEN) {
    for (const p of geladen(s)) {
      // ATAS: 'img/menu/banner/' + Kategorie (KATEGORIE_BANNER = true) und 'img/menu/' (Gericht-Fotos,
      // GERICHT_FOTOS = false) zeigen auf Bilder, die es im Repo nicht gibt. Die Seite entfernt ein
      // Banner, das nicht lädt (onerror). Das war schon vor der Liste so und ist gemeldet, nicht geändert.
      if (OHNE_DATEIEN.includes(p)) { assert.ok(!fs.existsSync(path.join(wurzel, p)), `${p} gibt es jetzt: auf die Liste setzen`); continue; }
      // Endet der Pfad auf /, ist es ein Präfix, an das ein Skript Dateinamen hängt
      const drin = p.endsWith('/')
        ? ordner.some(o => (o + '/').startsWith(p)) || bilder.some(b => b + '/' === p)
        : dateien.includes(p) || ordner.some(o => p.startsWith(o + '/'))
          || (p.endsWith('.webp') && bilder.some(b => p.startsWith(b + '/') && !p.slice(b.length + 1).includes('/')));
      assert.ok(drin, `${s} lädt ${p}, der Workflow veröffentlicht es nicht`);
      assert.ok(fs.existsSync(path.join(wurzel, p)), `${p} fehlt im Repo`);
    }
  }
  for (const f of dateien) assert.ok(fs.existsSync(path.join(wurzel, f)), `${f} fehlt im Repo`);
  for (const o of ordner) assert.ok(fs.statSync(path.join(wurzel, o)).isDirectory(), `${o} ist kein Ordner`);
  for (const b of bilder) assert.ok(fs.readdirSync(path.join(wurzel, b)).some(f => f.endsWith('.webp')), `${b}: keine .webp-Bilder`);
});

test('Erscheinungsbild: Logo, Titelbild und die Bild-Bänder der 17 Kategorien gehen hinaus, ihre Quellenliste nicht', () => {
  const { dateien, ordner, bilder } = liste();
  assert.ok(dateien.includes('img/logo.png'));
  assert.ok(ordner.includes('img/design'));
  assert.deepEqual(bilder, ['img/kategorien']);
  for (const f of ['titel-doenerspiess.webp', 'titel-doenerspiess-960.webp']) assert.ok(fs.existsSync(path.join(wurzel, 'img/design', f)), f);
  // Das Skript BANNER setzt 'img/kategorien/<id>.webp' per Skript: jede Überschrift der Karte hat ihr Bild
  const index = fs.readFileSync(path.join(wurzel, 'index.html'), 'utf8');
  assert.match(index, /"url\('img\/kategorien\/" \+ h\.id \+ "\.webp'\)"/);
  for (const m of index.matchAll(/<h2 class="category-title" id="([^"]+)"/g)) {
    assert.ok(fs.existsSync(path.join(wurzel, 'img/kategorien', m[1] + '.webp')), `img/kategorien/${m[1]}.webp fehlt`);
  }
  // QUELLEN.md liegt im Repo, geht aber nicht hinaus (cp nur *.webp, kein ganzer Ordner, keine Einzeldatei)
  assert.ok(!ordner.includes('img/kategorien'));
  assert.ok(!dateien.some(f => f.startsWith('img/kategorien/')));
  assert.doesNotMatch(yml, /cp -R "?img\/kategorien/);
});

test('Servercode, Daten, Skripte und Tests sind nicht öffentlich', () => {
  const { dateien, ordner, bilder } = liste();
  const alles = [...dateien, ...ordner, ...bilder];
  const verboten = ['server.js', 'package.json', 'package-lock.json', 'render.yaml', 'stammdaten.json',
    'HERKUNFT.txt', 'bestellung.js', 'kasse.js', 'kundenkonto.js', 'auto-annahme.js', 'oeffnungszeiten.js',
    'vorbestellung.js', 'printnode-helper.js', 'stripe-direkt.js', 'stripe-direkt.test.js',
    'zaehlung-server.js', 'seo-einsetzen.js', 'beliebt-server.js', 'app-symbole.py',
    'werbung-server.js', 'werkzeug-server.js', 'bestellmails.js', 'abrechnung.js', 'karte.tsv',
    'Menue', 'recht', 'test', 'node_modules', '.github', '.git', '.env', '.',
    'img', 'img/menu', 'img/menu/QUELLEN.md', 'img/kategorien/QUELLEN.md', '.gitignore'];
  for (const v of verboten) assert.ok(!alles.includes(v), `${v} darf nicht auf die Liste`);
  // Kein Server-Baustein, egal wie er heißt: *-server.js und alles, was server.js einbindet
  const server = fs.readFileSync(path.join(wurzel, 'server.js'), 'utf8');
  const vomServer = [...server.matchAll(/require\('\.\/([^']+)'\)/g)].map(m => m[1].replace(/(\.js)?$/, '.js'));
  for (const f of dateien) {
    assert.doesNotMatch(f, /-server\.js$|\.test\.js$|\.py$/, f);
    assert.ok(!vomServer.includes(f) || f === 'werbung.js' || f === 'zaehlung.js' || f === 'beliebt.js', `${f} ist Server-Baustein`);
  }
  // In den veröffentlichten Ordnern liegt nur, was der Browser braucht
  for (const o of ordner) {
    const unpassend = fs.readdirSync(path.join(wurzel, o), { recursive: true })
      .filter(f => /\.(js|json|py|md|txt|tsv|env)$/i.test(f));
    assert.deepEqual(unpassend, [], o);
  }
});
