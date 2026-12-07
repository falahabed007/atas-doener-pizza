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
  assert.ok(dateien && ordner, 'Erlaubt-Liste im Workflow nicht gefunden');
  const teile = t => t.replace(/\\\n/g, ' ').split(/\s+/).filter(Boolean);
  return { dateien: teile(dateien[1]), ordner: teile(ordner[1]) };
}

// Lokale Pfade, die eine Seite lädt: src/href-Attribute und 'img/…'-Pfade im Skript
function geladen(datei) {
  const html = fs.readFileSync(path.join(wurzel, datei), 'utf8');
  const pfade = new Set();
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#][^"']*)["']/g)) pfade.add(m[1]);
  for (const m of html.matchAll(/['"]((?:img|fonts|vendor)\/[^'"]+)['"]/g)) pfade.add(m[1]);
  return [...pfade]
    .filter(p => !/^(https?:|mailto:|tel:|javascript:|data:|\/\/)/.test(p))
    .filter(p => !p.includes('${') && !p.includes("' +"))
    .map(p => p.split(/[?#]/)[0]);
}

test('Workflow lädt nur _site hoch, nicht das ganze Repo', () => {
  assert.match(yml, /upload-pages-artifact@v3\s*\n\s*with:\s*\n\s*path: '_site'/);
  assert.doesNotMatch(yml, /path: '\.'/);
});

test('alles, was die vier Seiten laden, steht auf der Erlaubt-Liste und liegt im Repo', () => {
  const { dateien, ordner } = liste();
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
        ? ordner.some(o => (o + '/').startsWith(p))
        : dateien.includes(p) || ordner.some(o => p.startsWith(o + '/'));
      assert.ok(drin, `${s} lädt ${p}, der Workflow veröffentlicht es nicht`);
      assert.ok(fs.existsSync(path.join(wurzel, p)), `${p} fehlt im Repo`);
    }
  }
  for (const f of dateien) assert.ok(fs.existsSync(path.join(wurzel, f)), `${f} fehlt im Repo`);
  for (const o of ordner) assert.ok(fs.statSync(path.join(wurzel, o)).isDirectory(), `${o} ist kein Ordner`);
});

test('Servercode, Daten, Skripte und Tests sind nicht öffentlich', () => {
  const { dateien, ordner } = liste();
  const alles = [...dateien, ...ordner];
  const verboten = ['server.js', 'package.json', 'package-lock.json', 'render.yaml', 'stammdaten.json',
    'HERKUNFT.txt', 'bestellung.js', 'kasse.js', 'kundenkonto.js', 'auto-annahme.js', 'oeffnungszeiten.js',
    'vorbestellung.js', 'printnode-helper.js', 'stripe-direkt.js', 'stripe-direkt.test.js',
    'zaehlung-server.js', 'seo-einsetzen.js', 'beliebt-server.js', 'app-symbole.py',
    'werbung-server.js', 'werkzeug-server.js', 'bestellmails.js', 'abrechnung.js', 'karte.tsv',
    'Menue', 'recht', 'test', 'node_modules', '.github', '.git', '.env', '.',
    'img', 'img/menu', 'img/menu/QUELLEN.md', '.gitignore'];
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
