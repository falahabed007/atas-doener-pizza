// ─── Besucherzählung: Server-Teil (nur Server, wird nicht ausgeliefert) ──────
// POST /api/zaehlen         nimmt { e, q } der Bestellseite an (zaehlung.js) und
//                           zählt Tagessummen. Antwortet immer 204, auch bei
//                           ungültigen Angaben, Bots, voller Bremse oder Sec-GPC/DNT.
//                           Handy/Computer aus Sec-CH-UA-Mobile bzw. User-Agent, App-
//                           Browser (Instagram, Facebook, TikTok) aus dem User-Agent (nur
//                           geprüft, Z.quelleMitKopf); sendet der Browser Sec-GPC: 1 oder DNT: 1, wird
//                           nicht gezählt.
// GET  /api/admin/besucher  ?von=JJJJ-MM-TT&bis=JJJJ-MM-TT hinter der Admin-Anmeldung:
//                           Summen je Ereignis, Quelle, Gerät und Tag, dazu die echten
//                           Web-Bestellungen im Zeitraum und die Quoten.
//
// Gespeichert wird je Tag (Europe/Berlin) genau ein Dokument in der Sammlung
// "besucherzaehler": { _id: "JJJJ-MM-TT", e: { besuch: n, … }, q: { google: { besuch: n, … } },
// g: { handy: { … } } }. Keine IP, kein User-Agent, keine Kennung, kein Protokoll
// (der User-Agent wird nur auf Bots und die Geräteart geprüft und sofort vergessen).
// Bremse: höchstens BREMSE_PRO_MINUTE Ereignisse je Minute insgesamt, der Rest
// wird still verworfen – ohne IP, damit nichts über einzelne Gäste entsteht.
//
// Anschluss in server.js (Marker OPT:ZAEHLUNG), nach app.use(express.json()) und auth/Order:
//   require('./zaehlung-server')(app, { express, mongoose, auth, Order });
//
// Herkunft an der Bestellung (seit 08.12.2026, Zweig herkunft-fein): Die Bestellseite schickt
// Zaehlung.quelle() als Feld "herkunft". herkunftFuerBestellung(req) nimmt nur Werte aus der
// festen Liste (Z.QUELLEN), wendet die Kopf-Regel an (quelleMitKopf) und gibt bei Sec-GPC/DNT,
// ungültigen oder fehlenden Werten undefined zurück – wirft nie, die Bestellung scheitert nie
// daran. Im Order-Schema steht das Feld als HERKUNFT_FELD (select: false) und herkunftVerbergen
// nimmt es aus jedem toJSON: so geht es an keine Ausgabe nach außen (Kasse, Kundenkonto, Admin,
// Antworten). Gelesen wird es nur ausdrücklich mit "+herkunft" (werkzeug-server.js).
// Nach außen offen für GET /api/intern/uebersicht (werkzeug-server.js, OPT:WERKZEUG): zeitraum,
// tageLesen und ECHTE_WEB_BESTELLUNG – dieselbe Auswertung, nicht doppelt gebaut.
const Z = require('./zaehlung');

const SAMMLUNG = 'besucherzaehler';
const BREMSE_PRO_MINUTE = 600;
const HOECHSTENS_TAGE = 400;
// echte Web-Bestellungen: ohne Kasse, ohne storniert, ohne unbezahlte Online-Zahlung
const ECHTE_WEB_BESTELLUNG = { source: { $ne: 'pos' }, status: { $nin: ['cancelled', 'awaiting_payment'] } };

/** Feld "herkunft" im Order-Schema: nur bei ausdrücklicher Abfrage ("+herkunft") gelesen */
const HERKUNFT_FELD = { type: String, select: false };

/** Nimmt "herkunft" aus jeder JSON-Ausgabe einer Bestellung (res.json, Kasse, Kundenkonto) */
function herkunftVerbergen(schema) {
  const vorher = schema.get('toJSON') || {};
  const alt = vorher.transform;
  schema.set('toJSON', { ...vorher, transform(doc, ret, opt) {
    const r = typeof alt === 'function' ? alt(doc, ret, opt) : ret;
    if (r && typeof r === 'object') delete r.herkunft;
    return r;
  } });
  return schema;
}

/**
 * Herkunft einer Web-Bestellung aus dem Rumpf (Feld "herkunft") und den Kopfzeilen.
 * @returns {string|undefined} Gruppe aus Z.QUELLEN oder undefined (nichts speichern)
 */
function herkunftFuerBestellung(req) {
  try {
    if (Z.nichtZaehlenKopf(req.get('sec-gpc'), req.get('dnt'))) return undefined;   // Wunsch des Gastes
    const q = req.body && typeof req.body === 'object' ? req.body.herkunft : undefined;
    if (typeof q !== 'string' || !Z.QUELLEN.includes(q)) return undefined;
    return Z.quelleMitKopf(q, req.get('user-agent'));
  } catch { return undefined; }
}

/** Tagesdokumente der Zählung im Zeitraum { von, bis } */
function tageLesen(mongoose, z) {
  return mongoose.connection.collection(SAMMLUNG).find({ _id: { $gte: z.von, $lte: z.bis } }).toArray();
}

function bremse(grenze = BREMSE_PRO_MINUTE, jetzt = () => Date.now()) {
  let fenster = 0, anzahl = 0;
  return function erlaubt() {
    const minute = Math.floor(jetzt() / 60000);
    if (minute !== fenster) { fenster = minute; anzahl = 0; }
    anzahl++;
    return anzahl <= grenze;
  };
}

// Rumpf: text/plain (sendBeacon) oder schon von express.json gelesen
function eingabeLesen(body) {
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) return body;
  if (typeof body !== 'string' || body.length > 300) return null;
  try { return JSON.parse(body); } catch { return null; }
}

/** Zeitraum aus der Anfrage; Vorgabe: die letzten 30 Tage bis heute */
function zeitraum(query, heute) {
  const bis = query.bis === undefined ? heute : String(query.bis);
  const von = query.von === undefined ? Z.tagPlus(bis, -29) : String(query.von);
  const start = Z.tagesBeginn(von), ende = Z.tagesBeginn(Z.tagPlus(bis, 1) || '');
  if (!start || !ende) return { fehler: 'Datum bitte als JJJJ-MM-TT angeben.' };
  if (von > bis) return { fehler: '"von" liegt nach "bis".' };
  if (Z.tagPlus(von, HOECHSTENS_TAGE) < bis) return { fehler: `Höchstens ${HOECHSTENS_TAGE} Tage auf einmal.` };
  return { von, bis, start, ende };
}

module.exports = function zaehlungEinbauen(app, { express, mongoose, auth, Order }) {
  const erlaubt = bremse();
  const sammlung = () => mongoose.connection.collection(SAMMLUNG);

  app.post('/api/zaehlen', express.text({ type: '*/*', limit: '1kb' }), (req, res) => {
    res.status(204).end();
    try {
      if (Z.istBot(req.get('user-agent'))) return;
      if (Z.nichtZaehlenKopf(req.get('sec-gpc'), req.get('dnt'))) return;   // Wunsch des Gastes: nicht zählen
      const eingabe = Z.pruefen(eingabeLesen(req.body));
      if (!eingabe || !erlaubt()) return;
      // App-Browser ohne Referrer (Instagram, Facebook, TikTok): Quelle aus dem User-Agent, nur geprüft
      const ev = { e: eingabe.e, q: Z.quelleMitKopf(eingabe.q, req.get('user-agent')),
                   g: Z.geraetAusKopf(req.get('sec-ch-ua-mobile'), req.get('user-agent')) };
      if (mongoose.connection.readyState !== 1) return;   // ohne Datenbank: nicht zählen, nicht puffern
      const tag = Z.tagesSchluessel(new Date());
      sammlung().updateOne({ _id: tag },
        { $inc: { [`e.${ev.e}`]: 1, [`q.${ev.q}.${ev.e}`]: 1, [`g.${ev.g}.${ev.e}`]: 1 } },
        { upsert: true }).catch(() => {});
    } catch { /* zählen darf nie stören */ }
  });

  app.get('/api/admin/besucher', auth, async (req, res) => {
    const z = zeitraum(req.query || {}, Z.tagesSchluessel(new Date()));
    if (z.fehler) return res.status(400).json({ message: z.fehler });
    try {
      const [tage, bestellungen] = await Promise.all([
        tageLesen(mongoose, z),
        Order.countDocuments({ ...ECHTE_WEB_BESTELLUNG, createdAt: { $gte: z.start, $lt: z.ende } }),
      ]);
      res.set('Cache-Control', 'no-store');
      res.json(Z.auswerten(tage, z.von, z.bis, bestellungen));
    } catch (e) {
      console.error('Besucherzahlen:', e.message);
      res.status(500).json({ message: 'Besucherzahlen nicht lesbar' });
    }
  });
};

module.exports.bremse = bremse;
module.exports.eingabeLesen = eingabeLesen;
module.exports.zeitraum = zeitraum;
module.exports.tageLesen = tageLesen;
module.exports.ECHTE_WEB_BESTELLUNG = ECHTE_WEB_BESTELLUNG;
module.exports.HERKUNFT_FELD = HERKUNFT_FELD;
module.exports.herkunftVerbergen = herkunftVerbergen;
module.exports.herkunftFuerBestellung = herkunftFuerBestellung;
