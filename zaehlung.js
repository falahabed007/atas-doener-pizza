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
// Quelle (quelleAus), in dieser Reihenfolge:
//   1. ?von=flyer|bon|karte|profil|insta|app|mail aus der Adresse (mail: Knopf in den
//      Aktions-Mails, werkzeug-server.js)
//   2. ?utm_source= nur für bekannte Werte (UTM_QUELLEN, z. B. chatgpt.com → chatgpt),
//      unbekannte Werte zählen nicht
//   3. nur die Gruppe des Referrers: google, maps, suche, chatgpt, claude, perplexity, gemini,
//      copilot, ki (andere KI-Assistenten), instagram, facebook, tiktok, whatsapp, sozial
//      (andere Netzwerke), direkt, sonst
// Eingebaute App-Browser (Instagram, Facebook, TikTok) schicken oft keinen Referrer. Das
// erkennt nur der SERVER am User-Agent des Aufrufs (quelleMitKopf: aus direkt, sonst oder
// sozial wird instagram, facebook oder tiktok; nur geprüft, nie gespeichert).
//
// Herkunft an der Bestellung (OPT:ZAEHLUNG): Zaehlung.quelle() gibt die Quelle dieses
// Seitenaufrufs zurück (nur im Arbeitsspeicher, nichts im Browser gespeichert), bei „nicht
// zählen“ null. Die Bestellseite schickt sie als Feld "herkunft" mit; der Server prüft sie
// (herkunftFuerBestellung in zaehlung-server.js) und speichert sie nicht bei Sec-GPC/DNT.
//
// Reine Funktionen (pruefen, quelleAus, quelleMitKopf, geraetAusKopf, nichtZaehlenKopf,
// tagesSchluessel, tagesBeginn, istBot, quoten, auswerten) laufen im Browser (window.Zaehlung)
// und unter node --test (test/zaehlung.test.js); der Server nutzt dieselben.
//
// Anschlussstellen (Marker OPT:ZAEHLUNG):
//   index.html  <script src="zaehlung.js"> und Zaehlung.starten({ backend, schluessel }) im
//               Block OPT:ANSCHLUSS; Zaehlung.ereignis('warenkorb') in
//               speiseInWarenkorb und beim Übernehmen einer früheren Bestellung,
//               Zaehlung.ereignis('formular') in openCheckoutModal, herkunftFeld()
//               (Zaehlung.quelle()) in beiden Bestellaufrufen (bar: /api/orders, online über
//               redirectToOnlinePayment: /api/create-stripe-checkout, /api/create-paypal-order).
//   datenschutz.html, account.html  <script src="zaehlung.js"> und
//               Zaehlung.schalterStarten({ schluessel }) – nur der Knopf im Datenschutztext.
//   server.js   require('./zaehlung-server')(app, { … }) – POST /api/zaehlen und
//               GET /api/admin/besucher; Feld herkunft im Order-Schema (nie nach außen,
//               ZS.herkunftVerbergen) und ZS.herkunftFuerBestellung(req) in allen drei
//               Bestellwegen (bar, Stripe, PayPal).
//   Pages       zaehlung.js steht auf der Erlaubt-Liste, zaehlung-server.js nicht.
(function (wurzel) {
  'use strict';

  const EREIGNISSE = ['besuch', 'warenkorb', 'formular'];
  const QUELLEN_VON = ['flyer', 'bon', 'karte', 'profil', 'insta', 'app', 'mail'];
  const QUELLEN_GRUPPE = ['google', 'suche', 'sozial', 'direkt', 'sonst',
    // seit 08.12.2026 (Zweig herkunft-fein): genauere Gruppen statt der Sammeltöpfe
    'maps', 'chatgpt', 'claude', 'perplexity', 'gemini', 'copilot', 'ki', 'instagram', 'facebook', 'tiktok', 'whatsapp'];
  const QUELLEN = QUELLEN_VON.concat(QUELLEN_GRUPPE);
  const GERAETE = ['handy', 'desktop'];
  const ZEITZONE = 'Europe/Berlin';

  // ?utm_source=… → Gruppe (nur diese Werte, klein geschrieben verglichen)
  const UTM_QUELLEN = new Map([
    ['chatgpt.com', 'chatgpt'], ['chatgpt', 'chatgpt'], ['openai', 'chatgpt'],
    ['perplexity', 'perplexity'], ['perplexity.ai', 'perplexity'], ['claude', 'claude'], ['claude.ai', 'claude'],
    ['copilot', 'copilot'], ['gemini', 'gemini'],
    ['instagram', 'instagram'], ['ig', 'instagram'], ['facebook', 'facebook'], ['fb', 'facebook'],
    ['tiktok', 'tiktok'], ['whatsapp', 'whatsapp'],
  ]);

  // Andere Suchmaschinen (Google zählt eigens, Perplexity als KI-Assistent)
  const SUCHE = /(^|\.)(bing\.com|duckduckgo\.com|yahoo\.[a-z.]+|ecosia\.org|qwant\.com|startpage\.com|yandex\.[a-z.]+|baidu\.com|search\.brave\.com|ask\.com|suche\.web\.de|suche\.gmx\.[a-z]+|suche\.t-online\.de|metager\.(de|org))$/;
  // Referrer-Host → Gruppe, von oben nach unten; Android-Apps melden sich als "android-app://<paket>"
  const HOST_REGELN = [
    [/^gemini\.google\.com$/, 'gemini'],                                       // vor der Google-Regel
    [/^maps\.google\.[a-z.]+$|^com\.google\.android\.apps\.maps$|^maps\.app\.goo\.gl$/, 'maps'],
    [/(^|\.)google\.[a-z.]+$|^com\.google\./, 'google'],   // google.de, news.google.com, App "com.google.android.googlequicksearchbox"
    [/^(chatgpt\.com|chat\.openai\.com)$/, 'chatgpt'],
    [/(^|\.)claude\.ai$/, 'claude'],
    [/(^|\.)perplexity\.ai$/, 'perplexity'],
    [/^copilot\.microsoft\.com$/, 'copilot'],
    [/(^|\.)(you\.com|phind\.com|deepseek\.com|grok\.com|meta\.ai|poe\.com|chat\.mistral\.ai)$/, 'ki'],
    [SUCHE, 'suche'],
    [/(^|\.)instagram\.com$|^com\.instagram\./, 'instagram'],
    [/(^|\.)(facebook\.com|fb\.com|fb\.me|m\.me|messenger\.com)$|^com\.facebook\./, 'facebook'],
    [/(^|\.)tiktok\.com$|^com\.zhiliaoapp\.|^com\.ss\.android\.ugc\./, 'tiktok'],
    [/(^|\.)(whatsapp\.com|wa\.me)$|^com\.whatsapp/, 'whatsapp'],
    [/(^|\.)(t\.co|twitter\.com|x\.com|youtube\.com|youtu\.be|linkedin\.com|lnkd\.in|pinterest\.[a-z.]+|reddit\.com|snapchat\.com|threads\.net|telegram\.org|t\.me)$/, 'sozial'],
  ];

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
    let von = '', utm = '';
    try {
      const p = new URLSearchParams(suche || '');
      von = (p.get('von') || '').trim().toLowerCase();
      utm = (p.get('utm_source') || '').trim().toLowerCase();
    } catch (e) { von = ''; utm = ''; }
    if (QUELLEN_VON.includes(von)) return von;
    if (UTM_QUELLEN.has(utm)) return UTM_QUELLEN.get(utm);
    const r = String(referrer || '').trim();
    if (!r) return 'direkt';
    let host = '';
    try { host = new URL(r).hostname; } catch (e) { return 'sonst'; }
    host = hostOhneWww(host);
    if (!host) return 'sonst';
    if (host === hostOhneWww(eigenerHost)) return 'direkt';
    for (const [muster, gruppe] of HOST_REGELN) if (muster.test(host)) return gruppe;
    return 'sonst';
  }

  /**
   * Genauere Quelle aus dem User-Agent des Aufrufs (nur am SERVER, nur geprüft, nie gespeichert):
   * Eingebaute App-Browser schicken oft keinen Referrer. Aus direkt, sonst oder sozial wird dann
   * instagram, facebook oder tiktok. Markierte Links (?von=) und genauere Gruppen bleiben, wie sie sind.
   * @param {string} q   geprüfte Quelle (QUELLEN)
   * @param {string} ua  User-Agent
   */
  function quelleMitKopf(q, ua) {
    if (q !== 'direkt' && q !== 'sonst' && q !== 'sozial') return q;
    const u = typeof ua === 'string' ? ua : '';
    if (/instagram/i.test(u)) return 'instagram';
    if (/FBAN|FBAV|FB_IAB/.test(u)) return 'facebook';
    if (/musical_ly|bytedancewebview|tiktok/i.test(u)) return 'tiktok';
    return q;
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
  let seitenQuelle = null;        // Quelle dieses Seitenaufrufs, nur im Arbeitsspeicher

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
      if (typeof window === 'undefined') return;
      const q = quelleAus(location.search, document.referrer, location.hostname);
      seitenQuelle = q;
      if (!backend) return;
      const gesendet = {};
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

  /**
   * Quelle dieses Seitenaufrufs für die Bestellung (Feld "herkunft"), einmal in starten()
   * bestimmt. null, solange starten() nicht lief oder wenn der Gast „nicht zählen“ gewählt hat.
   */
  function quelle() {
    try { return abgeschaltet() ? null : seitenQuelle; } catch (x) { return null; }
  }

  const api = { EREIGNISSE, QUELLEN, QUELLEN_VON, QUELLEN_GRUPPE, GERAETE, TEXT_SCHALTER, pruefen, quelleAus, quelleMitKopf,
                geraetAusKopf, nichtZaehlenKopf, tagesSchluessel, tagesBeginn, tagPlus, istBot, quoten, auswerten, starten, ereignis,
                quelle, schalterStarten, abgeschaltet };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.Zaehlung = api;
})(typeof window !== 'undefined' ? window : this);
