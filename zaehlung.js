// ═══ BESUCHER ZÄHLEN OHNE COOKIES ═══
// Die Bestellseite meldet je Seitenaufruf höchstens dreimal ein Ereignis an den
// eigenen Server: "besuch" (Seite geladen), "warenkorb" (erster Artikel in den
// Warenkorb) und "formular" (Bestellformular geöffnet). Mit jedem Ereignis geht nur
// die Quelle als Gruppe (q) mit. Handy oder Computer leitet der SERVER aus den
// Kopfzeilen des Aufrufs ab (Sec-CH-UA-Mobile, sonst User-Agent; nur geprüft, nie
// gespeichert); die Seite liest dafür nichts aus (Rechtsprüfung, Abschnitt A). Der Server
// zählt Tagessummen (zaehlung-server.js) und zählt nicht, wenn der Browser
// „Global Privacy Control“ (Sec-GPC: 1) oder „Do Not Track“ (DNT: 1) sendet.
// Keine Cookies, kein Referrer, keine IP, keine Kennung. Gespeichert wird im Browser nur
// auf Wunsch des Gastes der Vermerk „nicht zählen“ (localStorage, Schlüssel vom Aufrufer,
// bei ATAS "atasNichtZaehlen"): Knopf [data-zaehlung-schalter] im
// Datenschutztext („Besuche von diesem Gerät nicht zählen“ / „wieder zählen“). Ist er
// gesetzt, sendet die Seite keine Zählaufrufe. Fehler werden still geschluckt.
//
// Quelle: ?von=flyer|bon|karte|profil|insta|app|mail aus der Adresse (mail: Knopf in den
// Aktions-Mails, werkzeug-server.js), sonst nur die Gruppe des Referrers (google, suche,
// sozial, direkt, sonst).
//
// Reine Funktionen (pruefen, quelleAus, geraetAusKopf, nichtZaehlenKopf, tagesSchluessel,
// tagesBeginn, istBot, quoten, auswerten) laufen im Browser (window.Zaehlung) und unter
// node --test (test/zaehlung.test.js); der Server nutzt dieselben.
//
// Anschlussstellen (Marker OPT:ZAEHLUNG):
//   index.html  <script src="zaehlung.js"> und Zaehlung.starten({ backend, schluessel }) im
//               Block OPT:ANSCHLUSS; Zaehlung.ereignis('warenkorb') in
//               speiseInWarenkorb und beim Übernehmen einer früheren Bestellung,
//               Zaehlung.ereignis('formular') in openCheckoutModal.
//   datenschutz.html, account.html  <script src="zaehlung.js"> und
//               Zaehlung.schalterStarten({ schluessel }) – nur der Knopf im Datenschutztext.
//   server.js   require('./zaehlung-server')(app, { … }) – POST /api/zaehlen und
//               GET /api/admin/besucher.
//   Pages       zaehlung.js steht auf der Erlaubt-Liste, zaehlung-server.js nicht.
(function (wurzel) {
  'use strict';

  const EREIGNISSE = ['besuch', 'warenkorb', 'formular'];
  const QUELLEN_VON = ['flyer', 'bon', 'karte', 'profil', 'insta', 'app', 'mail'];
  const QUELLEN_GRUPPE = ['google', 'suche', 'sozial', 'direkt', 'sonst'];
  const QUELLEN = QUELLEN_VON.concat(QUELLEN_GRUPPE);
  const GERAETE = ['handy', 'desktop'];
  const ZEITZONE = 'Europe/Berlin';

  // Andere Suchmaschinen (Google zählt eigens)
  const SUCHE = /(^|\.)(bing\.com|duckduckgo\.com|yahoo\.[a-z.]+|ecosia\.org|qwant\.com|startpage\.com|yandex\.[a-z.]+|baidu\.com|search\.brave\.com|ask\.com|suche\.web\.de|suche\.gmx\.[a-z]+|suche\.t-online\.de|metager\.(de|org)|perplexity\.ai)$/;
  const SOZIAL = /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|t\.co|twitter\.com|x\.com|tiktok\.com|youtube\.com|youtu\.be|linkedin\.com|lnkd\.in|pinterest\.[a-z.]+|reddit\.com|snapchat\.com|threads\.net|whatsapp\.com|wa\.me|telegram\.org|t\.me)$/;

  function hostOhneWww(h) { return String(h || '').toLowerCase().replace(/^www\./, ''); }

  /**
   * Prüft ein Ereignis vom Browser. Alles außerhalb der festen Listen → null. Ein "g" im
   * Rumpf (ältere Seiten) wird ignoriert: das Gerät bestimmt der Server (geraetAusKopf).
   * @returns {{ e: string, q: string } | null}
   */
  function pruefen(eingabe) {
    if (!eingabe || typeof eingabe !== 'object' || Array.isArray(eingabe)) return null;
    const { e, q } = eingabe;
    if (!EREIGNISSE.includes(e) || !QUELLEN.includes(q)) return null;
    return { e, q };
  }

  /**
   * Handy oder Computer aus den Kopfzeilen des Zählaufrufs (nur geprüft, nie gespeichert).
   * @param {string} mobil  Sec-CH-UA-Mobile ("?1" / "?0"), fehlt bei Safari und Firefox
   * @param {string} ua     User-Agent
   */
  function geraetAusKopf(mobil, ua) {
    if (mobil === '?1') return 'handy';
    if (mobil === '?0') return 'desktop';
    return /Mobi|Android|iPhone|iPad|iPod|Windows Phone/i.test(String(ua || '')) ? 'handy' : 'desktop';
  }

  /** Sendet der Browser „Global Privacy Control“ oder „Do Not Track“? Dann nicht zählen. */
  function nichtZaehlenKopf(gpc, dnt) {
    return String(gpc || '').trim() === '1' || String(dnt || '').trim() === '1';
  }

  /**
   * Quelle eines Seitenaufrufs. Der Referrer selbst verlässt den Browser nie.
   * @param {string} suche        location.search, z. B. "?von=flyer"
   * @param {string} referrer     document.referrer
   * @param {string} eigenerHost  location.hostname
   */
  function quelleAus(suche, referrer, eigenerHost) {
    let von = '';
    try { von = (new URLSearchParams(suche || '').get('von') || '').trim().toLowerCase(); } catch (e) { von = ''; }
    if (QUELLEN_VON.includes(von)) return von;
    const r = String(referrer || '').trim();
    if (!r) return 'direkt';
    let host = '';
    try { host = new URL(r).hostname; } catch (e) { return 'sonst'; }
    host = hostOhneWww(host);
    if (!host) return 'sonst';
    if (host === hostOhneWww(eigenerHost)) return 'direkt';
    // google.de, google.com, news.google.com; Android-App "com.google.android.googlequicksearchbox"
    if (/(^|\.)google\.[a-z.]+$/.test(host) || /^com\.google\./.test(host)) return 'google';
    if (SUCHE.test(host)) return 'suche';
    if (SOZIAL.test(host) || /^(l|lm|m)\.facebook\.com$/.test(host) || /^com\.(instagram|facebook)\./.test(host)) return 'sozial';
    return 'sonst';
  }

  const tagFormat = new Intl.DateTimeFormat('en-CA', { timeZone: ZEITZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

  /** Kalendertag in Berlin als "JJJJ-MM-TT" */
  function tagesSchluessel(datum) {
    const d = datum instanceof Date ? datum : new Date(datum);
    if (Number.isNaN(d.getTime())) throw new TypeError('Ungültiger Zeitpunkt');
    const t = {};
    for (const p of tagFormat.formatToParts(d)) t[p.type] = p.value;
    return `${t.year}-${t.month}-${t.day}`;
  }

  function gueltigerTag(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
    if (!m) return null;
    const [j, mo, t] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const p = new Date(Date.UTC(j, mo - 1, t));
    if (p.getUTCFullYear() !== j || p.getUTCMonth() !== mo - 1 || p.getUTCDate() !== t) return null;
    return { j, mo, t };
  }

  // Abstand Berlin–UTC zu einem Zeitpunkt in Millisekunden
  const voll = new Intl.DateTimeFormat('en-US', { timeZone: ZEITZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  function versatz(ms) {
    const t = {};
    for (const p of voll.formatToParts(new Date(ms))) t[p.type] = p.value;
    const alsUtc = Date.UTC(Number(t.year), Number(t.month) - 1, Number(t.day), Number(t.hour) % 24, Number(t.minute), Number(t.second));
    return alsUtc - Math.floor(ms / 1000) * 1000;
  }

  /** Beginn (00:00 Uhr Berlin) eines Tages "JJJJ-MM-TT" als Date, oder null */
  function tagesBeginn(text) {
    const g = gueltigerTag(text);
    if (!g) return null;
    const wand = Date.UTC(g.j, g.mo - 1, g.t);
    let ms = wand - versatz(wand);
    ms = wand - versatz(ms);
    return new Date(ms);
  }

  /** Tag "JJJJ-MM-TT" plus n Kalendertage */
  function tagPlus(text, n) {
    const g = gueltigerTag(text);
    if (!g) return null;
    const d = new Date(Date.UTC(g.j, g.mo - 1, g.t + n));
    return d.toISOString().slice(0, 10);
  }

  // Offensichtliche Bots, Vorschau-Abrufer und Werkzeuge. Nur geprüft, nie gespeichert.
  const BOT = /bot\b|bot\/|crawl|spider|slurp|headless|lighthouse|pagespeed|gtmetrix|facebookexternalhit|embedly|preview|validator|monitor|uptime|pingdom|curl\/|wget|python|httpclient|okhttp|java\/|go-http|node-fetch|undici|axios|phantomjs|puppeteer|playwright|selenium|scrapy|feedfetcher|mediapartners/i;
  function istBot(ua) {
    const u = typeof ua === 'string' ? ua.trim() : '';
    return !u || BOT.test(u);
  }

  function prozent(teil, ganz) {
    return ganz > 0 ? Math.round((teil / ganz) * 1000) / 10 : null;
  }

  /** Quoten in Prozent (eine Nachkommastelle), null wenn der Nenner 0 ist */
  function quoten({ besuch = 0, warenkorb = 0, formular = 0, bestellungen = 0 } = {}) {
    return {
      besuchZuWarenkorb: prozent(warenkorb, besuch),
      warenkorbZuFormular: prozent(formular, warenkorb),
      formularZuBestellung: prozent(bestellungen, formular),
      besuchZuBestellung: prozent(bestellungen, besuch),
    };
  }

  function leer() { const o = {}; EREIGNISSE.forEach(e => { o[e] = 0; }); return o; }
  function zahl(x) { return Number.isFinite(Number(x)) && Number(x) > 0 ? Math.floor(Number(x)) : 0; }

  /**
   * Auswertung aus den Tagesdokumenten ({ _id: "JJJJ-MM-TT", e: {…}, q: {quelle: {…}}, g: {geraet: {…}} }).
   * @param {Array} tage   Dokumente im Zeitraum (fehlende Tage zählen 0)
   * @param {string} von   "JJJJ-MM-TT"
   * @param {string} bis   "JJJJ-MM-TT" (einschließlich)
   * @param {number} bestellungen  echte Web-Bestellungen im Zeitraum
   */
  function auswerten(tage, von, bis, bestellungen) {
    const jeTag = new Map((Array.isArray(tage) ? tage : []).map(d => [d && d._id, d || {}]));
    const summe = leer(), quellen = {}, geraete = {}, liste = [];
    QUELLEN.forEach(q => { quellen[q] = leer(); });
    GERAETE.forEach(g => { geraete[g] = leer(); });
    for (let tag = von; tag && tag <= bis; tag = tagPlus(tag, 1)) {
      const d = jeTag.get(tag) || {};
      const zeile = Object.assign({ tag }, leer());
      EREIGNISSE.forEach(e => {
        const n = zahl(d.e && d.e[e]);
        zeile[e] = n; summe[e] += n;
        QUELLEN.forEach(q => { quellen[q][e] += zahl(d.q && d.q[q] && d.q[q][e]); });
        GERAETE.forEach(g => { geraete[g][e] += zahl(d.g && d.g[g] && d.g[g][e]); });
      });
      liste.push(zeile);
    }
    const b = zahl(bestellungen);
    return { von, bis, summe, bestellungen: b, quoten: quoten(Object.assign({ bestellungen: b }, summe)),
             quellen, geraete, tage: liste };
  }

  // ─── Browser ───────────────────────────────────────────────
  let melden = function () {};   // bis starten() läuft: nichts tun
  let merker = '';                // localStorage-Schlüssel für „nicht zählen“

  const TEXT_SCHALTER = { aus: 'Besuche von diesem Gerät nicht zählen', an: 'Besuche von diesem Gerät wieder zählen' };

  function speicher() { try { return window.localStorage; } catch (x) { return null; } }

  /** Hat der Gast auf diesem Gerät „nicht zählen“ gewählt? */
  function abgeschaltet() {
    try { const s = speicher(); return Boolean(merker && s && s.getItem(merker) === '1'); } catch (x) { return false; }
  }

  function schalterZeigen() {
    if (typeof document === 'undefined') return;
    const aus = abgeschaltet();
    document.querySelectorAll('[data-zaehlung-schalter]').forEach(function (k) {
      const text = aus ? TEXT_SCHALTER.an : TEXT_SCHALTER.aus;
      if (k.textContent !== text) k.textContent = text;
      if (k.getAttribute('aria-pressed') !== String(aus)) k.setAttribute('aria-pressed', String(aus));
    });
  }

  /**
   * Knopf „Besuche von diesem Gerät nicht zählen“ im Datenschutztext (auch in Fenstern, deren
   * Inhalt erst beim Öffnen eingesetzt wird). Speichert nur auf Klick den Vermerk.
   * @param {{ schluessel: string }} o
   */
  function schalterStarten(o) {
    try {
      if (typeof document === 'undefined' || !o || !o.schluessel || schalterStarten.laeuft) return;
      schalterStarten.laeuft = true;
      merker = o.schluessel;
      document.addEventListener('click', function (ev) {
        const k = ev.target && ev.target.closest && ev.target.closest('[data-zaehlung-schalter]');
        if (!k) return;
        ev.preventDefault();
        const s = speicher();
        if (!s) return;
        try { if (abgeschaltet()) s.removeItem(merker); else s.setItem(merker, '1'); } catch (x) { return; }
        schalterZeigen();
      });
      const los = function () {
        schalterZeigen();
        if (window.MutationObserver) new MutationObserver(schalterZeigen).observe(document.body, { childList: true, subtree: true });
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', los); else los();
    } catch (x) { /* der Knopf darf nie stören */ }
  }

  /**
   * Startet die Zählung für diesen Seitenaufruf und meldet sofort "besuch".
   * @param {{ backend: string, schluessel: string }} o
   */
  function starten(o) {
    try {
      const backend = o && o.backend;
      if (o && o.schluessel) schalterStarten({ schluessel: o.schluessel });
      if (!backend || typeof window === 'undefined') return;
      const gesendet = {};
      const q = quelleAus(location.search, document.referrer, location.hostname);
      const ziel = String(backend).replace(/\/+$/, '') + '/api/zaehlen';
      melden = function (e) {
        if (!EREIGNISSE.includes(e) || gesendet[e] || abgeschaltet()) return;
        gesendet[e] = true;
        // text/plain: einfache Anfrage ohne Vorab-Anfrage (CORS), keine Cookies im Spiel
        const daten = JSON.stringify({ e, q });
        try {
          if (navigator.sendBeacon && navigator.sendBeacon(ziel, daten)) return;
        } catch (x) { /* weiter mit fetch */ }
        try {
          fetch(ziel, { method: 'POST', body: daten, keepalive: true, credentials: 'omit',
                        headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
        } catch (x) { /* still */ }
      };
      melden('besuch');
    } catch (x) { /* Zählen darf nie stören */ }
  }

  function ereignis(e) { try { melden(e); } catch (x) { /* still */ } }

  const api = { EREIGNISSE, QUELLEN, QUELLEN_VON, GERAETE, TEXT_SCHALTER, pruefen, quelleAus, geraetAusKopf, nichtZaehlenKopf,
                tagesSchluessel, tagesBeginn, tagPlus, istBot, quoten, auswerten, starten, ereignis, schalterStarten, abgeschaltet };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.Zaehlung = api;
})(typeof window !== 'undefined' ? window : this);
