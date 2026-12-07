// ─── Werkzeug-Schnittstelle (nur Server, wird nicht ausgeliefert) ─────────────────────────
// Interne Adressen für das Auswertungs-Werkzeug „FlueVate Zahlen“. Verbindlich ist die
// Beschreibung „Schnittstelle Laden-Server ↔ Werkzeug“ (Stand 06.12.2026). Der Laden ist Herr
// seiner Daten: E-Mail-Adressen der Gäste verlassen diesen Server nie, das Werkzeug sieht nur
// Zahlen und gibt Aufträge; verschickt wird über das Resend-Konto des Ladens.
//
//   GET  /api/intern/uebersicht?von=&bis=  Besucher (zaehlung.js), Bestellungen je Tag, Umsatz,
//                                          Quoten 0…1, Zahlen der Werbe-Einwilligungen; seit
//                                          08.12.2026 zusätzlich bestellungen.quellen =
//                                          { <gruppe>: { anzahl, umsatz } } aus dem Feld herkunft
//                                          der Bestellungen (ohne Feld: "unbekannt"), nur Gruppen
//                                          mit mindestens einer Bestellung
//   GET  /api/intern/aktionen              Aktions-Mails, neueste zuerst, höchstens 100
//   POST /api/intern/aktion/test           genau eine Mail an OWNER_EMAIL (nie eine andere)
//   POST /api/intern/aktion/senden         Aktion an alle bestätigten Einwilligungen, im Hintergrund
//
// Anmeldung: Authorization: Bearer <WERKZEUG_SCHLUESSEL>. Fehlt die Variable oder hat sie weniger
// als 32 Zeichen, antwortet ALLES unter /api/intern/ mit 404 (abgeschaltet). Falscher oder
// fehlender Schlüssel: 401. Vergleich zeitkonstant. Alle Antworten JSON, Cache-Control: no-store.
// CORS: unverändert (server.js). Aufrufe von Server zu Server haben keinen Origin und gehen
// durch; fremde Browser-Ursprünge bekommen keine Freigabe.
//
// Versand: höchstens 2 Mails je Sekunde (PAUSE_MS), Absender wie die Bestellmails, je Mail ein
// eigener Abmelde-Link (nur als Hash gespeichert, mit Aktions-ID, damit Abmeldungen je Aktion
// zählen), Kopfzeilen List-Unsubscribe (Link auf diesen Server) und List-Unsubscribe-Post.
// Nicht doppelt senden: Vor jeder Mail wird die Aktions-ID atomar am Empfänger vermerkt
// (Feld erhalten in werbeeinwilligungen); wer sie schon hat oder inzwischen abgemeldet ist,
// wird übersprungen. Nach der Mail steht im Versandprotokoll des Empfängers (Feld versand)
// Aktions-ID, Zeitpunkt, Ergebnis und Resend-Nachrichten-ID (Textbaustein h; Resend selbst
// hält seine Protokolle nur 30 Tage). Wer seit zwei Jahren keine Aktions-Mail bekommen und
// seitdem nicht bestätigt hat, wird nicht mehr angeschrieben (fragt beim nächsten Häkchen neu). Eine ID gibt es je Laden nur einmal (409). Bricht der Server mitten im
// Versand ab, steht die Aktion nach dem Neustart auf "abgebrochen" und wird NICHT von selbst
// fortgesetzt. Sperre: höchstens eine Aktion je 24 Stunden (Sammlung werbesperre, 429).
//
// Sammlungen: werbeaktionen ({ _id: id, betreff, ueberschrift, text, knopf, code, gesendetAm,
// empfaenger, gesendet, fehler, abmeldungen, status }), werbesperre ({ _id: 'aktion', bis, id }).
//
// Anschluss in server.js (Marker OPT:WERKZEUG), nach OPT:WERBUNG:
//   require('./werkzeug-server')(app, { express, mongoose, Order, werbung: werbungDienst, FRONTEND });
// Umgebungsvariablen: WERKZEUG_SCHLUESSEL (mind. 32 Zeichen), OWNER_EMAIL (Prüfadresse).
const crypto = require('crypto');
const W = require('./werbung');
const Z = require('./zaehlung');
const ZS = require('./zaehlung-server');

const AKTIONEN = 'werbeaktionen';
const SPERRE = 'werbesperre';
const MIN_SCHLUESSEL = 32;
const SPERRE_MS = 24 * 60 * 60 * 1000;
const PAUSE_MS = 500;   // 2 Mails je Sekunde; alle Läden teilen ein Resend-Konto mit 10 je Sekunde
const GRENZEN = { betreff: 120, ueberschrift: 120, text: 2000, knopf: 40, code: 30 };
const ID_MUSTER = /^[a-z0-9-]{3,40}$/;

const MELDUNG = {
  aus: 'Nicht gefunden',
  schluessel: 'Nicht autorisiert',
  json: 'Der Rumpf ist kein gültiges JSON.',
  keinMailweg: 'Am Server ist kein Mailversand eingerichtet (RESEND_API_KEY fehlt).',
  keinePruefadresse: 'Am Server ist keine Prüfadresse eingerichtet (OWNER_EMAIL fehlt).',
  gibtEs: 'Eine Aktion mit dieser id gibt es schon. Sie wird nicht noch einmal gesendet.',
  sperre: 'Höchstens eine Aktion je 24 Stunden. Die nächste ist ab {ab} möglich.',
  fehler: 'Interner Fehler',
  testFehler: 'Die Test-Mail konnte nicht gesendet werden.',
};

/**
 * Schlüssel prüfen. @returns {null|404|401} null = in Ordnung
 * Ohne oder mit zu kurzer Variable: 404 (Schnittstelle abgeschaltet).
 */
function schluesselPruefen(erwartet, kopf) {
  if (typeof erwartet !== 'string' || erwartet.length < MIN_SCHLUESSEL) return 404;
  const m = /^Bearer (\S+)$/.exec(typeof kopf === 'string' ? kopf.trim() : '');
  if (!m) return 401;
  // Über die Hashes vergleichen: gleich lang, die Laufzeit verrät auch die Länge nicht
  const a = crypto.createHash('sha256').update(m[1]).digest();
  const b = crypto.createHash('sha256').update(erwartet).digest();
  return crypto.timingSafeEqual(a, b) ? null : 401;
}

function textFeld(body, feld, pflicht) {
  const v = body[feld];
  if (v === undefined || v === null || v === '') return pflicht ? { fehler: `"${feld}" fehlt.` } : { wert: '' };
  if (typeof v !== 'string') return { fehler: `"${feld}" muss Text sein.` };
  const t = v.replace(/\r\n?/g, '\n').trim();
  if (pflicht && !t) return { fehler: `"${feld}" fehlt.` };
  if (t.length > GRENZEN[feld]) return { fehler: `"${feld}" ist zu lang (höchstens ${GRENZEN[feld]} Zeichen).` };
  // Steuerzeichen nie; Zeilenumbrüche nur im Text (Absätze), nicht in Betreff, Knopf usw.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t) || (feld !== 'text' && /\n/.test(t))) {
    return { fehler: `"${feld}" enthält unzulässige Zeichen.` };
  }
  return { wert: t };
}

/**
 * Eingabe einer Aktion prüfen (Rumpf von aktion/test und aktion/senden).
 * @returns {{ fehler: string } | { aktion: { id, betreff, ueberschrift, text, knopf, code } }}
 */
function aktionPruefen(body, { test = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { fehler: 'Rumpf fehlt.' };
  const id = body.id === undefined && test ? '' : body.id;
  if (!(test && id === '') && (typeof id !== 'string' || !ID_MUSTER.test(id))) {
    return { fehler: '"id" muss aus 3 bis 40 Zeichen a-z, 0-9 und - bestehen.' };
  }
  const aktion = { id };
  for (const [feld, pflicht] of [['betreff', true], ['ueberschrift', true], ['text', true], ['knopf', true], ['code', false]]) {
    const r = textFeld(body, feld, pflicht);
    if (r.fehler) return { fehler: r.fehler };
    aktion[feld] = r.wert;
  }
  // Betreff muss als Angebot erkennbar sein, nie wie eine Antwort oder Bestellung (§ 6 Abs. 2 DDG, Textbaustein d)
  if (/^\s*(re|aw|wg|fw|fwd)\s*:/i.test(aktion.betreff) || /\b(ihre|deine) (bestellung|rechnung)\b/i.test(aktion.betreff)) {
    return { fehler: '"betreff" muss als Angebot erkennbar sein (nicht "Re:", "AW:", "Ihre Bestellung" o. ä.).' };
  }
  if (!test && body.bestaetigung !== `SENDEN ${id}`) return { fehler: `"bestaetigung" muss wörtlich "SENDEN ${id}" sein.` };
  return { aktion };
}

const anteil = (teil, ganz) => (ganz > 0 ? Math.round((teil / ganz) * 10000) / 10000 : 0);

/**
 * Antwort von GET /api/intern/uebersicht aus der Auswertung von zaehlung.js.
 * @param {object} o
 *   laden        { name, kurz }   seite  Adresse der Bestellseite
 *   auswertung   Z.auswerten(tage, von, bis, anzahl)
 *   bestellungen [{ createdAt, total, herkunft? }] echte Web-Bestellungen im Zeitraum
 *   werbung      { bestaetigt, offen, abgemeldet }
 */
function uebersichtBauen({ laden, seite, auswertung, bestellungen, werbung }) {
  const jeTag = new Map();
  const jeQuelle = new Map();   // OPT:ZAEHLUNG – Bestellungen und Umsatz (Cent) je Herkunft
  let umsatzCent = 0;
  for (const b of bestellungen || []) {
    const tag = Z.tagesSchluessel(b.createdAt);
    jeTag.set(tag, (jeTag.get(tag) || 0) + 1);
    const cent = Math.round((Number(b.total) || 0) * 100);
    umsatzCent += cent;
    const q = typeof b.herkunft === 'string' && Z.QUELLEN.includes(b.herkunft) ? b.herkunft : 'unbekannt';
    const w = jeQuelle.get(q) || { anzahl: 0, cent: 0 };
    w.anzahl++; w.cent += cent;
    jeQuelle.set(q, w);
  }
  const quellen = {};
  for (const [q, w] of jeQuelle) quellen[q] = { anzahl: w.anzahl, umsatz: w.cent / 100 };
  const a = auswertung;
  const anzahl = (bestellungen || []).length;
  return {
    laden: { name: laden.name, kurz: laden.kurz, seite },
    zeitraum: { von: a.von, bis: a.bis },
    besucher: {
      summe: a.summe, quellen: a.quellen, geraete: a.geraete,
      tage: a.tage.map(t => ({ tag: t.tag, besuch: t.besuch, warenkorb: t.warenkorb, formular: t.formular, bestellungen: jeTag.get(t.tag) || 0 })),
    },
    bestellungen: { anzahl, umsatz: umsatzCent / 100, quellen },
    quoten: { warenkorb: anteil(a.summe.warenkorb, a.summe.besuch), formular: anteil(a.summe.formular, a.summe.besuch),
              bestellung: anteil(anzahl, a.summe.besuch) },
    werbung: { bestaetigt: werbung.bestaetigt || 0, offen: werbung.offen || 0, abgemeldet: werbung.abgemeldet || 0 },
  };
}

/** Eintrag für GET /api/intern/aktionen */
function aktionFuerListe(d) {
  return { id: d._id, betreff: d.betreff, gesendetAm: d.gesendetAm ? new Date(d.gesendetAm).toISOString() : null,
           empfaenger: d.empfaenger || 0, gesendet: d.gesendet || 0, fehler: d.fehler || 0,
           abmeldungen: d.abmeldungen || 0, status: d.status };
}

/** Bestellseite mit ?von=mail (Quelle für die Besucherzählung) */
function bestellLink(frontend) {
  const u = new URL(frontend);
  u.searchParams.set('von', 'mail');
  return u.toString();
}

/**
 * Eine Mail einer Aktion für einen Empfänger (Gerüst aus werbung.js, Kopfzeilen für die Abmeldung).
 */
function aktionsNachricht({ werbung, aktion, frontend, an, vorname, bestaetigtAm, abmeldeToken, test }) {
  const abmeldeLink = `${werbung.basis}/api/werbung/abmelden?t=${encodeURIComponent(abmeldeToken)}`;
  const datenschutzLink = new URL('datenschutz.html', frontend.replace(/\/?$/, '/')).toString();
  const mail = W.aktionsMail({ laden: werbung.laden, aktion, bestellLink: bestellLink(frontend), abmeldeLink, datenschutzLink,
    bestaetigtAm, vorname, test });
  return { from: werbung.absender(), to: an, ...(werbung.antwortAn ? { reply_to: werbung.antwortAn } : {}), ...mail,
           headers: { 'List-Unsubscribe': `<${abmeldeLink}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
}

/**
 * Versand einer Aktion an die Empfänger (im Hintergrund). Jeder Empfänger wird VOR der Mail
 * atomar beansprucht: so bekommt niemand eine Aktion zweimal, auch nicht nach einem Neustart.
 * @param {object} o  speicher { beanspruchen(einwId, aktionId, abmeldeHash, jetzt) → { email, vorname, bestaetigtAm } | null,
 *                               versandVermerken(einwId, { aktion, am, ok, id }),
 *                               zaehlen(aktionId, 'gesendet'|'fehler'), fertig(aktionId) }
 */
async function versandLauf({ speicher, senden, bauen, aktionId, empfaenger, pause = PAUSE_MS, warten, uhr = () => new Date() }) {
  const warte = warten || (ms => new Promise(r => setTimeout(r, ms)));
  let gesendet = 0, fehler = 0;
  for (const einwId of empfaenger) {
    const token = W.tokenNeu();
    const doc = await speicher.beanspruchen(einwId, aktionId, W.hash(token), uhr());
    if (!doc) continue;   // hat die Aktion schon oder ist inzwischen abgemeldet
    let r;
    try { r = await senden(bauen(doc, token)); } catch (e) { r = { ok: false, fehler: e.message }; }
    if (r && r.ok) gesendet++;
    else { fehler++; console.error(`Aktion ${aktionId}: Mail an ${W.kurzAdresse(doc.email)} fehlgeschlagen: ${r && r.fehler}`); }
    try { await speicher.versandVermerken(einwId, { aktion: aktionId, am: uhr(), ok: Boolean(r && r.ok), id: (r && r.id) || null }); }
    catch (e) { console.error(`Aktion ${aktionId}: Versandprotokoll nicht geschrieben: ${e.message}`); }
    await speicher.zaehlen(aktionId, r && r.ok ? 'gesendet' : 'fehler');
    if (pause > 0) await warte(pause);
  }
  await speicher.fertig(aktionId);
  return { gesendet, fehler };
}

/** Speicher auf MongoDB */
function mongoSpeicher({ mongoose, Order, werbung }) {
  const aktionen = () => mongoose.connection.collection(AKTIONEN);
  const sperre = () => mongoose.connection.collection(SPERRE);
  const einw = () => werbung.speicher.col();
  // zwei Jahre ohne Aktions-Mail und ohne Bestätigung: nicht mehr anschreiben (Textbaustein h)
  const nochAktiv = jetzt => {
    const grenze = W.ruheGrenze(jetzt);
    return { $or: [{ zuletztAngeschriebenAm: { $gte: grenze } }, { bestaetigtAm: { $gte: grenze } }] };
  };
  return {
    besucherTage: z => ZS.tageLesen(mongoose, z),
    bestellungenIm: z => Order.find({ ...ZS.ECHTE_WEB_BESTELLUNG, createdAt: { $gte: z.start, $lt: z.ende } }).select('createdAt total +herkunft').lean(),
    werbeZahlen: jetzt => werbung.speicher.zahlen(jetzt),
    liste: () => aktionen().find({}).sort({ gesendetAm: -1 }).limit(100).toArray(),
    gibtEs: async id => Boolean(await aktionen().findOne({ _id: id }, { projection: { _id: 1 } })),
    async sperreNehmen(id, jetzt) {
      try {
        await sperre().updateOne({ _id: 'aktion', bis: { $lte: jetzt } }, { $set: { bis: new Date(jetzt.getTime() + SPERRE_MS), id } }, { upsert: true });
        return { ok: true };
      } catch (e) {
        if (!e || e.code !== 11000) throw e;
        const d = await sperre().findOne({ _id: 'aktion' });
        return { ok: false, ab: d && d.bis };
      }
    },
    sperreFreigeben: id => sperre().updateOne({ _id: 'aktion', id }, { $set: { bis: new Date(0) } }),
    async anlegen(doc) {
      try { await aktionen().insertOne(doc); return true; }
      catch (e) { if (e && e.code === 11000) return false; throw e; }
    },
    async empfaengerIds(jetzt) {
      return (await einw().find({ status: 'bestaetigt', ...nochAktiv(jetzt) }, { projection: { _id: 1 } }).toArray()).map(d => d._id);
    },
    beanspruchen: (einwId, aktionId, h, jetzt) => einw().findOneAndUpdate(
      { _id: einwId, status: 'bestaetigt', erhalten: { $ne: aktionId }, ...nochAktiv(jetzt) },
      { $addToSet: { erhalten: aktionId }, $set: { zuletztAngeschriebenAm: jetzt }, $push: { abmelden: { h, aktion: aktionId, am: jetzt } } },
      { returnDocument: 'after', projection: { email: 1, vorname: 1, bestaetigtAm: 1 } }),
    versandVermerken: (einwId, v) => einw().updateOne({ _id: einwId }, { $push: { versand: v } }),
    zaehlen: (aktionId, feld) => aktionen().updateOne({ _id: aktionId }, { $inc: { [feld]: 1 } }),
    fertig: aktionId => aktionen().updateOne({ _id: aktionId, status: 'laeuft' }, { $set: { status: 'fertig', fertigAm: new Date() } }),
    abmeldungZaehlen: aktionId => aktionen().updateOne({ _id: aktionId }, { $inc: { abmeldungen: 1 } }),
    nachNeustartAbbrechen: () => aktionen().updateMany({ status: 'laeuft' }, { $set: { status: 'abgebrochen', abgebrochenAm: new Date() } }),
    indizes: () => aktionen().createIndex({ gesendetAm: -1 }),
  };
}

module.exports = function werkzeugEinbauen(app, { express, mongoose, Order, werbung, FRONTEND, env = process.env,
  speicher: speicherVorgabe, uhr = () => new Date(), pause = PAUSE_MS }) {
  const speicher = speicherVorgabe || mongoSpeicher({ mongoose, Order, werbung });
  werbung.beiAbmeldung(aktionId => speicher.abmeldungZaehlen(aktionId));

  // Nach einem Neustart: ein unfertiger Versand bleibt abgebrochen (keine Fortsetzung von selbst)
  if (!speicherVorgabe) {
    const start = () => {
      speicher.indizes().catch(e => console.error('Werkzeug: Indizes:', e.message));
      speicher.nachNeustartAbbrechen()
        .then(r => { if (r && r.modifiedCount) console.error(`⚠️  Werkzeug: ${r.modifiedCount} Aktion(en) nach Neustart abgebrochen, nicht fortgesetzt`); })
        .catch(e => console.error('Werkzeug: Abbruch-Prüfung:', e.message));
    };
    if (mongoose.connection.readyState === 1) start(); else mongoose.connection.once('open', start);
  }

  const router = express.Router();
  const antwort = (res, status, daten) => res.status(status).json(daten);

  // Schlüssel zuerst: Ohne Variable verrät nichts, dass es die Schnittstelle gibt
  function zugang(req, res) {
    res.set('Cache-Control', 'no-store');
    const f = schluesselPruefen(env.WERKZEUG_SCHLUESSEL, req.get('authorization'));
    if (f === 404) { antwort(res, 404, { message: MELDUNG.aus }); return false; }
    if (f === 401) { antwort(res, 401, { message: MELDUNG.schluessel }); return false; }
    return true;
  }
  router.use((req, res, next) => { if (zugang(req, res)) next(); });

  router.get('/uebersicht', async (req, res) => {
    const z = ZS.zeitraum(req.query || {}, Z.tagesSchluessel(uhr()));
    if (z.fehler) return antwort(res, 400, { message: z.fehler });
    try {
      const [tage, bestellungen, zahlen] = await Promise.all([speicher.besucherTage(z), speicher.bestellungenIm(z), speicher.werbeZahlen(uhr())]);
      const auswertung = Z.auswerten(tage, z.von, z.bis, bestellungen.length);
      antwort(res, 200, uebersichtBauen({ laden: werbung.laden, seite: FRONTEND, auswertung, bestellungen, werbung: zahlen }));
    } catch (e) {
      console.error('Werkzeug: Übersicht:', e.message);
      antwort(res, 500, { message: MELDUNG.fehler });
    }
  });

  router.get('/aktionen', async (req, res) => {
    try { antwort(res, 200, { aktionen: (await speicher.liste()).map(aktionFuerListe) }); }
    catch (e) { console.error('Werkzeug: Aktionen:', e.message); antwort(res, 500, { message: MELDUNG.fehler }); }
  });

  router.post('/aktion/test', async (req, res) => {
    const p = aktionPruefen(req.body, { test: true });
    if (p.fehler) return antwort(res, 400, { message: p.fehler });
    if (!werbung.mailwegDa()) return antwort(res, 503, { message: MELDUNG.keinMailweg });
    const an = W.emailNormal(env.OWNER_EMAIL);   // nur diese Adresse, nie eine aus dem Rumpf
    if (!an) return antwort(res, 503, { message: MELDUNG.keinePruefadresse });
    if (!werbung.basis) return antwort(res, 503, { message: MELDUNG.fehler });
    // Abmelde-Link der Test-Mail: ein Schlüssel, der nirgends gespeichert ist (führt auf „nicht gültig“)
    const n = aktionsNachricht({ werbung, aktion: p.aktion, frontend: FRONTEND, an, vorname: '', bestaetigtAm: uhr(), abmeldeToken: W.tokenNeu(), test: true });
    const r = await werbung.senden(n);
    if (!r.ok) { console.error('Werkzeug: Test-Mail fehlgeschlagen:', r.fehler); return antwort(res, 502, { message: MELDUNG.testFehler }); }
    console.log(`🧪 Werkzeug: Test-Mail an ${W.kurzAdresse(an)}${r.gefangen ? ' (abgefangen, nicht gesendet)' : ''}`);
    antwort(res, 200, { gesendet: true, an: W.kurzAdresse(an) });
  });

  router.post('/aktion/senden', async (req, res) => {
    const p = aktionPruefen(req.body);
    if (p.fehler) return antwort(res, 400, { message: p.fehler });
    const a = p.aktion;
    if (!werbung.mailwegDa()) return antwort(res, 503, { message: MELDUNG.keinMailweg });
    if (!werbung.basis) return antwort(res, 503, { message: MELDUNG.fehler });
    let sperreGenommen = false;
    try {
      if (await speicher.gibtEs(a.id)) return antwort(res, 409, { message: MELDUNG.gibtEs });
      const jetzt = uhr();
      const s = await speicher.sperreNehmen(a.id, jetzt);
      if (!s.ok) {
        const ab = s.ab ? new Date(s.ab).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }) : '?';
        return antwort(res, 429, { message: W.ersetzen(MELDUNG.sperre, { ab }) });
      }
      sperreGenommen = true;
      const empfaenger = await speicher.empfaengerIds(jetzt);
      const angelegt = await speicher.anlegen({ _id: a.id, betreff: a.betreff, ueberschrift: a.ueberschrift, text: a.text,
        knopf: a.knopf, code: a.code, gesendetAm: jetzt, empfaenger: empfaenger.length, gesendet: 0, fehler: 0, abmeldungen: 0, status: 'laeuft' });
      if (!angelegt) { await speicher.sperreFreigeben(a.id); return antwort(res, 409, { message: MELDUNG.gibtEs }); }
      console.log(`📣 Werkzeug: Aktion ${a.id} an ${empfaenger.length} Empfänger gestartet`);
      setImmediate(() => {
        versandLauf({ speicher, senden: werbung.senden, aktionId: a.id, empfaenger, pause, uhr,
          bauen: (doc, token) => aktionsNachricht({ werbung, aktion: a, frontend: FRONTEND, an: doc.email, vorname: doc.vorname,
            bestaetigtAm: doc.bestaetigtAm, abmeldeToken: token }) })
          .then(r => console.log(`📣 Werkzeug: Aktion ${a.id} fertig – ${r.gesendet} gesendet, ${r.fehler} Fehler`))
          .catch(e => console.error(`Werkzeug: Aktion ${a.id} abgebrochen:`, e.message));
      });
      antwort(res, 200, { id: a.id, empfaenger: empfaenger.length, status: 'laeuft' });
    } catch (e) {
      console.error('Werkzeug: Senden:', e.message);
      if (sperreGenommen) { try { await speicher.sperreFreigeben(a.id); } catch (x) { /* bleibt gesperrt */ } }
      antwort(res, 500, { message: MELDUNG.fehler });
    }
  });

  router.use((req, res) => antwort(res, 404, { message: MELDUNG.aus }));
  app.use('/api/intern', router);
  // Kaputtes JSON im Rumpf: auch hier erst der Schlüssel, dann eine JSON-Antwort
  app.use('/api/intern', (err, req, res, next) => {
    if (!zugang(req, res)) return;
    if (err && err.type === 'entity.parse.failed') return antwort(res, 400, { message: MELDUNG.json });
    console.error('Werkzeug:', err && err.message);
    antwort(res, (err && err.status) || 500, { message: MELDUNG.fehler });
  });
};

module.exports.schluesselPruefen = schluesselPruefen;
module.exports.aktionPruefen = aktionPruefen;
module.exports.uebersichtBauen = uebersichtBauen;
module.exports.aktionFuerListe = aktionFuerListe;
module.exports.bestellLink = bestellLink;
module.exports.aktionsNachricht = aktionsNachricht;
module.exports.versandLauf = versandLauf;
module.exports.mongoSpeicher = mongoSpeicher;
module.exports.GRENZEN = GRENZEN;
module.exports.MIN_SCHLUESSEL = MIN_SCHLUESSEL;
module.exports.PAUSE_MS = PAUSE_MS;
module.exports.SPERRE_MS = SPERRE_MS;
