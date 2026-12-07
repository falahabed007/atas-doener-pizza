// Werkzeug-Schnittstelle (werkzeug-server.js) und Aktions-Mail (werbung.js): Schlüssel, Eingabe,
// Maskierung, Übersicht, Versand ohne Doppelte, Sperre, Routen. Läuft ohne Datenbank: npm test
const test    = require('node:test');
const assert  = require('node:assert/strict');
const fs      = require('node:fs');
const path    = require('node:path');
const express = require('express');
const W  = require('../werbung');
const WS = require('../werbung-server');
const K  = require('../werkzeug-server');
const Z  = require('../zaehlung');

const wurzel = path.join(__dirname, '..');
const LADEN = WS.ladenAus(require('../stammdaten.json'));
const SCHLUESSEL = 'k'.repeat(40);
const GUT = { id: '2026-12-nikolaus', betreff: 'Nikolaus-Aktion', ueberschrift: 'Zum Nikolaus', text: 'Absatz 1\n\nAbsatz 2',
              knopf: 'Jetzt bestellen', code: 'NIKO', bestaetigung: 'SENDEN 2026-12-nikolaus' };

test('Schlüssel: fehlend oder zu kurz → 404, falsch → 401, richtig → frei', () => {
  assert.equal(K.schluesselPruefen(undefined, 'Bearer ' + SCHLUESSEL), 404);
  assert.equal(K.schluesselPruefen('', 'Bearer x'), 404);
  assert.equal(K.schluesselPruefen('k'.repeat(31), 'Bearer ' + 'k'.repeat(31)), 404);
  assert.equal(K.schluesselPruefen(SCHLUESSEL, undefined), 401);
  assert.equal(K.schluesselPruefen(SCHLUESSEL, SCHLUESSEL), 401);              // ohne "Bearer "
  assert.equal(K.schluesselPruefen(SCHLUESSEL, 'Bearer ' + 'k'.repeat(39)), 401);
  assert.equal(K.schluesselPruefen(SCHLUESSEL, 'Bearer ' + 'x'.repeat(40)), 401);
  assert.equal(K.schluesselPruefen(SCHLUESSEL, 'Bearer ' + SCHLUESSEL), null);
  assert.equal(K.schluesselPruefen('k'.repeat(32), 'Bearer ' + 'k'.repeat(32)), null);
});

test('Eingabe der Aktion: id, Längen, Pflichtfelder, Bestätigung', () => {
  assert.deepEqual(K.aktionPruefen(GUT).aktion, { id: GUT.id, betreff: GUT.betreff, ueberschrift: GUT.ueberschrift, text: GUT.text, knopf: GUT.knopf, code: 'NIKO' });
  for (const id of ['ab', 'A-B-C', 'mit leer', 'x'.repeat(41), 'ä-aktion', 5, undefined]) {
    assert.ok(K.aktionPruefen({ ...GUT, id, bestaetigung: `SENDEN ${id}` }).fehler, String(id));
  }
  assert.ok(K.aktionPruefen({ ...GUT, id: 'abc', bestaetigung: 'SENDEN abc' }).aktion);
  for (const [feld, max] of Object.entries(K.GRENZEN)) {
    assert.ok(K.aktionPruefen({ ...GUT, [feld]: 'x'.repeat(max) }).aktion, feld + ' genau an der Grenze');
    assert.match(K.aktionPruefen({ ...GUT, [feld]: 'x'.repeat(max + 1) }).fehler, /zu lang/, feld);
  }
  for (const feld of ['betreff', 'ueberschrift', 'text', 'knopf']) {
    assert.ok(K.aktionPruefen({ ...GUT, [feld]: '' }).fehler, feld + ' leer');
    assert.ok(K.aktionPruefen({ ...GUT, [feld]: '   ' }).fehler, feld + ' nur Leerzeichen');
    assert.ok(K.aktionPruefen({ ...GUT, [feld]: 42 }).fehler, feld + ' keine Zahl');
  }
  assert.equal(K.aktionPruefen({ ...GUT, code: undefined }).aktion.code, '');
  assert.ok(K.aktionPruefen({ ...GUT, betreff: 'A\nBcc: x@y.de' }).fehler, 'kein Zeilenumbruch im Betreff');
  assert.ok(K.aktionPruefen({ ...GUT, text: 'A\u0000B' }).fehler, 'keine Steuerzeichen');
  assert.ok(K.aktionPruefen({ ...GUT, bestaetigung: 'SENDEN' }).fehler);
  assert.ok(K.aktionPruefen({ ...GUT, bestaetigung: 'senden 2026-12-nikolaus' }).fehler);
  assert.ok(K.aktionPruefen({ ...GUT, bestaetigung: undefined }).fehler);
  assert.ok(K.aktionPruefen(null).fehler);
  assert.ok(K.aktionPruefen([]).fehler);
  // Test-Mail: ohne bestaetigung, id darf fehlen
  const { bestaetigung, id, ...ohne } = GUT;
  assert.ok(K.aktionPruefen(ohne, { test: true }).aktion);
  assert.ok(K.aktionPruefen({ ...ohne, id: 'X X' }, { test: true }).fehler);
  assert.ok(K.aktionPruefen({ ...GUT, text: '<b>fett</b>' }).aktion, 'HTML ist erlaubt, wird aber maskiert');
  // Betreff als Angebot erkennbar (Textbaustein d)
  for (const b of ['Re: Ihre Pizza', 'AW: Angebot', 'Fwd: x', 'Ihre Bestellung ist da', 'Deine Rechnung']) assert.ok(K.aktionPruefen({ ...GUT, betreff: b }).fehler, b);
  assert.ok(K.aktionPruefen({ ...GUT, betreff: 'Diese Woche bei ATAS Döner & Pizza: Döner für zwei' }).aktion);
});

const WERBUNG = { laden: LADEN, basis: 'https://api.atas-doener-pizza.com', absender: () => 'ATAS Döner & Pizza <bestellungen@atas-doener-pizza.com>',
                  antwortAn: 'Atasdoner2@gmail.com' };

test('Aktions-Mail: alles maskiert, Knopf nur zur eigenen Bestellseite mit ?von=mail, Fuß, Abmeldung', () => {
  const aktion = { betreff: 'B', ueberschrift: '<script>alert(1)</script>', text: 'Hallo <img src=x onerror=1>\n\n"Zwei" & \'drei\'',
                   knopf: '<a href="https://boese.example">Klick</a>', code: '<b>X1</b>' };
  const n = K.aktionsNachricht({ werbung: WERBUNG, aktion, frontend: 'https://atas-doener-pizza.com', an: 'lea@example.org', vorname: '<i>Lea</i>',
    bestaetigtAm: new Date('2026-11-30T10:00:00Z'), abmeldeToken: 'T'.repeat(43) });
  assert.equal(n.to, 'lea@example.org');
  assert.equal(n.from, 'ATAS Döner & Pizza <bestellungen@atas-doener-pizza.com>');
  assert.equal(n.reply_to, 'Atasdoner2@gmail.com');
  assert.equal(n.subject, 'B');
  assert.doesNotMatch(n.html, /<script|<img|<i>|<b>X1|onerror=1"/);
  assert.ok(n.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(n.html.includes('&lt;b&gt;X1&lt;/b&gt;'));
  const hrefs = [...n.html.matchAll(/href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(hrefs, ['https://atas-doener-pizza.com/?von=mail', 'https://api.atas-doener-pizza.com/api/werbung/abmelden?t=' + 'T'.repeat(43),
    'https://atas-doener-pizza.com/datenschutz.html']);
  // Fußzeile nach Textbaustein d
  for (const t of [n.html, n.text]) {
    assert.match(t, /Sie erhalten diese E-Mail, weil Sie Angebote von ATAS Döner &(amp;)?\s?Pizza per E-Mail bestellt und am 30\.11\.2026 bestätigt haben\./);
    assert.match(t, /Keine Angebote mehr\?/);
    assert.match(t, /ein Klick genügt\. Sie können auch auf diese E-Mail antworten oder an Atasdoner2@gmail\.com schreiben\. Dafür entstehen Ihnen keine Kosten außer den üblichen Übermittlungskosten\./);
    assert.match(t, /Adeeba Malik, ATAS Döner &(amp;)?\s?Pizza, Nordstr\. 45a, 59269 Beckum · Telefon 02521 \/ 826 48 00 · E-Mail Atasdoner2@gmail\.com/);
    assert.doesNotMatch(t, /USt-IdNr|DE123456789/);
    assert.match(t, /Datenschutz:/);
  }
  assert.equal(n.headers['List-Unsubscribe'], '<https://api.atas-doener-pizza.com/api/werbung/abmelden?t=' + 'T'.repeat(43) + '>');
  assert.equal(n.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.match(n.text, /Ihr Code: <b>X1<\/b>/);   // Textteil ist kein HTML
  assert.match(n.text, /Jetzt|Klick/);
  assert.match(n.text, /abmelden: https:\/\/api\.atas-doener-pizza\.com/);
  assert.equal(K.aktionsNachricht({ werbung: WERBUNG, aktion, frontend: 'https://atas-doener-pizza.com', an: 'x@y.de', abmeldeToken: 't', test: true }).subject, '[Test] B');
  assert.equal(K.bestellLink('http://127.0.0.1:5000'), 'http://127.0.0.1:5000/?von=mail');
  assert.doesNotMatch(K.aktionsNachricht({ werbung: WERBUNG, aktion: { ...aktion, code: '' }, frontend: 'https://atas-doener-pizza.com', an: 'x@y.de', abmeldeToken: 't' }).html, /Ihr Code/);
});

test('Quelle „mail“: ?von=mail wird gezählt und ausgewertet', () => {
  assert.equal(Z.quelleAus('?von=mail', 'https://mail.google.com/', 'atas-doener-pizza.com'), 'mail');
  assert.equal(Z.quelleAus('?von=MAIL', '', 'atas-doener-pizza.com'), 'mail');
  assert.deepEqual(Z.pruefen({ e: 'besuch', q: 'mail' }), { e: 'besuch', q: 'mail' });
  assert.ok(Z.QUELLEN.includes('mail'));
  const a = Z.auswerten([{ _id: '2026-12-06', e: { besuch: 2 }, q: { mail: { besuch: 2 } } }], '2026-12-06', '2026-12-06', 0);
  assert.equal(a.quellen.mail.besuch, 2);
  for (const q of ['google', 'suche', 'sozial', 'direkt', 'sonst', 'flyer', 'bon', 'karte', 'profil', 'insta', 'app', 'mail']) assert.ok(Z.QUELLEN.includes(q), q);
});

test('Übersicht: Zusammenbau aus der Auswertung von zaehlung.js, Bestellungen je Tag, Umsatz, Quoten 0…1', () => {
  const tage = [
    { _id: '2026-12-05', e: { besuch: 10, warenkorb: 4, formular: 2 }, q: { google: { besuch: 6 }, mail: { besuch: 4, warenkorb: 2 } }, g: { handy: { besuch: 7 }, desktop: { besuch: 3 } } },
    { _id: '2026-12-06', e: { besuch: 30, warenkorb: 6, formular: 3 } },
  ];
  const bestellungen = [
    { createdAt: new Date('2026-12-05T22:30:00Z'), total: 17.49, herkunft: 'chatgpt' },   // 23:30 Berlin → 05.12.
    { createdAt: new Date('2026-12-05T23:30:00Z'), total: 20.1 },                          // 00:30 Berlin → 06.12., ohne Feld
    { createdAt: new Date('2026-12-06T12:00:00Z'), total: 0.3, herkunft: 'chatgpt' },
  ];
  const a = Z.auswerten(tage, '2026-12-04', '2026-12-06', bestellungen.length);
  const u = K.uebersichtBauen({ laden: LADEN, seite: 'https://atas-doener-pizza.com', auswertung: a, bestellungen, werbung: { bestaetigt: 3, offen: 1, abgemeldet: 2 } });
  assert.deepEqual(u.laden, { name: 'ATAS Döner & Pizza', kurz: 'atas', seite: 'https://atas-doener-pizza.com' });
  assert.deepEqual(u.zeitraum, { von: '2026-12-04', bis: '2026-12-06' });
  assert.deepEqual(u.besucher.summe, { besuch: 40, warenkorb: 10, formular: 5 });
  assert.deepEqual(u.besucher.quellen.mail, { besuch: 4, warenkorb: 2, formular: 0 });
  assert.deepEqual(u.besucher.geraete.handy, { besuch: 7, warenkorb: 0, formular: 0 });
  assert.deepEqual(u.besucher.tage, [
    { tag: '2026-12-04', besuch: 0, warenkorb: 0, formular: 0, bestellungen: 0 },
    { tag: '2026-12-05', besuch: 10, warenkorb: 4, formular: 2, bestellungen: 1 },
    { tag: '2026-12-06', besuch: 30, warenkorb: 6, formular: 3, bestellungen: 2 },
  ]);
  // seit 08.12.2026: Bestellungen und Umsatz je Herkunft, ohne Feld unter "unbekannt"
  assert.deepEqual(u.bestellungen, { anzahl: 3, umsatz: 37.89, quellen: { chatgpt: { anzahl: 2, umsatz: 17.79 }, unbekannt: { anzahl: 1, umsatz: 20.1 } } });
  assert.deepEqual(u.quoten, { warenkorb: 0.25, formular: 0.125, bestellung: 0.075 });
  assert.deepEqual(u.werbung, { bestaetigt: 3, offen: 1, abgemeldet: 2 });
  const leer = K.uebersichtBauen({ laden: LADEN, seite: 's', auswertung: Z.auswerten([], '2026-12-06', '2026-12-06', 0), bestellungen: [], werbung: {} });
  assert.deepEqual(leer.quoten, { warenkorb: 0, formular: 0, bestellung: 0 });
  assert.deepEqual(leer.werbung, { bestaetigt: 0, offen: 0, abgemeldet: 0 });
  assert.deepEqual(leer.bestellungen, { anzahl: 0, umsatz: 0, quellen: {} });
  // unbekannter oder manipulierter Wert in der Datenbank → "unbekannt", nie ein fremder Schlüssel
  const fremd = K.uebersichtBauen({ laden: LADEN, seite: 's', auswertung: Z.auswerten([], '2026-12-06', '2026-12-06', 2),
    bestellungen: [{ createdAt: new Date('2026-12-06T12:00:00Z'), total: 5, herkunft: '__proto__' }, { createdAt: new Date('2026-12-06T12:00:00Z'), total: 1, herkunft: 'instagram' }], werbung: {} });
  assert.deepEqual(fremd.bestellungen.quellen, { unbekannt: { anzahl: 1, umsatz: 5 }, instagram: { anzahl: 1, umsatz: 1 } });
  assert.deepEqual(Object.keys(u.besucher.quellen), Z.QUELLEN, 'Besucher: alle Gruppen, auch die neuen');
  assert.deepEqual(Object.keys(u), ['laden', 'zeitraum', 'besucher', 'bestellungen', 'quoten', 'werbung']);
});

// Speicher im Arbeitsspeicher mit denselben Bedingungen wie mongoSpeicher
function aktiv(d, jetzt) {
  const g = W.ruheGrenze(jetzt || new Date());
  return (d.zuletztAngeschriebenAm && d.zuletztAngeschriebenAm >= g) || (d.bestaetigtAm && d.bestaetigtAm >= g);
}
function speicherImSpeicher(uhr) {
  const frisch = new Date('2026-11-01T10:00:00Z');
  const einw = new Map([
    ['e1', { _id: 'e1', email: 'eins@example.org', vorname: 'Eins', status: 'bestaetigt', bestaetigtAm: frisch, erhalten: [], abmelden: [], versand: [] }],
    ['e2', { _id: 'e2', email: 'zwei@example.org', vorname: '', status: 'bestaetigt', bestaetigtAm: frisch, erhalten: [], abmelden: [], versand: [] }],
    // zwei Jahre ohne Aktions-Mail und ohne Bestätigung: wird nicht mehr angeschrieben
    ['e5', { _id: 'e5', email: 'alt@example.org', status: 'bestaetigt', bestaetigtAm: new Date('2024-01-01'), zuletztAngeschriebenAm: new Date('2024-06-01'), erhalten: [], abmelden: [], versand: [] }],
    ['e3', { _id: 'e3', email: 'offen@example.org', status: 'offen', erhalten: [], abmelden: [] }],
    ['e4', { _id: 'e4', email: 'weg@example.org', status: 'abgemeldet', erhalten: [], abmelden: [] }],
  ]);
  const aktionen = new Map();
  let sperre = null;
  return {
    einw, aktionen,
    besucherTage: async () => [{ _id: Z.tagesSchluessel(uhr()), e: { besuch: 4, warenkorb: 2, formular: 1 } }],
    bestellungenIm: async () => [{ createdAt: uhr(), total: 12.5, herkunft: 'maps' }],
    werbeZahlen: async () => ({ bestaetigt: [...einw.values()].filter(d => d.status === 'bestaetigt').length, offen: 1, abgemeldet: 1 }),
    liste: async () => [...aktionen.values()].sort((a, b) => b.gesendetAm - a.gesendetAm),
    gibtEs: async id => aktionen.has(id),
    async sperreNehmen(id, jetzt) {
      if (sperre && sperre.bis > jetzt) return { ok: false, ab: sperre.bis };
      sperre = { bis: new Date(jetzt.getTime() + K.SPERRE_MS), id };
      return { ok: true };
    },
    async sperreFreigeben(id) { if (sperre && sperre.id === id) sperre.bis = new Date(0); },
    async anlegen(doc) { if (aktionen.has(doc._id)) return false; aktionen.set(doc._id, { ...doc }); return true; },
    empfaengerIds: async jetzt => [...einw.values()].filter(d => d.status === 'bestaetigt' && aktiv(d, jetzt)).map(d => d._id),
    async beanspruchen(id, aktionId, h, jetzt) {
      const d = einw.get(id);
      if (!d || d.status !== 'bestaetigt' || d.erhalten.includes(aktionId) || !aktiv(d, jetzt)) return null;
      d.erhalten.push(aktionId); d.abmelden.push({ h, aktion: aktionId, am: jetzt }); d.zuletztAngeschriebenAm = jetzt;
      return { _id: d._id, email: d.email, vorname: d.vorname, bestaetigtAm: d.bestaetigtAm };
    },
    async versandVermerken(id, v) { einw.get(id).versand.push(v); },
    async zaehlen(aktionId, feld) { aktionen.get(aktionId)[feld]++; },
    async fertig(aktionId) { const a = aktionen.get(aktionId); if (a.status === 'laeuft') a.status = 'fertig'; },
    async abmeldungZaehlen(aktionId) { aktionen.get(aktionId).abmeldungen++; },
  };
}

test('Versand: nur Bestätigte, jede Mail mit eigenem Abmelde-Link, zweiter Lauf schickt niemandem doppelt', async () => {
  const sp = speicherImSpeicher(() => new Date());
  sp.aktionen.set('a1', { _id: 'a1', gesendet: 0, fehler: 0, abmeldungen: 0, status: 'laeuft' });
  const post = [];
  const bauen = (doc, token) => ({ to: doc.email, token });
  const senden = async n => { post.push(n); return n.to === 'zwei@example.org' && post.length < 3 ? { ok: false, fehler: 'x' } : { ok: true }; };
  const ids = ['e1', 'e2', 'e3', 'e4', 'e5'];
  const r1 = await K.versandLauf({ speicher: sp, senden, bauen, aktionId: 'a1', empfaenger: ids, pause: 0, uhr: () => new Date('2026-12-06T18:00:00Z') });
  assert.deepEqual(post.map(n => n.to), ['eins@example.org', 'zwei@example.org']);
  assert.deepEqual(r1, { gesendet: 1, fehler: 1 });
  assert.equal(sp.aktionen.get('a1').status, 'fertig');
  assert.equal(sp.aktionen.get('a1').gesendet, 1);
  assert.equal(sp.aktionen.get('a1').fehler, 1);
  assert.notEqual(post[0].token, post[1].token);
  assert.equal(sp.einw.get('e1').abmelden[0].h, W.hash(post[0].token));
  assert.equal(sp.einw.get('e1').abmelden[0].aktion, 'a1');
  // Versandprotokoll je Empfänger: Aktion, Zeitpunkt, Ergebnis (Textbaustein h)
  assert.deepEqual(sp.einw.get('e1').versand, [{ aktion: 'a1', am: new Date('2026-12-06T18:00:00Z'), ok: true, id: null }]);
  assert.deepEqual(sp.einw.get('e2').versand.map(v => [v.aktion, v.ok]), [['a1', false]]);
  assert.deepEqual(sp.einw.get('e5').versand, [], 'zwei Jahre Ruhe: nicht angeschrieben');
  // zweiter Lauf derselben Aktion (z. B. Wiederholung nach Neustart): niemand bekommt sie noch einmal
  const r2 = await K.versandLauf({ speicher: sp, senden, bauen, aktionId: 'a1', empfaenger: ids, pause: 0 });
  assert.deepEqual(r2, { gesendet: 0, fehler: 0 });
  assert.equal(post.length, 2);
  // mitten im Versand abgemeldet → bekommt nichts
  sp.aktionen.set('a2', { _id: 'a2', gesendet: 0, fehler: 0, abmeldungen: 0, status: 'laeuft' });
  sp.einw.get('e2').status = 'abgemeldet';
  await K.versandLauf({ speicher: sp, senden, bauen, aktionId: 'a2', empfaenger: ids, pause: 0 });
  assert.deepEqual(post.slice(2).map(n => n.to), ['eins@example.org']);
});

test('Versand: gedrosselt (Pause zwischen den Mails)', async () => {
  const sp = speicherImSpeicher(() => new Date());
  sp.aktionen.set('a1', { _id: 'a1', gesendet: 0, fehler: 0, abmeldungen: 0, status: 'laeuft' });
  const pausen = [];
  await K.versandLauf({ speicher: sp, senden: async () => ({ ok: true }), bauen: d => d, aktionId: 'a1', empfaenger: ['e1', 'e2'],
                        warten: async ms => { pausen.push(ms); } });
  assert.deepEqual(pausen, [500, 500]);
  assert.ok(K.PAUSE_MS >= 500, 'höchstens 2 Mails je Sekunde');
});

// ─── Routen mit echtem Express, ohne Datenbank ──────────────────────────────
async function server({ env, mailweg = true }) {
  let jetzt = new Date('2026-12-06T17:00:00Z');
  const uhr = () => jetzt;
  const sp = speicherImSpeicher(uhr);
  const post = [];
  let abmeldung = null;
  const werbung = { ...WERBUNG, mailwegDa: () => mailweg, senden: async n => { post.push(n); return { ok: true }; }, beiAbmeldung: fn => { abmeldung = fn; } };
  const app = express();
  app.use(express.json());
  K(app, { express, mongoose: null, Order: null, werbung, FRONTEND: 'https://atas-doener-pizza.com', env, speicher: sp, uhr, pause: 0 });
  const s = await new Promise(r => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const basis = `http://127.0.0.1:${s.address().port}/api/intern`;
  async function rufe(pfad, { methode = 'GET', rumpf, schluessel = SCHLUESSEL, roh } = {}) {
    const kopf = { 'Content-Type': 'application/json' };
    if (schluessel) kopf.Authorization = 'Bearer ' + schluessel;
    const r = await fetch(basis + pfad, { method: methode, headers: kopf, body: methode === 'GET' ? undefined : roh !== undefined ? roh : rumpf ? JSON.stringify(rumpf) : undefined });
    return { status: r.status, d: await r.json(), kopf: r.headers };
  }
  const warten = () => new Promise(r => setTimeout(r, 30));
  return { s, sp, post, rufe, warten, weiter: h => { jetzt = new Date(jetzt.getTime() + h * 3600 * 1000); }, abmeldung: () => abmeldung };
}

test('Routen: ohne oder mit zu kurzer Variable ist alles unter /api/intern/ 404', async () => {
  for (const env of [{}, { WERKZEUG_SCHLUESSEL: 'k'.repeat(31) }]) {
    const t = await server({ env });
    try {
      for (const [pfad, methode] of [['/uebersicht', 'GET'], ['/aktionen', 'GET'], ['/aktion/test', 'POST'], ['/aktion/senden', 'POST'], ['/gibt-es-nicht', 'GET']]) {
        const r = await t.rufe(pfad, { methode, rumpf: GUT, schluessel: env.WERKZEUG_SCHLUESSEL || SCHLUESSEL });
        assert.equal(r.status, 404, pfad);
        assert.equal(r.kopf.get('cache-control'), 'no-store');
      }
      assert.equal((await t.rufe('/aktion/senden', { methode: 'POST', roh: '{kaputt' })).status, 404, 'kaputtes JSON verrät nichts');
      assert.equal(t.post.length, 0);
    } finally { t.s.close(); }
  }
});

test('Routen: ohne oder mit falschem Schlüssel 401, mit Schlüssel JSON und no-store', async () => {
  const t = await server({ env: { WERKZEUG_SCHLUESSEL: SCHLUESSEL, OWNER_EMAIL: 'Abed@FlueVate.de' } });
  try {
    assert.equal((await t.rufe('/uebersicht', { schluessel: null })).status, 401);
    assert.equal((await t.rufe('/uebersicht', { schluessel: 'x'.repeat(40) })).status, 401);
    assert.equal((await t.rufe('/aktion/senden', { methode: 'POST', rumpf: GUT, schluessel: 'x'.repeat(40) })).status, 401);
    const u = await t.rufe('/uebersicht');
    assert.equal(u.status, 200);
    assert.equal(u.kopf.get('cache-control'), 'no-store');
    assert.equal(u.d.zeitraum.bis, '2026-12-06');
    assert.equal(u.d.zeitraum.von, '2026-11-07');
    assert.equal(u.d.besucher.tage.length, 30);
    assert.deepEqual(u.d.bestellungen, { anzahl: 1, umsatz: 12.5, quellen: { maps: { anzahl: 1, umsatz: 12.5 } } });
    assert.equal(u.d.quoten.bestellung, 0.25);
    assert.deepEqual(u.d.werbung, { bestaetigt: 3, offen: 1, abgemeldet: 1 });
    assert.equal((await t.rufe('/uebersicht?von=2026-13-01')).status, 400);
    assert.equal((await t.rufe('/uebersicht?von=2025-01-01&bis=2026-12-06')).status, 400, 'höchstens 400 Tage');
    const kaputt = await t.rufe('/aktion/senden', { methode: 'POST', roh: '{kaputt' });
    assert.equal(kaputt.status, 400);
    assert.match(kaputt.d.message, /JSON/);
    assert.equal((await t.rufe('/gibt-es-nicht')).status, 404);
  } finally { t.s.close(); }
});

test('aktion/test: genau eine Mail, nur an OWNER_EMAIL, Adresse gekürzt; ohne Mailweg 503', async () => {
  const t = await server({ env: { WERKZEUG_SCHLUESSEL: SCHLUESSEL, OWNER_EMAIL: 'Abed@FlueVate.de' } });
  try {
    const r = await t.rufe('/aktion/test', { methode: 'POST', rumpf: { ...GUT, an: 'fremd@example.org', to: 'fremd@example.org', email: 'fremd@example.org' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.d, { gesendet: true, an: 'a***@fluevate.de' });
    assert.equal(t.post.length, 1);
    assert.equal(t.post[0].to, 'abed@fluevate.de');
    assert.match(t.post[0].subject, /^\[Test\] Nikolaus-Aktion$/);
    assert.equal(t.sp.aktionen.size, 0, 'Test legt keine Aktion an und sperrt nichts');
    assert.equal((await t.rufe('/aktion/test', { methode: 'POST', rumpf: { ...GUT, betreff: '' } })).status, 400);
  } finally { t.s.close(); }
  const ohneMail = await server({ env: { WERKZEUG_SCHLUESSEL: SCHLUESSEL, OWNER_EMAIL: 'abed@fluevate.de' }, mailweg: false });
  try {
    const r = await ohneMail.rufe('/aktion/test', { methode: 'POST', rumpf: GUT });
    assert.equal(r.status, 503);
    assert.match(r.d.message, /RESEND_API_KEY/);
  } finally { ohneMail.s.close(); }
  const ohneAdresse = await server({ env: { WERKZEUG_SCHLUESSEL: SCHLUESSEL } });
  try { assert.equal((await ohneAdresse.rufe('/aktion/test', { methode: 'POST', rumpf: GUT })).status, 503); }
  finally { ohneAdresse.s.close(); }
});

test('aktion/senden: nur an Bestätigte, gleiche id → 409 ohne Versand, Sperre 24 h → 429, danach wieder frei', async () => {
  const t = await server({ env: { WERKZEUG_SCHLUESSEL: SCHLUESSEL, OWNER_EMAIL: 'abed@fluevate.de' } });
  try {
    assert.equal((await t.rufe('/aktion/senden', { methode: 'POST', rumpf: { ...GUT, bestaetigung: 'SENDEN anders' } })).status, 400);
    const r = await t.rufe('/aktion/senden', { methode: 'POST', rumpf: GUT });
    assert.equal(r.status, 200);
    assert.deepEqual(r.d, { id: GUT.id, empfaenger: 2, status: 'laeuft' });
    await t.warten();
    assert.deepEqual(t.post.map(n => n.to).sort(), ['eins@example.org', 'zwei@example.org']);
    assert.ok(t.post.every(n => n.headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click'));
    const liste = await t.rufe('/aktionen');
    assert.deepEqual(liste.d.aktionen.map(a => [a.id, a.empfaenger, a.gesendet, a.fehler, a.abmeldungen, a.status]), [[GUT.id, 2, 2, 0, 0, 'fertig']]);
    assert.equal(liste.d.aktionen[0].gesendetAm, '2026-12-06T17:00:00.000Z');
    // gleiche id: 409, nichts wird gesendet – auch nach Ablauf der Sperre
    assert.equal((await t.rufe('/aktion/senden', { methode: 'POST', rumpf: GUT })).status, 409);
    t.weiter(25);
    assert.equal((await t.rufe('/aktion/senden', { methode: 'POST', rumpf: GUT })).status, 409);
    await t.warten();
    assert.equal(t.post.length, 2);
    // neue id innerhalb von 24 h: 429
    const zweite = { ...GUT, id: 'zweite', bestaetigung: 'SENDEN zweite' };
    const dritte = { ...GUT, id: 'dritte', bestaetigung: 'SENDEN dritte' };
    assert.equal((await t.rufe('/aktion/senden', { methode: 'POST', rumpf: zweite })).status, 200);
    await t.warten();
    const gesperrt = await t.rufe('/aktion/senden', { methode: 'POST', rumpf: dritte });
    assert.equal(gesperrt.status, 429);
    assert.match(gesperrt.d.message, /24 Stunden/);
    t.weiter(23);
    assert.equal((await t.rufe('/aktion/senden', { methode: 'POST', rumpf: dritte })).status, 429);
    t.weiter(1.01);
    // Abmeldung über einen Link der Aktion "zweite" zählt bei ihr
    await t.abmeldung()('zweite');
    t.sp.einw.get('e1').status = 'abgemeldet';
    assert.equal((await t.rufe('/aktion/senden', { methode: 'POST', rumpf: dritte })).status, 200);
    await t.warten();
    assert.deepEqual(t.post.slice(4).map(n => n.to), ['zwei@example.org'], 'abgemeldete Adresse bekommt die nächste Aktion nicht');
    const l = (await t.rufe('/aktionen')).d.aktionen;
    assert.deepEqual(l.map(a => a.id), ['dritte', 'zweite', GUT.id], 'neueste zuerst');
    assert.equal(l[1].abmeldungen, 1);
  } finally { t.s.close(); }
});

test('Anschlussstellen: server.js und Pages', () => {
  const server = fs.readFileSync(path.join(wurzel, 'server.js'), 'utf8');
  assert.match(server, /\/\/ OPT:WERKZEUG[^\n]*\n[^\n]*\nrequire\('\.\/werkzeug-server'\)\(app, \{ express, mongoose, Order, werbung: werbungDienst, FRONTEND \}\);/);
  assert.ok(server.indexOf("require('./werbung-server')") < server.indexOf("require('./werkzeug-server')"));
  const yml = fs.readFileSync(path.join(wurzel, '.github/workflows/deploy.yml'), 'utf8');
  assert.doesNotMatch(yml, /werkzeug-server\.js/);
  // CORS bleibt wie es war: keine Freigabe für fremde Browser-Ursprünge
  assert.doesNotMatch(server, /Access-Control-Allow-Origin|origin:\s*['"]\*['"]/);
});
