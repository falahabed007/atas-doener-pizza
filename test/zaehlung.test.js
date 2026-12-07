// Besucherzählung ohne Cookies (zaehlung.js, zaehlung-server.js) und ihre Anschlussstellen.
// Läuft ohne Datenbank und Netz: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const Z = require('../zaehlung');
const S = require('../zaehlung-server');

const wurzel = path.join(__dirname, '..');
const index  = fs.readFileSync(path.join(wurzel, 'index.html'), 'utf8');
const server = fs.readFileSync(path.join(wurzel, 'server.js'), 'utf8');

test('pruefen: nur feste Listen, alles andere ist null; ein altes g im Rumpf wird ignoriert', () => {
  assert.deepEqual(Z.pruefen({ e: 'besuch', q: 'google' }), { e: 'besuch', q: 'google' });
  assert.deepEqual(Z.pruefen({ e: 'besuch', q: 'google', g: 'handy' }), { e: 'besuch', q: 'google' });
  assert.deepEqual(Z.pruefen({ e: 'formular', q: 'flyer', g: 'tablet', x: 'mehr' }), { e: 'formular', q: 'flyer' });
  for (const falsch of [null, undefined, 'besuch', [], {}, { e: 'kauf', q: 'google' },
    { e: 'besuch', q: 'https://example.com' }, { e: 'besuch' }, { e: ['besuch'], q: 'google' }]) {
    assert.equal(Z.pruefen(falsch), null, JSON.stringify(falsch));
  }
});

test('Quelle: ?von= zuerst, sonst nur die Gruppe des Referrers', () => {
  const q = (s, r) => Z.quelleAus(s, r, 'atas-doener-pizza.com');
  assert.equal(q('?von=flyer', 'https://www.google.de/'), 'flyer');
  assert.equal(q('?von=APP', ''), 'app');
  assert.equal(q('?von=bon&x=1', ''), 'bon');
  assert.equal(q('?von=zeitung', ''), 'direkt');             // unbekannt: wie ohne ?von=
  assert.equal(q('', ''), 'direkt');
  assert.equal(q('', 'https://atas-doener-pizza.com/account.html'), 'direkt');
  assert.equal(q('', 'https://www.atas-doener-pizza.com/'), 'direkt');
  assert.equal(q('', 'https://www.google.de/'), 'google');
  assert.equal(q('', 'https://www.google.com/search?q=pizza'), 'google');
  assert.equal(q('', 'android-app://com.google.android.googlequicksearchbox/'), 'google');
  assert.equal(q('', 'https://www.bing.com/'), 'suche');
  assert.equal(q('', 'https://duckduckgo.com/'), 'suche');
  assert.equal(q('', 'https://www.ecosia.org/'), 'suche');
  assert.equal(q('', 'https://l.instagram.com/'), 'sozial');
  assert.equal(q('', 'https://lm.facebook.com/'), 'sozial');
  assert.equal(q('', 'https://t.co/abc'), 'sozial');
  assert.equal(q('', 'https://www.lieferando.de/'), 'sonst');
  assert.equal(q('', 'kein url'), 'sonst');
  assert.equal(q('', 'https://notgoogle.example/'), 'sonst');
  assert.ok(Z.QUELLEN.includes(q('', 'https://maps.google.com/')));
});

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

test('Gerät vom Server: Sec-CH-UA-Mobile, sonst User-Agent', () => {
  assert.equal(Z.geraetAusKopf('?1', UA.mac), 'handy');
  assert.equal(Z.geraetAusKopf('?0', UA.android), 'desktop');
  assert.equal(Z.geraetAusKopf(undefined, UA.iphone), 'handy');
  assert.equal(Z.geraetAusKopf(undefined, UA.android), 'handy');
  assert.equal(Z.geraetAusKopf(undefined, UA.mac), 'desktop');
  assert.equal(Z.geraetAusKopf(undefined, UA.firefox), 'desktop');
  assert.equal(Z.geraetAusKopf(undefined, undefined), 'desktop');
});

test('Global Privacy Control oder Do Not Track: nicht zählen', () => {
  assert.equal(Z.nichtZaehlenKopf('1', undefined), true);
  assert.equal(Z.nichtZaehlenKopf(undefined, '1'), true);
  assert.equal(Z.nichtZaehlenKopf(' 1 ', '0'), true);
  assert.equal(Z.nichtZaehlenKopf('0', '0'), false);
  assert.equal(Z.nichtZaehlenKopf(undefined, undefined), false);
});

test('Server: POST /api/zaehlen zählt Gerät aus dem Kopf, nie bei GPC/DNT, Bots oder Unsinn', async () => {
  const express = require('express');
  const zaehler = [];
  const mongoose = { connection: { readyState: 1, collection: () => ({ updateOne: (f, u) => { zaehler.push(u.$inc); return Promise.resolve(); } }) } };
  const app = express();
  app.use(express.json());
  S(app, { express, mongoose, auth: (q, r, n) => n(), Order: null });
  const srv = await new Promise(r => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const url = `http://127.0.0.1:${srv.address().port}/api/zaehlen`;
  const senden = (kopf, rumpf = { e: 'besuch', q: 'flyer', g: 'desktop' }) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain', ...kopf }, body: JSON.stringify(rumpf) });
  try {
    assert.equal((await senden({ 'User-Agent': UA.iphone })).status, 204);
    await senden({ 'User-Agent': UA.mac, 'Sec-CH-UA-Mobile': '?0' }, { e: 'warenkorb', q: 'direkt' });
    await senden({ 'User-Agent': UA.iphone, 'Sec-GPC': '1' });
    await senden({ 'User-Agent': UA.iphone, 'DNT': '1' });
    await senden({ 'User-Agent': 'curl/8.0' });
    await senden({ 'User-Agent': UA.iphone }, { e: 'kauf', q: 'flyer' });
    await new Promise(r => setTimeout(r, 30));
    assert.deepEqual(zaehler, [
      { 'e.besuch': 1, 'q.flyer.besuch': 1, 'g.handy.besuch': 1 },        // g aus dem Rumpf ignoriert, iPhone = handy
      { 'e.warenkorb': 1, 'q.direkt.warenkorb': 1, 'g.desktop.warenkorb': 1 },
    ]);
  } finally { srv.close(); }
});

test('Tagesschlüssel und Tagesbeginn nach Europe/Berlin (Winter, Sommer, Umstellung)', () => {
  assert.equal(Z.tagesSchluessel(new Date('2026-12-06T22:59:59Z')), '2026-12-06');
  assert.equal(Z.tagesSchluessel(new Date('2026-12-06T23:00:00Z')), '2026-12-07');   // Mitternacht MEZ
  assert.equal(Z.tagesSchluessel(new Date('2026-07-01T21:59:00Z')), '2026-07-01');
  assert.equal(Z.tagesSchluessel(new Date('2026-07-01T22:00:00Z')), '2026-07-02');   // Mitternacht MESZ
  assert.equal(Z.tagesBeginn('2026-12-07').toISOString(), '2026-12-06T23:00:00.000Z');
  assert.equal(Z.tagesBeginn('2026-07-02').toISOString(), '2026-07-01T22:00:00.000Z');
  assert.equal(Z.tagesBeginn('2026-03-29').toISOString(), '2026-03-28T23:00:00.000Z');  // Tag der Umstellung
  assert.equal(Z.tagesBeginn('2026-03-30').toISOString(), '2026-03-29T22:00:00.000Z');
  assert.equal(Z.tagesBeginn('2026-02-30'), null);
  assert.equal(Z.tagesBeginn('6.12.2026'), null);
  assert.equal(Z.tagPlus('2026-12-31', 1), '2027-01-01');
  assert.equal(Z.tagPlus('2026-03-01', -1), '2026-02-28');
});

test('Bots am User-Agent', () => {
  for (const ua of ['', undefined, 'Googlebot/2.1 (+http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0 Safari/537.36',
    'curl/8.4.0', 'python-requests/2.31', 'facebookexternalhit/1.1', 'Chrome-Lighthouse']) {
    assert.equal(Z.istBot(ua), true, String(ua));
  }
  for (const ua of ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36']) {
    assert.equal(Z.istBot(ua), false, ua);
  }
});

test('Quoten: Besuch → Warenkorb → Formular → Bestellung, ohne Teilen durch null', () => {
  assert.deepEqual(Z.quoten({ besuch: 200, warenkorb: 50, formular: 20, bestellungen: 10 }),
    { besuchZuWarenkorb: 25, warenkorbZuFormular: 40, formularZuBestellung: 50, besuchZuBestellung: 5 });
  assert.deepEqual(Z.quoten({ besuch: 3, warenkorb: 1, formular: 0, bestellungen: 0 }),
    { besuchZuWarenkorb: 33.3, warenkorbZuFormular: 0, formularZuBestellung: null, besuchZuBestellung: 0 });
  assert.deepEqual(Z.quoten({}), { besuchZuWarenkorb: null, warenkorbZuFormular: null, formularZuBestellung: null, besuchZuBestellung: null });
});

test('Auswertung: Summen je Ereignis, Quelle, Gerät und Tag, fehlende Tage zählen 0', () => {
  const tage = [
    { _id: '2026-12-05', e: { besuch: 10, warenkorb: 4, formular: 2 },
      q: { google: { besuch: 6, warenkorb: 3 }, flyer: { besuch: 4, warenkorb: 1, formular: 2 } },
      g: { handy: { besuch: 8, warenkorb: 4, formular: 2 }, desktop: { besuch: 2 } } },
    { _id: '2026-12-07', e: { besuch: 5 }, q: { direkt: { besuch: 5 } }, g: { desktop: { besuch: 5 } } },
    { _id: '2026-12-09', e: { besuch: 99 } },                 // außerhalb des Zeitraums
  ];
  const a = Z.auswerten(tage, '2026-12-05', '2026-12-07', 1);
  assert.deepEqual(a.summe, { besuch: 15, warenkorb: 4, formular: 2 });
  assert.equal(a.bestellungen, 1);
  assert.deepEqual(a.tage.map(t => [t.tag, t.besuch]), [['2026-12-05', 10], ['2026-12-06', 0], ['2026-12-07', 5]]);
  assert.deepEqual(a.quellen.google, { besuch: 6, warenkorb: 3, formular: 0 });
  assert.deepEqual(a.quellen.flyer, { besuch: 4, warenkorb: 1, formular: 2 });
  assert.deepEqual(a.geraete.desktop, { besuch: 7, warenkorb: 0, formular: 0 });
  assert.equal(a.quoten.formularZuBestellung, 50);
});

test('Server: Bremse, Eingabe aus text/plain, Zeitraum', () => {
  let t = 0;
  const b = S.bremse(3, () => t);
  assert.deepEqual([b(), b(), b(), b()], [true, true, true, false]);
  t = 60000;
  assert.equal(b(), true);
  assert.deepEqual(S.eingabeLesen('{"e":"besuch","q":"direkt","g":"handy"}'), { e: 'besuch', q: 'direkt', g: 'handy' });
  assert.equal(S.eingabeLesen('kein json'), null);
  assert.equal(S.eingabeLesen('x'.repeat(400)), null);
  const z = S.zeitraum({}, '2026-12-06');
  assert.equal(z.von, '2026-11-07');
  assert.equal(z.bis, '2026-12-06');
  assert.equal(z.ende.toISOString(), '2026-12-06T23:00:00.000Z');
  assert.ok(S.zeitraum({ von: '2026-12-08', bis: '2026-12-01' }, '2026-12-06').fehler);
  assert.ok(S.zeitraum({ von: 'gestern' }, '2026-12-06').fehler);
  assert.ok(S.zeitraum({ von: '2024-01-01', bis: '2026-12-06' }, '2026-12-06').fehler);
});

test('Anschlussstellen: Seite meldet drei Ereignisse, liest nichts über das Gerät aus', () => {
  assert.match(index, /<script src="zaehlung\.js"><\/script>/);
  assert.match(index, /Zaehlung\.starten\(\{ backend: window\.FLUEVATE_BACKEND, schluessel: 'atasNichtZaehlen' \}\)/);
  assert.equal((index.match(/Zaehlung\.ereignis\('warenkorb'\)/g) || []).length, 2);
  assert.equal((index.match(/Zaehlung\.ereignis\('formular'\)/g) || []).length, 1);
  assert.match(server, /require\('\.\/zaehlung-server'\)\(app, \{ express, mongoose, auth, Order \}\)/);
  const quelle = fs.readFileSync(path.join(wurzel, 'zaehlung.js'), 'utf8');
  assert.doesNotMatch(quelle, /sessionStorage|document\.cookie|innerWidth|matchMedia|screen\.|userAgent|doNotTrack|globalPrivacyControl/);
  // Im Browser gespeichert wird nur der Vermerk „nicht zählen“, und nur im Klick auf den Knopf
  assert.equal((quelle.match(/\.setItem\(/g) || []).length, 1);
  assert.match(quelle, /addEventListener\('click'[\s\S]*s\.setItem\(merker, '1'\)/);
  // gesendet werden genau e und q – der Referrer selbst geht nie mit, das Gerät bestimmt der Server
  assert.match(quelle, /JSON\.stringify\(\{ e, q \}\)/);
  const srv = fs.readFileSync(path.join(wurzel, 'zaehlung-server.js'), 'utf8');
  assert.doesNotMatch(srv, /req\.ip|x-forwarded-for|console\.log/i);
});

test('Knopf „Besuche von diesem Gerät nicht zählen“ an allen drei Stellen des Datenschutztexts', () => {
  const lies = f => fs.readFileSync(path.join(wurzel, f), 'utf8');
  for (const [datei, html] of [['index.html', index], ['datenschutz.html', lies('datenschutz.html')], ['account.html', lies('account.html')]]) {
    assert.match(html, /<button type=["']button["'] data-zaehlung-schalter=["']{2}[^>]*>Besuche von diesem Gerät nicht zählen<\\?\/button>/, datei);
    assert.match(html, /<script src="zaehlung\.js"><\/script>/, datei);
    if (datei !== 'index.html') assert.match(html, /Zaehlung\.schalterStarten\(\{ schluessel: 'atasNichtZaehlen' \}\)/, datei);
    assert.match(html, /„Global Privacy Control“ oder „Do Not Track“/, datei);
    // im Abschnitt „Speicherung im Browser“, als eigene Ergänzung gekennzeichnet
    for (const k of ['atasNichtZaehlen', 'atasGemerkt', 'atasGemerktOffen', 'atasWartendeBestellung'])
      assert.ok(html.includes(k), `${datei}: ${k}`);
    assert.match(html, /eigene Ergänzung, nicht eRecht24-Generator \(Bestellseiten-Optimierung\)/, datei);
  }
  assert.deepEqual(Z.TEXT_SCHALTER, { aus: 'Besuche von diesem Gerät nicht zählen', an: 'Besuche von diesem Gerät wieder zählen' });
});

test('Datenschutztext in index.html bleibt ein gültiger JS-Text', () => {
  const m = /LEGAL\.datenschutz = \{\n\s*title: "[^"]*",\n\s*text:\s*("(?:[^"\\]|\\.)*")\n\};/.exec(index);
  assert.ok(m, 'LEGAL.datenschutz nicht gefunden');
  const text = JSON.parse(m[1].replace(/\\u003C/g, '\\u003C'));
  assert.match(text, /<h4[^>]*>Besucherzählung ohne Cookies<\/h4>/);
});
