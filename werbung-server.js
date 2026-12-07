// ─── Angebote per E-Mail: Server-Teil (nur Server, wird nicht ausgeliefert) ────────────────
// Einwilligung mit Bestätigungs-Mail (Double-Opt-in). Regeln und Texte: werbung.js.
//
//   GET  /api/werbung/bestaetigen?t=  Link aus der Bestätigungs-Mail: Seite „Anmeldung bestätigen“
//                                     mit Knopf, ändert nichts (Mail-Scanner rufen Links auf)
//   POST /api/werbung/bestaetigen?t=  der Knopf: offen → bestaetigt. Unbekannt/abgelaufen: Meldung.
//   GET  /api/werbung/abmelden?t=     meldet sofort ab, ohne Rückfrage (Textbaustein c), Seite mit Meldung
//   POST /api/werbung/abmelden?t=     meldet ab; Ziel von One-Click (RFC 8058, List-Unsubscribe-Post):
//                                     antwortet 200, ohne Weiterleitung
//
// Sammlung "werbeeinwilligungen", ein Dokument je E-Mail-Adresse (klein, getrimmt) – der Nachweis
// nach Textbaustein h:
//   laden (Kennung), email, status: offen|bestaetigt|abgemeldet, vorname (nur für die Anrede),
//   herkunft: 'bestellung', bestellNr, haekchenAm (Zeitpunkt der Bestellung mit Häkchen),
//   angefragtAm, wortlautVersion, wortlaut, datenschutzFassung, gutschein: false,
//   mailGesendetAm, bestaetigungsMail: { am, version, id (Resend), gueltigBis },
//   bestaetigenHash, bestaetigenBis, bestaetigtAm (Klick auf den Knopf), abgemeldetAm,
//   abmelden: [{ h, aktion, am }]   Abmelde-Links (nur Hash), je Aktion einer
//   erhalten: [Aktions-IDs]         Sperre gegen doppelten Versand
//   versand: [{ aktion, am, ok, id }] Versandprotokoll je Aktions-Mail (werkzeug-server.js)
//   zuletztAngeschriebenAm          letzte Aktions-Mail (nach 2 Jahren ohne: nicht mehr anschreiben)
//   verlauf: [{ art: angefragt|bestaetigungsMail|bestaetigt|abgemeldet|verfallen, am, weg?, … }]
// Link-Schlüssel stehen nur als SHA-256 darin. Keine IP, kein User-Agent, keine Öffnungen.
// Abmeldung: Status abgemeldet, Vorname und offener Bestätigungs-Link werden gelöscht; Weg
// (link, one-click) im Verlauf. Adresse, Zeitpunkte, Verlauf und Versandprotokoll BLEIBEN drei
// Jahre als Nachweis von Einwilligung und Widerruf (Art. 7 Abs. 1 DSGVO); so lange sperrt die
// Adresse auch jeden Versand ohne neues Häkchen. Danach löscht der Zeitjob den Eintrag.
// Der Bestätigungs-Link gilt 7 Tage. Eine nie bestätigte Anmeldung wird 30 Tage nach der letzten
// Anfrage gelöscht (stündlicher Zeitjob, Textbausteine b, e, h); nach einer früheren Abmeldung
// steht der Eintrag stattdessen wieder auf abgemeldet (Frist ab jener Abmeldung).
//
// Mailversand: derselbe Weg wie die Bestellmails (getResend aus server.js, Adresse aus
// EMAIL_FROM, angezeigt mit dem Ladennamen; Antworten gehen an die E-Mail des Ladens). Ohne RESEND_API_KEY verlässt keine Mail den Server; ist dann
// MAIL_FAENGER_DATEI gesetzt (nur lokale Vorschau), landet jede Mail als JSON-Zeile in
// dieser Datei. Fehler beim Versand stören nie eine Bestellung und landen ohne
// vollständige Adresse im Protokoll.
//
// Links in den Mails zeigen auf diesen Server: API_URL, sonst aus FRONTEND_URL abgeleitet
// (https://atas-doener-pizza.com → https://api.atas-doener-pizza.com).
//
// Anschluss in server.js (Marker OPT:WERBUNG), nach Order:
//   const werbungDienst = require('./werbung-server')(app, { express, mongoose, getResend, FRONTEND });
//   orderSchema: werbung: String; in beiden Bestellwegen werbung: werbungDienst.versionAus(req.body);
//   werbungDienst.nachBestellung(order) (ohne await, wirft nie) nach der Barbestellung und
//   überall, wo eine Online-Zahlung als bezahlt eingebucht wird.
const fs = require('fs');
const W = require('./werbung');

const EINWILLIGUNGEN = 'werbeeinwilligungen';
// ATAS: ustid in stammdaten.json ist absichtlich leer. Die Nummer im Impressum der Seite
// (DE49256708416) ist formal keine USt-IdNr. (elf Ziffern) und steht dort auf Entscheidung des
// Betreibers von Hand. Sie geht darum nicht ins Impressum der Werbe-Mails; sollte sie je in
// stammdaten.json landen, hält diese Liste sie weiter heraus.
const PLATZHALTER = ['DE49256708416'];
/** Ladenangaben aus stammdaten.json (eine Quelle für Mails, Seiten und Werkzeug) */
function ladenAus(stamm) {
  const s = stamm || {};
  const echt = v => (typeof v === 'string' && v && !v.startsWith('FEHLT_') && !PLATZHALTER.includes(v.trim()) ? v : '');
  return { name: s.name_lang, kurz: s.name_slug, strasse: s.strasse, plz: s.plz, ort: s.ort,
           telefon: s.telefon_anzeige, inhaber: echt(s.inhaber), email: echt(s.email), ustid: echt(s.ustid), farbe: s.farbe, palette: s.palette || {}, domain: s.domain,
           logo: s.seo && s.seo.logo ? '/' + String(s.seo.logo).replace(/^\/+/, '') : '' };
}

/** Öffentliche Adresse dieses Servers: API_URL, sonst https://api.<Domain der Bestellseite> */
function linkBasis(env, frontend) {
  const eigen = String((env && env.API_URL) || '').trim();
  if (eigen) return eigen.replace(/\/+$/, '');
  const m = /^https:\/\/(?:www\.)?([a-z0-9.-]+\.[a-z]{2,})\/?$/i.exec(String(frontend || ''));
  return m ? `https://api.${m[1].toLowerCase()}` : '';
}

/** Gibt es einen Weg für Mails? (Resend, oder lokal der Mail-Fänger) */
function mailwegDa(env) { return Boolean(env.RESEND_API_KEY || env.MAIL_FAENGER_DATEI); }

/**
 * Versandfunktion wie bei den Bestellmails. Wirft nie.
 * @returns {(n: {from,to,subject,html,text,headers}) => Promise<{ok: boolean, fehler?: string, gefangen?: boolean}>}
 */
function postausgang({ getResend, env = process.env }) {
  return async function senden(n) {
    try {
      if (env.RESEND_API_KEY) {
        const resend = getResend();
        if (!resend) return { ok: false, fehler: 'Resend nicht verfügbar' };
        const antwort = await resend.emails.send(n);
        if (antwort && antwort.error) return { ok: false, fehler: antwort.error.message || antwort.error.name || 'Resend-Fehler' };
        return { ok: true, id: (antwort && antwort.data && antwort.data.id) || null };   // Nachrichten-ID für den Nachweis
      }
      if (env.MAIL_FAENGER_DATEI) {
        fs.appendFileSync(env.MAIL_FAENGER_DATEI, JSON.stringify({ am: new Date().toISOString(), ...n }) + '\n');
        return { ok: true, gefangen: true };
      }
      return { ok: false, fehler: 'kein RESEND_API_KEY' };
    } catch (e) {
      return { ok: false, fehler: e.message };
    }
  };
}

/**
 * Bestellung mit Häkchen: Einwilligung anlegen/erneuern und höchstens eine Bestätigungs-Mail.
 * @param {object} o
 *   speicher  { lesen(email), anfrageSpeichern(alt, satz, verlauf) → bool, mailFehlgeschlagen(email),
 *               mailVermerken(email, { am, version, id, gueltigBis }) }
 *   senden    Versandfunktion (postausgang)
 * @returns {Promise<'gesendet'|'nichts'|'fehler'|'konflikt'>}
 */
async function anmeldungAnfragen({ speicher, senden, laden, basis, absender, antwortAn, jetzt, email, vorname, version, bestellNr, haekchenAm }) {
  const adresse = W.emailNormal(email);
  const text = W.wortlaut(version, laden.name);
  if (!adresse || !text || !basis) return 'nichts';
  const alt = await speicher.lesen(adresse);
  const s = W.schritt(alt, jetzt);
  if (s.tun !== 'neu') return 'nichts';
  const token = W.tokenNeu();
  const satz = {
    laden: laden.kurz, email: adresse, status: 'offen', vorname: typeof vorname === 'string' ? vorname.trim().slice(0, 60) : '',
    herkunft: 'bestellung', bestellNr: bestellNr || null, haekchenAm: haekchenAm || jetzt,
    angefragtAm: jetzt, mailGesendetAm: jetzt, wortlautVersion: version, wortlaut: text,
    datenschutzFassung: W.FASSUNG.datenschutz, gutschein: false,
    bestaetigenHash: W.hash(token), bestaetigenBis: W.bestaetigenBis(jetzt),
  };
  const ok = await speicher.anfrageSpeichern(alt, satz,
    { art: 'angefragt', am: jetzt, version, bestellNr: bestellNr || null, grund: s.grund });
  if (!ok) return 'konflikt';   // gleichzeitige zweite Bestellung: die andere schickt die Mail
  const mail = W.bestaetigungsMail({ laden, angemeldetAm: haekchenAm || jetzt,
    link: `${basis}/api/werbung/bestaetigen?t=${encodeURIComponent(token)}` });
  const r = await senden({ from: absender, to: adresse, ...(antwortAn ? { reply_to: antwortAn } : {}), ...mail });
  if (!r.ok) {
    await speicher.mailFehlgeschlagen(adresse);   // nächste Bestellung darf es erneut versuchen
    console.error(`Werbung: Bestätigungs-Mail an ${W.kurzAdresse(adresse)} fehlgeschlagen: ${r.fehler}`);
    return 'fehler';
  }
  await speicher.mailVermerken(adresse, { am: jetzt, version: W.FASSUNG.bestaetigungsMail, id: r.id || null, gueltigBis: satz.bestaetigenBis });
  console.log(`📧 Werbung: Bestätigungs-Mail an ${W.kurzAdresse(adresse)}${r.gefangen ? ' (abgefangen, nicht gesendet)' : ''}`);
  return 'gesendet';
}

/** Speicher auf MongoDB (Sammlung werbeeinwilligungen) */
function mongoSpeicher(mongoose) {
  const col = () => mongoose.connection.collection(EINWILLIGUNGEN);
  const verlaufDazu = e => ({ verlauf: { $each: [e], $slice: -200 } });
  let beiAbmeldung = async () => {};

  return {
    col,
    setzeBeiAbmeldung(fn) { beiAbmeldung = fn; },
    async indizes() {
      await col().createIndex({ email: 1 }, { unique: true });
      await col().createIndex({ bestaetigenHash: 1 }, { sparse: true });
      await col().createIndex({ 'abmelden.h': 1 });
      await col().createIndex({ status: 1 });
    },
    lesen: email => col().findOne({ email }),
    async anfrageSpeichern(alt, satz, verlauf) {
      if (!alt) {
        try { await col().insertOne({ ...satz, abmelden: [], erhalten: [], verlauf: [verlauf] }); return true; }
        catch (e) { if (e && e.code === 11000) return false; throw e; }
      }
      const r = await col().updateOne(
        { _id: alt._id, status: alt.status, mailGesendetAm: alt.mailGesendetAm || null },
        { $set: satz, $push: verlaufDazu(verlauf) });
      return r.modifiedCount === 1;
    },
    mailFehlgeschlagen: email => col().updateOne({ email, status: 'offen' }, { $set: { mailGesendetAm: null } }),
    mailVermerken: (email, m) => col().updateOne({ email },
      { $set: { bestaetigungsMail: m }, $push: verlaufDazu({ art: 'bestaetigungsMail', am: m.am, version: m.version, id: m.id }) }),

    /** Nur nachsehen (GET): 'bestaetigen' | 'schon' | 'unbekannt' */
    async pruefen(h, jetzt) {
      return W.bestaetigenPruefen(await col().findOne({ bestaetigenHash: h }), jetzt);
    },

    /** → { ergebnis: 'bestaetigt'|'schon'|'unbekannt', abmeldeToken? } */
    async bestaetigen(h, jetzt) {
      const doc = await col().findOne({ bestaetigenHash: h });
      const e = W.bestaetigenPruefen(doc, jetzt);
      if (e !== 'bestaetigen') return { ergebnis: e };
      const abm = W.tokenNeu();
      const r = await col().updateOne({ _id: doc._id, status: 'offen', bestaetigenHash: h },
        { $set: { status: 'bestaetigt', bestaetigtAm: jetzt }, $unset: { bestaetigenBis: '' },
          $push: { abmelden: { h: W.hash(abm), aktion: null, am: jetzt }, ...verlaufDazu({ art: 'bestaetigt', am: jetzt, version: doc.wortlautVersion, weg: 'knopf' }) } });
      return r.modifiedCount === 1 ? { ergebnis: 'bestaetigt', abmeldeToken: abm } : { ergebnis: 'schon' };
    },

    /** → { ergebnis: 'abgemeldet'|'schon'|'unbekannt' }; weg: 'link' | 'one-click' */
    async abmelden(h, jetzt, weg = 'link') {
      const doc = await col().findOne({ 'abmelden.h': h });
      if (!doc) return { ergebnis: 'unbekannt' };
      if (doc.status === 'abgemeldet') return { ergebnis: 'schon' };
      const eintrag = (doc.abmelden || []).find(a => a && a.h === h) || {};
      const r = await col().updateOne({ _id: doc._id, status: doc.status },
        { $set: { status: 'abgemeldet', abgemeldetAm: jetzt },
          $unset: { vorname: '', bestaetigenHash: '', bestaetigenBis: '', mailGesendetAm: '' },
          $push: verlaufDazu({ art: 'abgemeldet', am: jetzt, aktion: eintrag.aktion || null, weg }) });
      if (r.modifiedCount === 1 && doc.status === 'bestaetigt' && eintrag.aktion) {
        try { await beiAbmeldung(eintrag.aktion); } catch (e) { console.error('Werbung: Abmeldung nicht gezählt:', e.message); }
      }
      return { ergebnis: r.modifiedCount === 1 ? 'abgemeldet' : 'schon' };
    },

    /** Nie bestätigte Anmeldungen 30 Tage nach der letzten Anfrage: ohne frühere Abmeldung löschen, sonst wieder abgemeldet */
    async aufraeumen(jetzt) {
      const abgelaufen = { status: 'offen', angefragtAm: { $lte: W.offenLoeschenVor(jetzt) } };
      const weg = await col().deleteMany({ ...abgelaufen, abgemeldetAm: { $exists: false } });
      const zurueck = await col().updateMany({ ...abgelaufen, abgemeldetAm: { $exists: true } },
        { $set: { status: 'abgemeldet' }, $unset: { vorname: '', bestaetigenHash: '', bestaetigenBis: '', mailGesendetAm: '' },
          $push: verlaufDazu({ art: 'verfallen', am: jetzt }) });
      // Nachweis nach der Abmeldung drei Jahre, dann weg (Textbausteine e, h)
      const alt = await col().deleteMany({ status: 'abgemeldet', abgemeldetAm: { $lte: W.nachweisLoeschenVor(jetzt) } });
      return { geloescht: (weg.deletedCount || 0) + (alt.deletedCount || 0), zurueck: zurueck.modifiedCount || 0 };
    },

    /** Zahlen für das Werkzeug (offen = noch nicht abgelaufen) */
    async zahlen(jetzt) {
      const [bestaetigt, offen, abgemeldet] = await Promise.all([
        col().countDocuments({ status: 'bestaetigt' }),
        col().countDocuments({ status: 'offen', bestaetigenBis: { $gt: jetzt } }),
        col().countDocuments({ status: 'abgemeldet' }),
      ]);
      return { bestaetigt, offen, abgemeldet };
    },
  };
}

// Sicherheitskopfzeilen der Seiten nach dem Klick: kein Skript, keine fremden Quellen, und
// no-referrer, damit der Schlüssel in der Adresse nicht an die Bestellseite weitergeht.
function seitenKopf(res) {
  res.set('Cache-Control', 'no-store');
  res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Robots-Tag', 'noindex');
  res.type('html');
}

module.exports = function werbungEinbauen(app, { express, mongoose, getResend, FRONTEND, env = process.env,
  stammdaten = require('./stammdaten.json'), cron = require('node-cron'), speicher: speicherVorgabe }) {
  const laden = ladenAus(stammdaten);
  const basis = linkBasis(env, FRONTEND);
  // Absender wie die Bestellmails (EMAIL_FROM), angezeigt mit dem Ladennamen; Antworten an den Laden
  const absender = () => {
    const adresse = env.EMAIL_FROM || `bestellungen@${laden.domain}`;
    return adresse.includes('<') ? adresse : `${laden.name} <${adresse}>`;
  };
  const antwortAn = laden.email || '';
  const senden = postausgang({ getResend, env });
  const speicher = speicherVorgabe || mongoSpeicher(mongoose);   // Vorgabe nur für Tests
  const verbunden = () => mongoose.connection.readyState === 1;

  if (!basis) console.warn('⚠️  Werbung: keine öffentliche Adresse (API_URL) – Bestätigungs-Mails bleiben aus');

  const indizes = () => speicher.indizes().catch(e => console.error('Werbung: Indizes:', e.message));
  if (verbunden()) indizes(); else mongoose.connection.once('open', indizes);

  // Abgelaufene offene Einträge stündlich aufräumen
  cron.schedule('23 * * * *', async () => {
    if (!verbunden()) return;
    try {
      const r = await speicher.aufraeumen(new Date());
      if (r.geloescht || r.zurueck) console.log(`Werbung: ${r.geloescht} abgelaufene Anmeldungen gelöscht, ${r.zurueck} wieder abgemeldet`);
    } catch (e) { console.error('Werbung: Aufräumen:', e.message); }
  });

  const seiteSenden = (res, status, o) => { seitenKopf(res); res.status(status).send(W.seite({ laden, zurueck: FRONTEND, logo: laden.logo, ...o })); };
  const tokenAus = req => {
    const t = (req.query && req.query.t) || (req.body && typeof req.body === 'object' && req.body.t);
    return W.tokenFormOk(t) ? t : null;
  };

  // Link aus der Mail: nur die Seite mit Knopf, es wird nichts geändert
  app.get('/api/werbung/bestaetigen', async (req, res) => {
    const t = tokenAus(req);
    if (!t) return seiteSenden(res, 404, { art: 'ungueltig' });
    try {
      const e = await speicher.pruefen(W.hash(t), new Date());
      if (e === 'bestaetigen') return seiteSenden(res, 200, { art: 'bestaetigen', formular: `/api/werbung/bestaetigen?t=${encodeURIComponent(t)}` });
      if (e === 'schon') return seiteSenden(res, 200, { art: 'schonBestaetigt' });
      return seiteSenden(res, 404, { art: 'ungueltig' });
    } catch (e) {
      console.error('Werbung: Bestätigen (Seite):', e.message);
      return seiteSenden(res, 500, { art: 'fehler' });
    }
  });

  // Der Knopf: erst hier wird bestätigt
  app.post('/api/werbung/bestaetigen', express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
    const t = tokenAus(req);
    if (!t) return seiteSenden(res, 404, { art: 'ungueltig' });
    try {
      const r = await speicher.bestaetigen(W.hash(t), new Date());
      if (r.ergebnis === 'bestaetigt') {
        console.log('✅ Werbung: Anmeldung bestätigt');
        return seiteSenden(res, 200, { art: 'bestaetigt',
          link: { text: W.TEXTE.seiten.bestaetigt.abmeldenLink, href: `/api/werbung/abmelden?t=${encodeURIComponent(r.abmeldeToken)}` } });
      }
      if (r.ergebnis === 'schon') return seiteSenden(res, 200, { art: 'schonBestaetigt' });
      return seiteSenden(res, 404, { art: 'ungueltig' });
    } catch (e) {
      console.error('Werbung: Bestätigen:', e.message);
      return seiteSenden(res, 500, { art: 'fehler' });
    }
  });

  // Abmelden: ein Klick genügt, ohne Rückfrage (Textbaustein c). GET über den Link in der Mail,
  // POST über den Knopf des Mailprogramms (One-Click, Rumpf "List-Unsubscribe=One-Click").
  async function abmelden(req, res, weg) {
    const t = tokenAus(req);
    if (!t) return seiteSenden(res, 404, { art: 'abmeldenUngueltig' });
    try {
      const r = await speicher.abmelden(W.hash(t), new Date(), weg);
      if (r.ergebnis === 'unbekannt') return seiteSenden(res, 404, { art: 'abmeldenUngueltig' });
      if (r.ergebnis === 'abgemeldet') console.log(`👋 Werbung: abgemeldet (${weg})`);
      return seiteSenden(res, 200, { art: 'abgemeldet' });
    } catch (e) {
      console.error('Werbung: Abmelden:', e.message);
      return seiteSenden(res, 500, { art: 'fehler' });
    }
  }
  app.get('/api/werbung/abmelden', (req, res) => abmelden(req, res, 'link'));
  app.post('/api/werbung/abmelden', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) =>
    abmelden(req, res, req.body && req.body['List-Unsubscribe'] === 'One-Click' ? 'one-click' : 'link'));

  return {
    laden, basis, senden, speicher, absender, antwortAn,
    mailwegDa: () => mailwegDa(env),
    versionAus: body => W.versionAus(body) || undefined,   // ohne Häkchen: Feld bleibt weg
    beiAbmeldung(fn) { speicher.setzeBeiAbmeldung(fn); },
    /** Nach Barbestellung bzw. bestätigter Online-Zahlung. Ohne await aufrufen: wirft nie. */
    async nachBestellung(order) {
      try {
        if (!order || !order.werbung) return;
        if (order.payment !== 'bar' && order.paymentStatus !== 'paid') return;   // online: erst bezahlt
        if (!verbunden()) return;
        await anmeldungAnfragen({ speicher, senden, laden, basis, absender: absender(), antwortAn, jetzt: new Date(),
          haekchenAm: order.createdAt ? new Date(order.createdAt) : null,
          email: order.customer && order.customer.email, vorname: order.customer && order.customer.first,
          version: order.werbung, bestellNr: order.orderNum });
      } catch (e) {
        console.error(`Werbung: Anmeldung zu #${order && order.orderNum} nicht verarbeitet: ${e.message}`);
      }
    },
  };
};

module.exports.EINWILLIGUNGEN = EINWILLIGUNGEN;
module.exports.ladenAus = ladenAus;
module.exports.linkBasis = linkBasis;
module.exports.mailwegDa = mailwegDa;
module.exports.postausgang = postausgang;
module.exports.anmeldungAnfragen = anmeldungAnfragen;
module.exports.mongoSpeicher = mongoSpeicher;
module.exports.seitenKopf = seitenKopf;
