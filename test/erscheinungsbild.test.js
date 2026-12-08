// Erscheinungsbild der Bestellseite (Dezember 2026, Entwurf V4), nur
// gelesen: Kopf mit Titelbild (Dönerspieß) und Logo, Kategorie-Leiste, Bild-Band an jeder
// Kategorie, Fuß, Palette Beige/Bordeaux, ATAS-Eigenes (Hinweise, Aktion, „geschlossen“) bleibt,
// keine fremden Adressen beim Laden. Läuft ohne Browser: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');

const wurzel = path.join(__dirname, '..');
const lies = f => fs.readFileSync(path.join(wurzel, f), 'utf8');
const index = lies('index.html');
const karte = index.slice(index.indexOf('<!-- KARTE:START'), index.indexOf('<!-- KARTE:ENDE'));
const titelDerKarte = [...karte.matchAll(/<h2 class="category-title" id="([^"]+)">([^<]+)<\/h2>/g)].map(m => ({ id: m[1], name: m[2] }));
const stamm = JSON.parse(lies('stammdaten.json'));
const IDS = ['mittagsangebote', 'kids', 'taschen', 'dueruem', 'teller', 'grillhaehnchen', 'lahmacun', 'pide',
  'schnitzel', 'auflauf', 'pizza', 'calzone', 'pizzabroetchen', 'snacks', 'salat', 'extras', 'getraenke'];

test('Kopf: Titelbild Dönerspieß als Standbild (zwei Größen, lädt zuerst), kein Video; Logo als Datei, gut sichtbar', () => {
  const bild = /<div class="hero-bild">\s*<img ([^>]*)>/.exec(index);
  assert.ok(bild, 'Titelbild im Kopf fehlt');
  assert.match(bild[1], /src="img\/design\/titel-doenerspiess\.webp"/);
  assert.match(bild[1], /srcset="img\/design\/titel-doenerspiess-960\.webp 960w, img\/design\/titel-doenerspiess\.webp 1920w"/);
  assert.match(bild[1], /width="1920" height="1086"/);
  assert.match(bild[1], /fetchpriority="high"/);
  assert.match(bild[1], /alt=""/);
  for (const f of ['titel-doenerspiess.webp', 'titel-doenerspiess-960.webp']) assert.ok(fs.existsSync(path.join(wurzel, 'img', 'design', f)), f);
  assert.doesNotMatch(index, /<video\b|heroFilm|heroMotion/);
  // Logo: helle Datei für den dunklen Kopf, 104 px hoch (Handy 72 px), Seitenverhältnis bleibt (width: auto)
  assert.match(index, /<a href="#start" class="hero-logo"><img src="img\/logo\.png" width="723" height="441" alt="ATAS Döner &amp; Pizza"><\/a>/);
  assert.ok(fs.existsSync(path.join(wurzel, 'img', 'logo.png')));
  assert.match(index, /\.hero-logo img \{ display: block; height: 104px; width: auto;/);
  assert.match(index, /\.hero-logo img \{ height: 72px; \}/);
  // Kopfzeile und Titel im Fluss untereinander: das Logo überdeckt den Titel nicht
  assert.match(index, /\.hero-scene \{[^}]*display: flex; flex-direction: column;/);
  assert.doesNotMatch(index, /\.hero-text \{[^}]*position: absolute/);
  // Das Logo trägt den Namen: die Überschrift wiederholt „ATAS“ nicht
  assert.match(index, /<p class="hero-zeile"><span aria-hidden="true"><\/span>ATAS · Nordstr\. 45a · 59269 Beckum<\/p>/);
  assert.match(index, /<h1 id="hero-titel">Döner &amp; Pizza<br><em>in Beckum\.<\/em><\/h1>/);
  assert.equal((index.match(/<h1\b/g) || []).length, 1);
  // „Halal Food“ steht auf der gedruckten Karte und seit 12/2026 auch im Kopf und im Fuß (Abed, 08.12.2026)
  assert.match(index, /<p class="hero-halal"><span>Halal Food<\/span><\/p>/);
  assert.match(index, /&middot; Halal Food &middot; Made by /);
});

test('Kopf behält Konto-Knopf (mit Punkt) und Warenkorb; alter Kopf, Hero und Info-Block sind weg', () => {
  assert.match(index, /<a class="atas-account-btn" id="accountHeaderBtn" href="account\.html"/);
  assert.match(index, /id="accountLoggedDot"/);
  assert.match(index, /class="hero-korb" onclick="openMobileCartOverlay\(\)"/);
  assert.match(index, /<header class="hero-kopf" id="atasHeader">/);
  assert.doesNotMatch(index, /<header class="atas-header"|<div class="hero">|class="pizzeria-info-wrapper"|class="mobile-menu-btn"|class="atas-logo"/);
  // Suche weiter über die vorhandenen Funktionen
  for (const s of ['id="searchBarWrap"', 'id="searchInput"', 'oninput="handleSearch(this.value)"', 'onclick="toggleSearch()"', 'onclick="clearSearch()"']) {
    assert.ok(index.includes(s), s);
  }
});

test('Jede Kategorie hat genau ein Bild-Band, keine verwaiste Datei; die alten Banner aus img/menu/banner sind aus', () => {
  const menu = require('../Menue/menu.json');
  assert.deepEqual(menu.kategorien.map(k => k.id), IDS);
  assert.deepEqual(titelDerKarte.map(t => t.id), IDS);
  const liste = /var MIT_BILD = \[([\s\S]*?)\];/.exec(index);
  assert.ok(liste, 'Liste MIT_BILD im Skript BANNER fehlt');
  assert.deepEqual([...liste[1].matchAll(/'([^']+)'/g)].map(m => m[1]), IDS);
  // Das Skript nimmt die id der Überschrift
  assert.match(index, /"url\('img\/kategorien\/" \+ h\.id \+ "\.webp'\)"/);
  const ordner = path.join(wurzel, 'img', 'kategorien');
  const bilder = fs.readdirSync(ordner).filter(d => d.endsWith('.webp')).sort();
  assert.deepEqual(bilder, IDS.map(id => id + '.webp').sort());
  for (const d of bilder) assert.ok(fs.statSync(path.join(ordner, d)).size < 200 * 1024, d + ' zu groß');
  // Erstes Bild sofort, die übrigen erst nahe am Sichtfeld
  assert.match(index, /if \(titel\[0\]\) laden\(titel\[0\]\);/);
  assert.match(index, /new IntersectionObserver\(function\(eintraege\)/);
  // Kartenaufbau: alte Banner aus img/menu/banner aus
  assert.match(index, /var KATEGORIE_BANNER  = false;/);
  // Quellen der Bilder stehen im Ordner
  assert.ok(fs.existsSync(path.join(ordner, 'QUELLEN.md')));
});

test('Kategorie-Leiste und Liste „Kategorien“ führen alle 17 Kategorien in der Reihenfolge der Karte', () => {
  const leiste = [...index.matchAll(/<a href="#([^"]+)" class="cat-nav-link">/g)].map(m => m[1]);
  const liste = [...index.matchAll(/<li><a href="#([^"]+)" onclick="toggleMobileMenu\(\)">([^<]+)<\/a><\/li>/g)];
  assert.deepEqual(leiste, IDS);
  assert.deepEqual(liste.map(m => m[1]), IDS);
  // In der Liste stehen die Namen wörtlich wie die Überschriften der Karte
  assert.deepEqual(liste.map(m => m[2]), titelDerKarte.map(t => t.name));
  assert.match(index, /<nav class="cat-nav-wrap" id="catNavWrap"/);
  assert.match(index, /class="rail-alle" onclick="toggleMobileMenu\(\)"/);
  assert.match(index, /\.cat-nav-wrap \{ position: sticky; top: 0;/);
});

test('Warenkorb-Leiste unten nur am Handy und nur mit Inhalt', () => {
  assert.match(index, /body \.mobile-cart-btn \{ display: none !important; \}/);
  assert.match(index, /body\.korb-voll \.mobile-cart-btn \{ display: flex !important; \}/);
  assert.match(index, /document\.body\.classList\.toggle\('korb-voll', zahl > 0\)/);
  assert.match(index, /<span class="fab-cart-count" id="headerCartCount">0<\/span>/);
  assert.match(index, /<span class="fab-cart-price" id="mobile-cart-price-top">0,00 €<\/span>/);
  assert.match(index, /body\.modal-open \.mobile-cart-btn \{ display: none !important; \}/);
});

test('Fuß: Zeiten, Liefergebiete, Telefon und WhatsApp wie in stammdaten.json; Rechtstexte und Fluevate bleiben', () => {
  const fuss = /<footer class="seiten-fuss">([\s\S]*?)<\/footer>/.exec(index);
  assert.ok(fuss, 'Fuß fehlt');
  const f = fuss[1];
  for (const t of ['mo', 'di', 'mi', 'do']) assert.deepEqual(stamm.oeffnungszeiten_tage[t], [['11:30', '21:00']]);
  assert.deepEqual(stamm.oeffnungszeiten_tage.fr, [['11:30', '22:00']]);
  for (const t of ['sa', 'so']) assert.deepEqual(stamm.oeffnungszeiten_tage[t], [['12:00', '22:00']]);
  assert.match(f, /Mo–Do 11:30–21:00<br>Fr 11:30–22:00<br>Sa, So und Feiertage 12:00–22:00/);
  assert.doesNotMatch(f, /Ruhetag/);
  // Liefergebiete: Fuß, stammdaten.json und AREA_CONFIG sagen dasselbe
  const orte = Object.fromEntries(stamm.lieferorte.map(o => [o.ort, o]));
  assert.equal(orte.Beckum.mbw, 20); assert.equal(orte.Roland.mbw, 20); assert.equal(orte.Beckum.gebuehr, 2); assert.equal(orte.Roland.gebuehr, 2);
  assert.equal(orte.Neubeckum.mbw, 30); assert.equal(orte.Vellern.mbw, 30); assert.equal(orte.Neubeckum.gebuehr, 3); assert.equal(orte.Vellern.gebuehr, 3);
  assert.match(f, /Beckum &amp; Roland ab 20,00&nbsp;€ \(\+2,00&nbsp;€\)/);
  assert.match(f, /Neubeckum &amp; Vellern ab 30,00&nbsp;€ \(\+3,00&nbsp;€\)/);
  assert.match(index, /"beckum":\s+\{ min: 20\.00, fee: 2\.00,/);
  assert.match(index, /"neubeckum": \{ min: 30\.00, fee: 3\.00,/);
  assert.match(f, new RegExp(`<a href="tel:${stamm.telefon_href.replace('+', '\\+')}">${stamm.telefon_anzeige}</a>`));
  assert.match(f, new RegExp(`<a href="https://wa\\.me/${stamm.whatsapp}" target="_blank" rel="noopener">WhatsApp-Bestellung</a>`));
  assert.match(f, /Nordstr\. 45a<br>59269 Beckum/);
  for (const r of ['impressum', 'agb', 'datenschutz', 'allergene']) assert.ok(f.includes(`onclick="openLegal('${r}')"`), r);
  assert.match(f, /Made by <a href="https:\/\/www\.fluevate\.de"/);
  // Der Fuß wandert ans Seitenende (er steht im Quelltext zwischen den Fenstern)
  assert.match(index, /var fuss = document\.querySelector\('\.seiten-fuss'\);\s*if \(fuss\) document\.body\.appendChild\(fuss\);/);
});

test('ATAS-Eigenes bleibt und wird nur eingekleidet: Hinweise, Aktion, Kärtchen, „geschlossen“, Fenster „Dazu noch etwas?“ aus', () => {
  // Hinweis-Leiste über der Karte, befüllt von zeigeHinweise()
  const haupt = index.indexOf('<div class="main-container" id="speisekarte">');
  const hinweise = index.indexOf('<div id="atasHinweise" role="status" aria-live="polite"></div>');
  assert.ok(haupt > 0 && hinweise > haupt && hinweise < index.indexOf('<!-- KARTE:START'));
  assert.match(index, /function zeigeHinweise\(\) \{\n  var box = document\.getElementById\('atasHinweise'\);/);
  assert.match(index, /<a id="atasEcke" href="#taschen"><\/a>/);
  assert.match(index, /#atasEcke \{ top:calc\(74px \+ var\(--hinweis-hoehe, 0px\)\) !important; \}/);
  // Aktionen: Texte und ids wie bisher (zeigen sich nur, solange isPromotionActive() gilt)
  assert.match(index, /<div id="aktionsBanner" style="display:none;/);
  assert.match(index, /Bei jeder Bestellung ab <strong>20 €<\/strong> · kleine Margherita \(22 cm\) · automatisch im Warenkorb/);
  assert.match(index, /<div id="promotionBanner" style="position: fixed;/);
  // Hinweis „geschlossen“ und Fenster „Dazu noch etwas?“
  assert.match(index, /banner\.id = 'atas-closed-banner';/);
  assert.match(index, /#atas-closed-banner \{ box-sizing: border-box; \}/);
  assert.match(index, /window\.UPSELL_AKTIV = false;/);
});

test('Palette Beige/Bordeaux: stammdaten.json, FARBEN in index.html und account.html stimmen überein, Kontraste halten', () => {
  const p = stamm.palette;
  assert.equal(p.dunkel, false);
  assert.equal(p.akzent, '#6d1220');                       // Akzent bleibt Bordeaux
  const soll = `--atas-grund: ${p.grund}; --atas-flaeche: ${p.flaeche}; --atas-flaeche-2: ${p.flaeche_2}; --atas-rahmen: ${p.rahmen};
      --atas-schrift: ${p.schrift}; --atas-schrift-leise: ${p.schrift_leise};
      --atas-akzent: ${p.akzent}; --atas-akzent-2: ${p.akzent_2}; --atas-auf-akzent: ${p.auf_akzent};
      --atas-rot: ${p.rot}; --atas-gruen: ${p.gruen};`;
  assert.ok(index.includes(soll), 'FARBEN in index.html');
  assert.ok(lies('account.html').includes(soll), 'FARBEN in account.html');
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const kr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  // Schrift auf Grund und Fläche, helle Schrift auf den Knopffarben, Schrift im dunklen Kopf und Fuß: mindestens 4,5:1
  for (const [a, b] of [[p.schrift, p.grund], [p.schrift, p.flaeche], [p.schrift_leise, p.grund], [p.schrift_leise, p.flaeche],
    [p.schrift_leise, p.flaeche_2], [p.auf_akzent, p.akzent], [p.auf_akzent, p.akzent_2], [p.auf_akzent, p.gruen], [p.rot, p.flaeche],
    [p.gruen, p.flaeche], [p.akzent, p.grund], ['#f3ece0', '#1d0b10'], ['#ead9b5', '#1d0b10'], ['#e0d3c0', '#1d0b10'],
    ['#ddd0bd', '#1d0b10'], ['#c9b8a6', '#1d0b10'], ['#2a1210', '#ead9b5'], ['#6b5644', '#efe4cf']]) {
    assert.ok(kr(a, b) >= 4.5, `${a} auf ${b}: ${kr(a, b).toFixed(2)}`);
  }
  // Kopf und Fuß stehen fest im Block design-atas
  assert.match(index, /<style id="design-atas">\s*:root \{ --at-dunkel: #1d0b10;/);
  assert.match(index, /\.hero-scene \{[^}]*background: #1d0b10; color: #f3ece0; \}/);
  // Konto, Impressum, Datenschutz: dunkler Kopf mit dem Logo
  for (const f of ['account.html', 'impressum.html', 'datenschutz.html']) {
    assert.match(lies(f), /<img src="img\/logo\.png" width="723" height="441" alt="ATAS Döner &amp; Pizza">/, f);
    assert.match(lies(f), /#1d0b10/, f);
  }
  // Manifest und theme-color aus der Palette (seo-einsetzen.js)
  const m = JSON.parse(lies('manifest.webmanifest'));
  assert.equal(m.background_color, p.grund);
  assert.equal(m.theme_color, p.akzent);
  assert.match(index, new RegExp(`<meta name="theme-color" content="${p.akzent}">`));
});

test('Keine fremden Adressen beim Laden: Schriften und Bilder lokal (CCM19 wie bisher)', () => {
  // rel="canonical" nennt nur die eigene Adresse für Suchmaschinen, der Browser lädt dort nichts
  const geladen = [...index.matchAll(/<(?:link|script|img|video|source)\b(?![^>]*\brel="canonical")[^>]*\b(?:src|href|poster|srcset)="([^"]+)"/g)].map(m => m[1]);
  const fremd = geladen.filter(u => /^(https?:)?\/\//.test(u));
  assert.deepEqual(fremd, ['https://cloud.ccm19.de/app.js?apiKey=d91f8fe22b121050ed740d5fcca83e9251ce35e32ff75726&amp;domain=6ac13bc98391f0e4660f23d2']);
  assert.doesNotMatch(index, /unsplash|fonts\.googleapis|fonts\.gstatic|js\.stripe\.com|cdnjs|jsdelivr|unpkg/);
  assert.doesNotMatch(index, /class="hero"/);
  assert.match(index, /<link rel="stylesheet" href="fonts\/fonts-account\.css">/);
  // Kein fremder Laden im Erscheinungsbild
  for (const f of ['index.html', 'account.html', 'impressum.html', 'datenschutz.html']) assert.doesNotMatch(lies(f), /dream|oliv(?!en)/i, f);
});

test('Neue Texte und Knöpfe ohne Emojis, keine Stempelkarte', () => {
  const teile = [
    index.slice(index.indexOf('<a class="skip-link"'), index.indexOf('<!-- WARENKORB OVERLAY -->')),
    /<footer class="seiten-fuss">[\s\S]*?<\/footer>/.exec(index)[0],
    /<div class="mobile-menu-panel"[\s\S]*?<\/div>/.exec(index)[0],
  ];
  for (const t of teile) assert.doesNotMatch(t, /\p{Extended_Pictographic}/u);
  assert.doesNotMatch(index, /stempel/i);
});

test('Fenster sperren die Seite, ohne die Scrollstelle zu verlieren', () => {
  assert.match(index, /gemerktY = window\.scrollY/);
  assert.match(index, /window\.scrollTo\(0, gemerktY\)/);
  assert.match(index, /'pizzaPopup','pastaPopup','saladPopup','quickPopup','fleischPopup',/);
});

test('Leiste rückt unter den Hinweis „geschlossen“; Scroll-Spy rechnet den Versatz mit', () => {
  assert.match(index, /var hinweis = document\.getElementById\('atas-closed-banner'\);/);
  assert.match(index, /if \(h\) document\.body\.style\.paddingTop = h \+ 'px';/);
  assert.equal((index.match(/var navH = \(wrap\.offsetHeight \|\| 52\) \+ \(parseFloat\(wrap\.style\.top\) \|\| 0\);/g) || []).length, 2);
});
