#!/usr/bin/env node
// ═══ FÜR GOOGLE: Titel, Beschreibung, Restaurant-Angaben, robots.txt, Sitemap ═══
// Schreibt aus stammdaten.json (und den Öffnungszeiten aus oeffnungszeiten.js, falls es
// die Datei gibt, sonst aus "oeffnungszeiten_tage" in stammdaten.json):
//   index.html  zwischen <!-- SEO:START --> und <!-- SEO:ENDE --> im <head>: <title>,
//               meta description, canonical, Open Graph, JSON-LD "Restaurant"
//               (Name, Adresse, Telefon, Adresse der Seite, Küche, Öffnungszeiten, Karte,
//               Bestellen) und die Zeilen fürs App-Symbol (Manifest, Symbole, Farbe).
//   robots.txt, sitemap.xml (nur die Bestellseite), manifest.webmanifest
//
// Aufruf:  node seo-einsetzen.js            schreibt (ein zweiter Lauf ändert nichts)
//          node seo-einsetzen.js --pruefen  vergleicht nur, Rückgabe 1 bei Abweichung
//
// Zwei Fälle: Steht in index.html die Zeile <meta name="robots" content="noindex…"> mit
// "TESTBETRIEB" (Demo, Laden noch nicht live), bleibt sie, robots.txt sperrt alles und
// nennt keine Sitemap. Sonst (echter Laden) ist die Seite indexierbar, robots.txt nennt
// die Sitemap.
//
// Nichts erfinden: keine Bewertungen, keine Preisspanne, keine Koordinaten. Fehlt ein
// Stammdatum oder beginnt es mit FEHLT_, bleibt die Angabe weg und wird am Ende gemeldet.
// Beim ersten Lauf (noch keine Marker) nimmt das Skript den alten <title> und doppelte
// Angaben außerhalb des Blocks heraus und setzt den Block an die Stelle des Titels.
//
// Anschlussstellen: Marker SEO:START/SEO:ENDE in index.html; die Dateien robots.txt,
// sitemap.xml und manifest.webmanifest stehen auf der Erlaubt-Liste der Pages
// (.github/workflows/deploy.yml). Die Symbole in img/app/ erzeugt app-symbole.py.
// Reine Funktionen für Tests: test/seo-einsetzen.test.js.
'use strict';
const fs   = require('fs');
const path = require('path');

const START = '<!-- SEO:START – erzeugt aus stammdaten.json von seo-einsetzen.js, nicht von Hand aendern -->';
const ENDE  = '<!-- SEO:ENDE -->';
const MAX_BESCHREIBUNG = 155;
const TAGE_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TAGE_KURZ = ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'];
const SYMBOLE = {
  192: 'img/app/symbol-192.png', 512: 'img/app/symbol-512.png',
  maskable: 'img/app/symbol-512-maskable.png', apple: 'img/app/apple-touch-icon.png',
};

function fehlt(x) { return x === undefined || x === null || (typeof x === 'string' && (!x.trim() || /^FEHLT_/.test(x.trim()))); }
function attr(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function xml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function uhr(min) { return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; }
function liste(w, und = 'und') { return w.length > 1 ? `${w.slice(0, -1).join(', ')} ${und} ${w[w.length - 1]}` : w.join(''); }

/** Ist die Seite im Testbetrieb (noindex-Zeile mit TESTBETRIEB)? */
function testbetrieb(html) {
  return /<meta\s+name="robots"\s+content="[^"]*noindex[^"]*"[^>]*>[^\n]*TESTBETRIEB/i.test(html);
}

/**
 * Öffnungszeiten als { tag (0 = So): [{ von, bis }] in Minuten }.
 * Quelle 1: OEFFNUNGSZEITEN aus oeffnungszeiten.js ({ 0: { von, bis } | null, … }),
 * Quelle 2: stammdaten.oeffnungszeiten_tage ({ mo: [["11:00", "21:00"]], … }; "00:00" als Ende = Mitternacht).
 */
function zeitenLesen(oeffnungszeiten, stamm) {
  const zeiten = {};
  if (oeffnungszeiten && typeof oeffnungszeiten === 'object') {
    for (let t = 0; t < 7; t++) {
      const z = oeffnungszeiten[t];
      zeiten[t] = z && Number.isFinite(z.von) && Number.isFinite(z.bis) ? [{ von: z.von, bis: z.bis }] : [];
    }
    return zeiten;
  }
  const tage = stamm && stamm.oeffnungszeiten_tage;
  if (!tage || typeof tage !== 'object') return null;
  const min = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  for (let t = 0; t < 7; t++) {
    zeiten[t] = (Array.isArray(tage[TAGE_KURZ[t]]) ? tage[TAGE_KURZ[t]] : []).map(([a, b]) => {
      const von = min(a); let bis = min(b);
      if (bis === 0) bis = 24 * 60;
      return von !== null && bis !== null && bis > von ? { von, bis } : null;
    }).filter(Boolean);
  }
  return zeiten;
}

/** openingHoursSpecification: gleiche Zeiten an mehreren Tagen zusammengefasst */
function oeffnungsAngaben(zeiten) {
  if (!zeiten) return [];
  const gruppen = new Map();
  // Montag zuerst, Sonntag zuletzt
  [1, 2, 3, 4, 5, 6, 0].forEach(t => (zeiten[t] || []).forEach(z => {
    // Mitternacht als 23:59: schema.org kennt kein 24:00 (oeffnungszeiten.js: bis 23:59 offen)
    const schluss = z.bis >= 24 * 60 ? '23:59' : uhr(z.bis);
    const k = uhr(z.von) + '-' + schluss;
    if (!gruppen.has(k)) gruppen.set(k, { opens: uhr(z.von), closes: schluss, tage: [] });
    gruppen.get(k).tage.push(TAGE_EN[t]);
  }));
  return [...gruppen.values()].map(g => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: g.tage, opens: g.opens, closes: g.closes }));
}

// Lieferorte für die Beschreibung: "Außerhalb (bis 10 km)" heißt dort "Umgebung (bis 10 km)"
function ortName(o) {
  const n = String(o && o.ort || '').trim();
  const m = /^au(ß|ss)erhalb\s*(\(.*\))?$/i.exec(n);
  return m ? ('Umgebung' + (m[2] ? ' ' + m[2] : '')) : n;
}

/**
 * Alles, was der Generator schreibt, aus den Stammdaten.
 * @param {{ stamm: object, oeffnungszeiten?: object, html: string, dateiDa?: (p: string) => boolean }} o
 * @returns {{ block: string, robots: string, sitemap: string, manifest: string, fehlt: string[], test: boolean }}
 */
function erzeugen({ stamm, oeffnungszeiten = null, html = '', dateiDa = () => true }) {
  const s = stamm || {};
  const seo = s.seo || {};
  const offen = [];
  const merke = (feld, wert) => { if (fehlt(wert)) { offen.push(feld); return false; } return true; };
  const test = testbetrieb(html);

  const name = merke('name_lang', s.name_lang) ? s.name_lang.trim() : 'Bestellseite';
  const ort  = merke('ort', s.ort) ? s.ort.trim() : '';
  const domain = merke('domain', s.domain) ? s.domain.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '') : '';
  const url = domain ? `https://${domain}/` : '';
  const kueche = Array.isArray(seo.kueche) ? seo.kueche.filter(k => !fehlt(k)).map(k => k.trim()) : [];
  if (!kueche.length) offen.push('seo.kueche');
  const haupt = kueche[0] || 'Pizza';
  const orte = (Array.isArray(s.lieferorte) ? s.lieferorte : []).map(ortName).filter(Boolean);
  const abholung = s.abholung !== false;
  const wege = [orte.length ? 'Lieferung' : '', abholung ? 'Abholung' : ''].filter(Boolean);

  const titel = `${name}${ort ? ' ' + ort : ''} – ${haupt} online bestellen${wege.length ? ' | ' + wege.join(' & ') : ''}`;

  // Beschreibung: so viel wie in ~155 Zeichen passt, von reich nach knapp
  const varianten = [];
  for (let k = Math.max(1, Math.min(kueche.length, 4)); k >= 1; k--) {
    for (let n = orte.length; n >= 0; n--) {
      const was = kueche.length ? liste(kueche.slice(0, k)) : haupt;
      const geliefert = n ? `Lieferung nach ${liste(orte.slice(0, n))}` : (orte.length ? 'Lieferung' : '');
      const wie = [geliefert, abholung ? 'Abholung' : ''].filter(Boolean).join(' oder ');
      varianten.push(`${name}${ort ? ' in ' + ort : ''}: ${was} online bestellen.${wie ? ' ' + wie + '.' : ''}`);
    }
  }
  const beschreibung = varianten.find(v => v.length <= MAX_BESCHREIBUNG) || varianten[varianten.length - 1].slice(0, MAX_BESCHREIBUNG);

  let bild = '';
  if (merke('seo.bild', seo.bild)) {
    if (dateiDa(seo.bild)) bild = seo.bild.replace(/^\/+/, '');
    else offen.push('seo.bild (Datei fehlt: ' + seo.bild + ')');
  }
  const bildUrl = bild && url ? url + bild : '';

  // ── JSON-LD Restaurant ──
  const ld = { '@context': 'https://schema.org', '@type': 'Restaurant', name };
  if (url) { ld['@id'] = url + '#restaurant'; ld.url = url; }
  if (bildUrl) ld.image = bildUrl;
  // Logo für die Restaurant-Angaben (schema.org "logo"): freiwillig, nur wenn die Datei im Repo liegt.
  // Eigener Schlüssel logo_suche – seo.logo gehört den Seiten des Servers (werbung-server.js),
  // und der liefert keine Dateien aus.
  if (!fehlt(seo.logo_suche) && url) {
    if (dateiDa(seo.logo_suche)) ld.logo = url + seo.logo_suche.replace(/^\/+/, '');
    else offen.push('seo.logo_suche (Datei fehlt: ' + seo.logo_suche + ')');
  }
  if (merke('telefon_href', s.telefon_href)) ld.telephone = s.telefon_href.trim();
  const adresse = { '@type': 'PostalAddress' };
  if (merke('strasse', s.strasse)) adresse.streetAddress = s.strasse.trim();
  if (merke('plz', s.plz)) adresse.postalCode = String(s.plz).trim();
  if (ort) adresse.addressLocality = ort;
  adresse.addressCountry = 'DE';
  ld.address = adresse;
  if (kueche.length) ld.servesCuisine = kueche;
  const zeiten = oeffnungsAngaben(zeitenLesen(oeffnungszeiten, s));
  if (zeiten.length) ld.openingHoursSpecification = zeiten; else offen.push('Öffnungszeiten');
  if (url) {
    ld.menu = url + '#speisekarte';
    const lieferarten = [];
    if (orte.length) lieferarten.push('http://purl.org/goodrelations/v1#DeliveryModeOwnFleet');
    if (abholung) lieferarten.push('http://purl.org/goodrelations/v1#DeliveryModePickUp');
    ld.potentialAction = {
      '@type': 'OrderAction',
      target: { '@type': 'EntryPoint', urlTemplate: url, inLanguage: 'de-DE',
                actionPlatform: ['http://schema.org/DesktopWebPlatform', 'http://schema.org/MobileWebPlatform'] },
      ...(lieferarten.length ? { deliveryMethod: lieferarten } : {}),
    };
  }
  const ldText = JSON.stringify(ld, null, 2).replace(/</g, '\\u003c').split('\n').map(z => '    ' + z).join('\n');

  // ── App-Symbol ──
  const p = s.palette || {};
  const farbeOk = f => typeof f === 'string' && /^#[0-9a-fA-F]{6}$/.test(f);
  const themaFarbe = farbeOk(p.akzent) ? p.akzent : (farbeOk(s.farbe) ? s.farbe : '');
  const grundFarbe = farbeOk(p.grund) ? p.grund : '';
  if (!themaFarbe) offen.push('palette.akzent');
  const symboleDa = Object.values(SYMBOLE).every(f => dateiDa(f));
  if (!symboleDa) offen.push('App-Symbole in img/app/ (python3 app-symbole.py)');

  const z = [START, `    <title>${attr(titel)}</title>`,
    `    <meta name="description" content="${attr(beschreibung)}">`];
  if (url) z.push(`    <link rel="canonical" href="${attr(url)}">`);
  z.push(`    <meta property="og:type" content="website">`,
    `    <meta property="og:locale" content="de_DE">`,
    `    <meta property="og:site_name" content="${attr(name)}">`,
    `    <meta property="og:title" content="${attr(titel)}">`,
    `    <meta property="og:description" content="${attr(beschreibung)}">`);
  if (url) z.push(`    <meta property="og:url" content="${attr(url)}">`);
  if (bildUrl) z.push(`    <meta property="og:image" content="${attr(bildUrl)}">`);
  z.push(`    <link rel="manifest" href="manifest.webmanifest">`);
  if (themaFarbe) z.push(`    <meta name="theme-color" content="${themaFarbe}">`);
  if (symboleDa) {
    z.push(`    <link rel="icon" href="${SYMBOLE[192]}" sizes="192x192" type="image/png">`,
      `    <link rel="apple-touch-icon" href="${SYMBOLE.apple}">`);
  }
  z.push(`    <meta name="apple-mobile-web-app-title" content="${attr(s.name_kurz && !fehlt(s.name_kurz) ? s.name_kurz.trim() : name)}">`);
  z.push(`    <script type="application/ld+json">`, ldText, `    </script>`, `    ${ENDE}`);
  const block = z.join('\n');

  const robots = test
    ? '# Testbetrieb: Die Seite ist noch nicht freigegeben (noindex in index.html).\nUser-agent: *\nDisallow: /\n'
    : `User-agent: *\nAllow: /\n${url ? `\nSitemap: ${url}sitemap.xml\n` : ''}`;
  const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + (url ? `  <url>\n    <loc>${xml(url)}</loc>\n  </url>\n` : '')
    + '</urlset>\n';

  const manifest = JSON.stringify({
    name, short_name: !fehlt(s.name_kurz) ? s.name_kurz.trim() : name,
    description: beschreibung, lang: 'de', dir: 'ltr',
    id: '/', start_url: '/?von=app', scope: '/', display: 'standalone',
    ...(grundFarbe ? { background_color: grundFarbe } : {}),
    ...(themaFarbe ? { theme_color: themaFarbe } : {}),
    icons: [
      { src: SYMBOLE[192], sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: SYMBOLE[512], sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: SYMBOLE.maskable, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, null, 2) + '\n';

  return { block, robots, sitemap, manifest, fehlt: offen, test, titel, beschreibung, ld };
}

// Angaben, die nur im Block stehen dürfen (außerhalb wären sie doppelt)
const DOPPELT = [
  /[ \t]*<title>[\s\S]*?<\/title>[ \t]*\n?/gi,
  /[ \t]*<meta\s+name="description"[^>]*>[ \t]*\n?/gi,
  /[ \t]*<link\s+rel="canonical"[^>]*>[ \t]*\n?/gi,
  /[ \t]*<meta\s+property="og:[^"]*"[^>]*>[ \t]*\n?/gi,
  /[ \t]*<link\s+rel="manifest"[^>]*>[ \t]*\n?/gi,
  /[ \t]*<meta\s+name="theme-color"[^>]*>[ \t]*\n?/gi,
  /[ \t]*<link\s+rel="apple-touch-icon"[^>]*>[ \t]*\n?/gi,
  /[ \t]*<script\s+type="application\/ld\+json">[\s\S]*?<\/script>[ \t]*\n?/gi,
];

/** Setzt den Block in index.html ein (oder ersetzt ihn); entfernt Doppeltes außerhalb. */
function einsetzen(html, block) {
  const kopfEnde = html.indexOf('</head>');
  if (kopfEnde < 0) throw new Error('index.html hat kein </head>');
  let kopf = html.slice(0, kopfEnde), rest = html.slice(kopfEnde);
  const a = kopf.indexOf('<!-- SEO:START'), e = kopf.indexOf(ENDE);
  if ((a < 0) !== (e < 0) || (a >= 0 && e < a)) throw new Error('Marker SEO:START/SEO:ENDE unvollständig');
  if (kopf.indexOf('<!-- SEO:START', a + 1) > 0) throw new Error('Marker SEO:START doppelt');
  let vor, nach;
  if (a >= 0) {
    const zeilenAnfang = kopf.lastIndexOf('\n', a) + 1;
    vor = kopf.slice(0, zeilenAnfang); nach = kopf.slice(e + ENDE.length);
  } else {
    // erster Lauf: an die Stelle des alten Titels, sonst ans Ende des Kopfs
    const t = /[ \t]*<title>[\s\S]*?<\/title>/i.exec(kopf);
    const stelle = t ? t.index : kopf.length;
    vor = kopf.slice(0, stelle); nach = (t ? '' : '\n') + kopf.slice(t ? stelle + t[0].length : stelle);
  }
  for (const r of DOPPELT) { vor = vor.replace(r, ''); nach = nach.replace(r, ''); }
  return vor + '    ' + block + nach + rest;
}

function hauptprogramm(argv) {
  const wurzel = __dirname;
  const pruefen = argv.includes('--pruefen');
  const lies = f => fs.readFileSync(path.join(wurzel, f), 'utf8');
  const stamm = JSON.parse(lies('stammdaten.json'));
  let oeffnungszeiten = null;
  if (fs.existsSync(path.join(wurzel, 'oeffnungszeiten.js'))) oeffnungszeiten = require('./oeffnungszeiten').OEFFNUNGSZEITEN || null;
  const html = lies('index.html');
  const r = erzeugen({ stamm, oeffnungszeiten, html, dateiDa: f => fs.existsSync(path.join(wurzel, f)) });
  const soll = {
    'index.html': einsetzen(html, r.block),
    'robots.txt': r.robots,
    'sitemap.xml': r.sitemap,
    'manifest.webmanifest': r.manifest,
  };
  let anders = 0;
  for (const [datei, inhalt] of Object.entries(soll)) {
    const pfad = path.join(wurzel, datei);
    const ist = fs.existsSync(pfad) ? fs.readFileSync(pfad, 'utf8') : null;
    if (ist === inhalt) { console.log(`OK      ${datei}`); continue; }
    anders++;
    if (pruefen) console.log(`ANDERS  ${datei}${ist === null ? ' (fehlt)' : ''}`);
    else { fs.writeFileSync(pfad, inhalt); console.log(`GESCHRIEBEN ${datei}`); }
  }
  console.log(r.test ? 'Fall: Testbetrieb (noindex bleibt, robots.txt sperrt alles)' : 'Fall: echter Laden (indexierbar, Sitemap in robots.txt)');
  if (r.fehlt.length) console.log('Weggelassen, weil es fehlt: ' + r.fehlt.join(', '));
  return pruefen && anders ? 1 : 0;
}

module.exports = { erzeugen, einsetzen, testbetrieb, zeitenLesen, oeffnungsAngaben, START, ENDE, SYMBOLE, MAX_BESCHREIBUNG };

if (require.main === module) process.exitCode = hauptprogramm(process.argv.slice(2));
