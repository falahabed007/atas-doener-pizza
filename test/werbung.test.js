// Angebote per E-Mail (werbung.js, werbung-server.js): Wortlaut, Schlüssel, Statusübergänge,
// Sperre 24 h, Mails, Seiten, Versandweg und Anschlussstellen. Läuft ohne Datenbank: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const os     = require('node:os');
const path   = require('node:path');
const W  = require('../werbung');
const WS = require('../werbung-server');
const F  = require('../formular');
const express = require('express');

const wurzel = path.join(__dirname, '..');
const lies = f => fs.readFileSync(path.join(wurzel, f), 'utf8');
const STAMM = require('../stammdaten.json');
const LADEN = WS.ladenAus(STAMM);
const H = 60 * 60 * 1000;
const T0 = new Date('2026-12-06T12:00:00Z');
const nach = h => new Date(T0.getTime() + h * H);

test('Wortlaut: Version aus dem Rumpf, nur bekannte Versionen, Ladenname eingesetzt', () => {
  assert.equal(W.versionAus({ werbung: true }), W.VERSION);
  assert.equal(W.versionAus({ werbung: W.VERSION }), W.VERSION);
  assert.equal(W.versionAus({ werbung: '1999-01-01' }), '');
  assert.equal(W.versionAus({ werbung: 'true' }), '');
  assert.equal(W.versionAus({ werbung: 1 }), '');
  assert.equal(W.versionAus({}), '');
  assert.equal(W.versionAus(null), '');
  assert.equal(W.VERSION, '2026-12-06b');
  assert.equal(W.wortlaut(W.VERSION, 'ATAS Döner & Pizza'),
    'Angebote und Aktionen von ATAS Döner & Pizza per E-Mail erhalten\n' +
    'Freiwillig, deine Bestellung klappt auch ohne. Du bekommst zuerst eine E-Mail zum Bestätigen. ' +
    'Abmelden kannst du dich jederzeit, zum Beispiel über den Link in jeder E-Mail. Mehr in der Datenschutzerklärung.');
  // alte Fassung bleibt bekannt (gespeicherte Einwilligungen verweisen darauf)
  assert.equal(W.versionAus({ werbung: '2026-12-06' }), '2026-12-06');
  assert.equal(W.wortlaut('2026-12-06', 'ATAS Döner & Pizza'),
    'Ja, ich möchte Angebote und Aktionen von ATAS Döner & Pizza per E-Mail erhalten. Abmeldung jederzeit möglich.');
  assert.deepEqual(W.wortlautTeile(W.VERSION, 'X').haekchen, 'Angebote und Aktionen von X per E-Mail erhalten');
  assert.match(W.wortlautTeile(W.VERSION, 'X').erlaeuterung, /\{datenschutz\}\.$/);
  assert.equal(W.wortlaut('gibt-es-nicht', 'X'), '');
  assert.equal(W.wortlaut('toString', 'X'), '');
  assert.match(W.VERSION, /^\d{4}-\d{2}-\d{2}[a-z]?$/);
});

test('E-Mail: klein, getrimmt, unbrauchbare leer; gekürzt für Protokolle', () => {
  assert.equal(W.emailNormal('  Lea.Test@Example.ORG '), 'lea.test@example.org');
  for (const x of ['', 'lea@', 'lea.example.org', 'a b@c.de', '<a@b.de>', null, 5, 'x@y.z']) assert.equal(W.emailNormal(x), '', String(x));
  assert.equal(W.kurzAdresse('abed@fluevate.de'), 'a***@fluevate.de');
  assert.equal(W.kurzAdresse(''), '***');
});

test('Token: zufällig, 43 Zeichen base64url, gespeichert wird nur der SHA-256', () => {
  const a = W.tokenNeu(), b = W.tokenNeu();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(W.tokenFormOk(a));
  for (const x of ['', 'kurz', 'a'.repeat(200), 'ungültig/zeichen' + 'x'.repeat(40), null, {}]) assert.equal(W.tokenFormOk(x), false);
  const h = W.hash(a);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, W.hash(a));
  assert.notEqual(h, W.hash(b));
  assert.ok(!h.includes(a));
});

test('Ablauf: Bestätigungs-Link gilt 7 Tage, nie bestätigte Anmeldung wird nach 30 Tagen gelöscht', () => {
  const bis = W.bestaetigenBis(T0);
  assert.equal(bis.getTime() - T0.getTime(), 7 * 24 * H);
  assert.equal(T0.getTime() - W.offenLoeschenVor(T0).getTime(), 30 * 24 * H);
  const offen = { status: 'offen', bestaetigenBis: bis };
  assert.equal(W.bestaetigenPruefen(offen, nach(7 * 24 - 1)), 'bestaetigen');
  assert.equal(W.bestaetigenPruefen(offen, nach(7 * 24)), 'unbekannt');
  assert.equal(W.bestaetigenPruefen({ status: 'bestaetigt' }, T0), 'schon');
  assert.equal(W.bestaetigenPruefen({ status: 'abgemeldet', bestaetigenBis: bis }, T0), 'unbekannt');
  assert.equal(W.bestaetigenPruefen(null, T0), 'unbekannt');
});

test('Statusübergänge bei einer Bestellung mit Häkchen, Sperre 24 h', () => {
  const offen = { status: 'offen', bestaetigenBis: W.bestaetigenBis(T0), mailGesendetAm: T0 };
  assert.equal(W.schritt(null, T0).tun, 'neu');
  assert.equal(W.schritt(offen, nach(1)).tun, 'nichts');
  assert.equal(W.schritt(offen, nach(23.9)).tun, 'nichts');
  assert.equal(W.schritt(offen, nach(24)).tun, 'neu');
  assert.equal(W.schritt({ ...offen, mailGesendetAm: null }, nach(1)).tun, 'neu');   // letzte Mail fehlgeschlagen
  assert.equal(W.schritt(offen, nach(7 * 24 + 1)).grund, 'Link abgelaufen');
  assert.equal(W.schritt({ status: 'bestaetigt' }, T0).tun, 'nichts');
  assert.equal(W.schritt({ status: 'abgemeldet', abgemeldetAm: T0 }, nach(1)).tun, 'neu');
});

test('Maskieren und Absätze', () => {
  assert.equal(W.maskieren(`<b onclick="x">'&'</b>`), '&lt;b onclick=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/b&gt;');
  assert.equal(W.maskieren(null), '');
  assert.deepEqual(W.absaetze('A\nB\n\n\nC\r\n\r\nD  '), ['A\nB', 'C', 'D']);
  assert.deepEqual(W.absaetze(''), []);
});

test('Bestätigungs-Mail nach Textbaustein b: Datum und Uhrzeit, 7 Tage, 30 Tage, Impressum; keine Werbung, kein Bild', () => {
  const link = 'https://api.atas-doener-pizza.com/api/werbung/bestaetigen?t=' + W.tokenNeu();
  const m = W.bestaetigungsMail({ laden: LADEN, link, angemeldetAm: new Date('2026-12-06T20:30:00Z') });
  assert.equal(m.subject, 'Bitte bestätigen: E-Mails von ATAS Döner & Pizza');
  for (const t of [m.text, m.html]) {
    assert.match(t, /Guten Tag,/);
    assert.match(t, /auf atas-doener-pizza\.com wurde diese E-Mail-Adresse am 06\.12\.2026 um 21:30 Uhr für Angebote und Aktionen von ATAS Döner &(amp;)?\s?Pizza per E-Mail angemeldet\./);
    assert.match(t, /Bitte bestätigen Sie die Anmeldung mit diesem Link:/);
    assert.match(t, /Der Link gilt 7 Tage\./);
    assert.match(t, /Ohne Ihre Bestätigung erhalten Sie keine Angebote per E-Mail, und die Anmeldung wird nach 30 Tagen gelöscht\. Eine Bestellung ist davon nicht betroffen\./);
    assert.match(t, /Adeeba Malik, ATAS Döner &(amp;)?\s?Pizza, Nordstr\. 45a, 59269 Beckum · Telefon 02521 \/ 826 48 00 · E-Mail Atasdoner2@gmail\.com/);
    assert.doesNotMatch(t, /USt-IdNr|DE49256708416/);   // Nummer im Impressum ist formal keine USt-IdNr.: nicht in die Mails
  }
  assert.ok(m.html.includes(W.maskieren(link)));
  assert.ok(m.text.includes(link));
  assert.doesNotMatch(m.html, /<img|<script|Gutschein|Rabatt|Hallo/i);
  const fremd = [...m.html.matchAll(/(?:href|src)="([^"]+)"/g)].map(x => x[1]).filter(u => !u.startsWith('https://api.atas-doener-pizza.com/'));
  assert.deepEqual(fremd, []);
});

test('Seite nach dem Klick: Ladenfarben, Knopf als Formular, kein Skript, keine fremden Hosts', () => {
  const s = W.seite({ laden: LADEN, art: 'schonBestaetigt', zurueck: 'https://atas-doener-pizza.com', formular: '/api/werbung/x?t=a"b', logo: '' });
  assert.match(s, /<form method="post" action="\/api\/werbung\/x\?t=a&quot;b">/);
  assert.ok(s.includes(STAMM.palette.akzent));
  assert.doesNotMatch(s, /<script/i);
  const urls = [...s.matchAll(/(?:href|src|action)="([^"]+)"/g)].map(x => x[1]);
  assert.deepEqual(urls.filter(u => /^(https?:)?\/\//.test(u) && u !== 'https://atas-doener-pizza.com'), []);
  assert.match(W.seite({ laden: LADEN, art: 'gibt-es-nicht', zurueck: '/' }), /Das hat nicht geklappt/);
  // ATAS: Der Server liefert keine Dateien aus – die Seite verweist auf keine (kein Logo, kein Symbol)
  assert.doesNotMatch(W.seite({ laden: LADEN, art: 'bestaetigt', zurueck: '/', logo: LADEN.logo }), /<img|rel="icon"|favicon/);
  assert.equal(LADEN.logo, '');
  assert.match(W.seite({ laden: LADEN, art: 'ungueltig', zurueck: '/' }), /Dieser Link ist abgelaufen oder ungültig\. Es wurde nichts angemeldet\./);
  assert.match(W.seite({ laden: LADEN, art: 'abmeldenUngueltig', zurueck: '/' }), /schreiben Sie an Atasdoner2@gmail\.com\./);
  assert.match(W.seite({ laden: LADEN, art: 'abgemeldet', zurueck: '/' }), /<h1>Sie sind abgemeldet\.<\/h1>[\s\S]*Aus Versehen abgemeldet\?/);
  assert.match(W.seite({ laden: LADEN, art: 'bestaetigt', zurueck: '/' }), /<h1>Danke, Ihre Anmeldung ist bestätigt\.<\/h1>/);
  assert.match(W.seite({ laden: LADEN, art: 'schonBestaetigt', zurueck: '/' }), /Sie müssen nichts mehr tun\./);
});

test('Öffentliche Adresse für Links: API_URL, sonst api.<Domain>', () => {
  assert.equal(WS.linkBasis({}, 'https://atas-doener-pizza.com'), 'https://api.atas-doener-pizza.com');
  assert.equal(WS.linkBasis({}, 'https://www.atas-doener-pizza.com/'), 'https://api.atas-doener-pizza.com');
  assert.equal(WS.linkBasis({ API_URL: 'http://127.0.0.1:5000/' }, 'http://127.0.0.1:6000'), 'http://127.0.0.1:5000');
  assert.equal(WS.linkBasis({}, 'http://127.0.0.1:6000'), '');
});

// Speicher im Arbeitsspeicher mit denselben Bedingungen wie mongoSpeicher.anfrageSpeichern
function speicherImSpeicher() {
  const docs = new Map();
  return {
    docs,
    lesen: async email => docs.get(email) || null,
    async anfrageSpeichern(alt, satz, verlauf) {
      const jetzt = docs.get(satz.email) || null;
      if (!alt) { if (jetzt) return false; docs.set(satz.email, { ...satz, verlauf: [verlauf] }); return true; }
      if (!jetzt || jetzt.status !== alt.status || String(jetzt.mailGesendetAm || null) !== String(alt.mailGesendetAm || null)) return false;
      docs.set(satz.email, { ...jetzt, ...satz, verlauf: [...jetzt.verlauf, verlauf] });
      return true;
    },
    async mailFehlgeschlagen(email) { const d = docs.get(email); if (d && d.status === 'offen') d.mailGesendetAm = null; },
    async mailVermerken(email, m) { const d = docs.get(email); d.bestaetigungsMail = m; d.verlauf.push({ art: 'bestaetigungsMail', ...m }); },
  };
}

function lauf(speicher, postfach, jetzt, extra = {}) {
  return WS.anmeldungAnfragen({ speicher, laden: LADEN, basis: 'https://api.atas-doener-pizza.com', absender: 'ATAS Döner & Pizza <bestellungen@atas-doener-pizza.com>',
    antwortAn: 'Atasdoner2@gmail.com', haekchenAm: new Date('2026-12-06T11:15:00Z'),
    senden: async n => { postfach.push(n); return { ok: true, id: 're_' + postfach.length }; }, jetzt, email: ' Lea@Example.org ', vorname: 'Lea',
    version: W.VERSION, bestellNr: 1001, ...extra });
}

test('Bestellung mit Häkchen: Eintrag offen, genau eine Mail, Token nur als Hash', async () => {
  const sp = speicherImSpeicher(), post = [];
  assert.equal(await lauf(sp, post, T0), 'gesendet');
  assert.equal(post.length, 1);
  assert.equal(post[0].to, 'lea@example.org');
  assert.equal(post[0].from, 'ATAS Döner & Pizza <bestellungen@atas-doener-pizza.com>');
  assert.equal(post[0].reply_to, 'Atasdoner2@gmail.com');
  assert.match(post[0].text, /am 06\.12\.2026 um 12:15 Uhr/, 'Zeitpunkt des Häkchens, nicht der Mail');
  const d = sp.docs.get('lea@example.org');
  assert.equal(d.status, 'offen');
  assert.equal(d.herkunft, 'bestellung');
  assert.equal(d.bestellNr, 1001);
  assert.equal(d.wortlautVersion, W.VERSION);
  assert.equal(d.wortlaut, W.wortlaut(W.VERSION, 'ATAS Döner & Pizza'));
  assert.equal(d.vorname, 'Lea');
  assert.ok(!('ip' in d));
  const token = /bestaetigen\?t=([A-Za-z0-9_-]+)/.exec(post[0].text)[1];
  assert.equal(d.bestaetigenHash, W.hash(token));
  assert.ok(!JSON.stringify(d).includes(token));
  // Nachweis nach Textbaustein h
  assert.equal(d.laden, 'atas');
  assert.equal(d.haekchenAm.toISOString(), '2026-12-06T11:15:00.000Z');
  assert.equal(d.datenschutzFassung, W.FASSUNG.datenschutz);
  assert.equal(d.gutschein, false);
  assert.deepEqual(d.bestaetigungsMail, { am: T0, version: W.FASSUNG.bestaetigungsMail, id: 're_1', gueltigBis: W.bestaetigenBis(T0) });
  assert.deepEqual(d.verlauf.map(v => v.art), ['angefragt', 'bestaetigungsMail']);
  assert.ok(!/ip|agent/i.test(Object.keys(d).join(' ')));
});

test('Aufbewahrung: Nachweis drei Jahre nach der Abmeldung, nach zwei Jahren ohne Aktions-Mail Ruhe', () => {
  const jetzt = new Date('2026-12-06T12:00:00Z');
  assert.equal(W.nachweisLoeschenVor(jetzt).toISOString(), '2023-12-06T12:00:00.000Z');
  assert.equal(W.ruheGrenze(jetzt).toISOString(), '2024-12-06T12:00:00.000Z');
  assert.equal(W.NACHWEIS_JAHRE, 3);
  const server = lies('werbung-server.js');
  assert.match(server, /deleteMany\(\{ status: 'abgemeldet', abgemeldetAm: \{ \$lte: W\.nachweisLoeschenVor\(jetzt\) \} \}\)/);
  assert.match(server, /angefragtAm: \{ \$lte: W\.offenLoeschenVor\(jetzt\) \}/);
});

test('Sperre: zweite Bestellung innerhalb von 24 h → keine zweite Mail; danach eine; bestätigt → keine', async () => {
  const sp = speicherImSpeicher(), post = [];
  await lauf(sp, post, T0);
  assert.equal(await lauf(sp, post, nach(2)), 'nichts');
  assert.equal(post.length, 1);
  assert.equal(await lauf(sp, post, nach(25)), 'gesendet');
  assert.equal(post.length, 2);
  sp.docs.get('lea@example.org').status = 'bestaetigt';
  assert.equal(await lauf(sp, post, nach(60)), 'nichts');
  assert.equal(post.length, 2);
});

test('Abgemeldete Adresse setzt das Häkchen erneut: neuer Ablauf', async () => {
  const sp = speicherImSpeicher(), post = [];
  await lauf(sp, post, T0);
  Object.assign(sp.docs.get('lea@example.org'), { status: 'abgemeldet', abgemeldetAm: nach(1), vorname: undefined });
  assert.equal(await lauf(sp, post, nach(2)), 'gesendet');
  assert.equal(sp.docs.get('lea@example.org').status, 'offen');
  assert.ok(sp.docs.get('lea@example.org').abgemeldetAm, 'Nachweis der Abmeldung bleibt');
});

test('Versandfehler: Bestellung unberührt, nächste Bestellung darf es erneut versuchen', async () => {
  const sp = speicherImSpeicher();
  const fehler = await WS.anmeldungAnfragen({ speicher: sp, laden: LADEN, basis: 'https://api.x.de', absender: 'a@b.de', antwortAn: '',
    senden: async () => ({ ok: false, fehler: 'kaputt' }), jetzt: T0, email: 'lea@example.org', vorname: 'Lea', version: W.VERSION, bestellNr: 1 });
  assert.equal(fehler, 'fehler');
  const post = [];
  assert.equal(await lauf(sp, post, nach(1)), 'gesendet');
});

test('Ohne gültige Adresse, Version oder Link-Adresse: nichts', async () => {
  const sp = speicherImSpeicher(), post = [];
  assert.equal(await lauf(sp, post, T0, { email: 'kaputt' }), 'nichts');
  assert.equal(await lauf(sp, post, T0, { version: '1999-01-01' }), 'nichts');
  assert.equal(await lauf(sp, post, T0, { basis: '' }), 'nichts');
  assert.equal(post.length, 0);
  assert.equal(sp.docs.size, 0);
});

test('Versandweg: Resend wie die Bestellmails, ohne Schlüssel nur in die Fänger-Datei, sonst gar nicht', async () => {
  const gesendet = [];
  const resend = { emails: { send: async n => { gesendet.push(n); return n.to === 'kaputt@x.de' ? { error: { message: 'nein' } } : { data: { id: '1' } }; } } };
  const mitSchluessel = WS.postausgang({ getResend: () => resend, env: { RESEND_API_KEY: 're_x', MAIL_FAENGER_DATEI: '/gibt/es/nicht' } });
  assert.deepEqual(await mitSchluessel({ to: 'a@x.de' }), { ok: true, id: '1' }, 'Nachrichten-ID von Resend für den Nachweis');
  assert.equal((await mitSchluessel({ to: 'kaputt@x.de' })).ok, false);
  assert.equal(gesendet.length, 2);

  const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'werbung-')), 'mails.jsonl');
  const faenger = WS.postausgang({ getResend: () => { throw new Error('darf nicht'); }, env: { MAIL_FAENGER_DATEI: datei } });
  assert.deepEqual(await faenger({ to: 'a@x.de', subject: 'S' }), { ok: true, gefangen: true });
  assert.equal(JSON.parse(fs.readFileSync(datei, 'utf8').trim()).subject, 'S');

  const ohne = WS.postausgang({ getResend: () => { throw new Error('darf nicht'); }, env: {} });
  assert.equal((await ohne({ to: 'a@x.de' })).ok, false);
  assert.equal(WS.mailwegDa({}), false);
  assert.equal(WS.mailwegDa({ MAIL_FAENGER_DATEI: datei }), true);
});

test('Formular: gesetztes Häkchen und ungültige E-Mail → Meldung am E-Mail-Feld nennt beides', () => {
  const w = { vorname: 'Lea', nachname: 'T', telefon: '0171 1234567', email: 'lea@' };
  assert.equal(F.pruefen({ ...w, werbung: true }, 'abholung')[0].text, F.TEXTE.emailWerbung);
  assert.equal(F.pruefen(w, 'abholung')[0].text, F.TEXTE.email);
  assert.deepEqual(F.pruefen({ ...w, email: 'lea@example.org', werbung: true }, 'abholung'), []);
});

test('Anschlussstellen: Seite, Server, Pages', () => {
  const index = lies('index.html'), server = lies('server.js'), yml = lies('.github/workflows/deploy.yml');
  const haken = /<input[^>]*id="c-werbung"[^>]*>/.exec(index)[0];
  assert.match(haken, /aria-describedby="c-werbung-info"/);
  assert.match(index, /<p class="werbung-info" id="c-werbung-info"><\/p>/);
  assert.doesNotMatch(haken, /checked/);
  assert.match(index, /<div class="merken-feld werbung-feld" id="werbung-feld" hidden>\s*<label class="merken-haken">/);
  assert.match(index, /<script src="werbung\.js"><\/script>/);
  assert.equal((index.match(/\.\.\.\(window\.Werbung \? Werbung\.feld\(\) : \{\}\),   \/\/ OPT:WERBUNG/g) || []).length, 2);
  assert.match(index, /werbung: 'c-werbung',/);
  assert.match(server, /const werbungDienst = require\('\.\/werbung-server'\)\(app, \{ express, mongoose, getResend, FRONTEND \}\);/);
  assert.match(server, /werbung:\s+String,/);
  // Bar, Stripe und PayPal (PayPal bietet die Seite derzeit nicht an, die Route gibt es aber)
  assert.equal((server.match(/werbung:\s+werbungDienst\.versionAus\(req\.body\)/g) || []).length, 3);
  // Bar sofort, online an jeder Stelle, an der eine Zahlung eingebucht wird (Stripe: Webhook, verify, Nachholen,
  // Wachhund; PayPal: Capture, Webhook)
  assert.equal((server.match(/werbungDienst\.nachBestellung\(/g) || []).length, 7);
  assert.doesNotMatch(server, /await werbungDienst\.nachBestellung/);
  assert.match(yml, /\bwerbung\.js\b/);
  assert.doesNotMatch(yml, /werbung-server\.js/);
  // Abschnitt im Datenschutztext an allen drei Stellen, auf den „Datenschutzerklärung“ springt
  assert.match(lies('datenschutz.html'), new RegExp('<h3>' + W.TEXTE.datenschutzAbschnitt + '</h3>'));
  for (const f of ['index.html', 'account.html']) {
    assert.match(lies(f), new RegExp('<h4 [^>]*>' + W.TEXTE.datenschutzAbschnitt + '</h4>'), f);
    assert.match(lies(f), /Angebote und Aktionen von ATAS Döner &amp; Pizza per E-Mail erhalten/, f);
  }
});

// ─── Routen mit echtem Express und einem Speicher, der nur mitschreibt ─────────────
async function routen() {
  const aufrufe = [];
  const speicher = {
    pruefen: async h => { aufrufe.push(['pruefen', h]); return h === W.hash(GUT) ? 'bestaetigen' : h === W.hash(SCHON) ? 'schon' : 'unbekannt'; },
    bestaetigen: async h => { aufrufe.push(['bestaetigen', h]); return h === W.hash(GUT) ? { ergebnis: 'bestaetigt', abmeldeToken: W.tokenNeu() } : { ergebnis: 'unbekannt' }; },
    abmelden: async (h, jetzt, weg) => { aufrufe.push(['abmelden', h, weg]); return { ergebnis: h === W.hash(GUT) ? 'abgemeldet' : 'unbekannt' }; },
    setzeBeiAbmeldung() {},
  };
  const app = express();
  app.use(express.json());
  WS(app, { express, mongoose: { connection: { readyState: 0, once() {} } }, getResend: () => null, FRONTEND: 'https://atas-doener-pizza.com',
            env: { API_URL: 'https://api.atas-doener-pizza.com' }, cron: { schedule() {} }, speicher });
  const s = await new Promise(r => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const basis = `http://127.0.0.1:${s.address().port}/api/werbung`;
  return { s, aufrufe, basis };
}
const GUT = 'g'.repeat(43), SCHON = 's'.repeat(43);
const formular = body => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' });

test('Bestätigen: der Link (GET) zeigt nur die Seite mit Knopf, erst der Knopf (POST) bestätigt', async () => {
  const r = await routen();
  try {
    const seite = await fetch(`${r.basis}/bestaetigen?t=${GUT}`);
    const html = await seite.text();
    assert.equal(seite.status, 200);
    assert.match(html, /<h1>Anmeldung bestätigen<\/h1>/);
    assert.match(html, new RegExp(`<form method="post" action="/api/werbung/bestaetigen\\?t=${GUT}"><button type="submit" class="knopf">Anmeldung bestätigen</button>`));
    assert.equal(seite.headers.get('referrer-policy'), 'no-referrer');
    assert.match(seite.headers.get('content-security-policy'), /form-action 'self'/);
    assert.deepEqual(r.aufrufe.map(a => a[0]), ['pruefen'], 'GET ändert nichts');
    const post = await fetch(`${r.basis}/bestaetigen?t=${GUT}`, formular(''));
    assert.equal(post.status, 200);
    assert.match(await post.text(), /Danke, Ihre Anmeldung ist bestätigt\./);
    assert.deepEqual(r.aufrufe.map(a => a[0]), ['pruefen', 'bestaetigen']);
    assert.match(await (await fetch(`${r.basis}/bestaetigen?t=${SCHON}`)).text(), /bereits bestätigt/);
    const falsch = await fetch(`${r.basis}/bestaetigen?t=${'x'.repeat(43)}`);
    assert.equal(falsch.status, 404);
    assert.match(await falsch.text(), /Es wurde nichts angemeldet/);
    assert.equal((await fetch(`${r.basis}/bestaetigen?t=kurz`)).status, 404);
  } finally { r.s.close(); }
});

test('Abmelden: ein Klick genügt (GET), One-Click per POST ohne Weiterleitung, Weg wird vermerkt', async () => {
  const r = await routen();
  try {
    const klick = await fetch(`${r.basis}/abmelden?t=${GUT}`, { redirect: 'manual' });
    assert.equal(klick.status, 200);
    assert.match(await klick.text(), /Sie sind abgemeldet\./);
    const oc = await fetch(`${r.basis}/abmelden?t=${GUT}`, formular('List-Unsubscribe=One-Click'));
    assert.equal(oc.status, 200);
    assert.deepEqual(r.aufrufe.map(a => [a[0], a[2]]), [['abmelden', 'link'], ['abmelden', 'one-click']]);
    const falsch = await fetch(`${r.basis}/abmelden?t=${'x'.repeat(43)}`);
    assert.equal(falsch.status, 404);
    assert.match(await falsch.text(), /Abmelde-Link ist ungültig/);
  } finally { r.s.close(); }
});

test('ATAS: helle Palette – Kopf der Seite dunkel mit heller Schrift, Knopf in der Mail wie auf der Seite', () => {
  const s = W.seite({ laden: LADEN, art: 'bestaetigt', zurueck: '/' });
  assert.equal(STAMM.palette.dunkel, false);
  assert.match(s, new RegExp(`\\.kopf\\{background:${STAMM.palette.schrift};`));
  assert.match(s, /\.kopf span\{color:#fff;/);
  const m = W.bestaetigungsMail({ laden: LADEN, link: 'https://api.atas-doener-pizza.com/x', angemeldetAm: T0 });
  assert.match(m.html, new RegExp(`background:${STAMM.palette.akzent}">\\s*<a [^>]*color:${STAMM.palette.auf_akzent};`));
  assert.equal(LADEN.ustid, '');                       // Nummer aus dem Impressum (formal keine USt-IdNr.) fällt weg
  assert.equal(LADEN.email, 'Atasdoner2@gmail.com');   // Antwortadresse = E-Mail aus dem Impressum
});
