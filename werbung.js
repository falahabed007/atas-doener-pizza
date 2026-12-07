// ═══ ANGEBOTE PER E-MAIL: Einwilligung mit Bestätigungs-Mail (Double-Opt-in) ═══
// Im Bestellformular steht ein eigenes Häkchen (standardmäßig aus, getrennt von AGB und
// Datenschutz). Setzt der Gast es, schickt die Seite mit der Bestellung die Wortlaut-Version
// mit (Feld "werbung"). Der Server legt die Einwilligung als "offen" an und schickt eine
// Bestätigungs-Mail (Bar: sofort, Online-Zahlung: erst wenn bezahlt). Erst der Klick auf den
// Link darin macht sie "bestaetigt"; nur dann gehen Aktions-Mails an die Adresse.
// Das Häkchen verhindert nie eine Bestellung.
//
// ALLE TEXTE STEHEN HIER (Häkchen, Wortlaut-Version, Bestätigungs-Mail, Aktions-Mail,
// Seiten nach dem Klick): TEXTE und WORTLAUTE unten. Ändert sich der Häkchentext, eine
// NEUE Version in WORTLAUTE eintragen und VERSION darauf setzen – alte Versionen bleiben
// stehen, weil gespeicherte Einwilligungen auf sie verweisen. {laden} wird durch den
// Ladennamen ersetzt (Seite: og:site_name, Server: stammdaten.json name_lang).
//
// Reine Funktionen (versionAus, wortlaut, emailNormal, kurzAdresse, tokenNeu, hash, schritt,
// bestaetigenPruefen, maskieren, absaetze, bestaetigungsMail, aktionsMail, seite) für
// Browser und node --test (test/werbung.test.js); der Server nutzt dieselben
// (werbung-server.js, werkzeug-server.js).
//
// Anschlussstellen (Marker OPT:WERBUNG):
//   index.html  Kasten #werbung-feld mit Häkchen #c-werbung und Erläuterung #c-werbung-info unter #c-merken, Stil im Block
//               OPT:STIL, ...Werbung.feld() in den Rümpfen von Bar- und Online-Bestellung
//               (processOrder), Werbung.starten({…}) im Block OPT:ANSCHLUSS, werbung:
//               'c-werbung' in Formular.starten (Meldung am E-Mail-Feld).
//   server.js   require('./werbung-server')(app, { … }), Feld werbung im orderSchema,
//               werbung: werbungDienst.versionAus(req.body) in beiden Bestellwegen,
//               werbungDienst.nachBestellung(order) nach Barbestellung und an jeder Stelle,
//               an der eine Online-Zahlung als bezahlt eingebucht wird.
//   Pages       werbung.js steht auf der Erlaubt-Liste, werbung-server.js nicht.
(function (wurzel) {
  'use strict';

  // ─── Wortlaut des Häkchens (Nachweis der Einwilligung) ─────────────────────
  // Schlüssel = Version. Nie ändern oder löschen, nur neue Versionen ergänzen: gespeicherte
  // Einwilligungen verweisen auf ihre Version. Ab 2026-12-06b nach Textbaustein a (Standard,
  // ohne Gutschein, ohne Häufigkeit), in der du-Form der Bestellseite: Häkchen und Erläuterung
  // darunter. {laden} = Ladenname, {datenschutz} = Link auf die Datenschutzerklärung.
  const WORTLAUTE = {
    '2026-12-06': 'Ja, ich möchte Angebote und Aktionen von {laden} per E-Mail erhalten. Abmeldung jederzeit möglich.',
    '2026-12-06b': {
      haekchen: 'Angebote und Aktionen von {laden} per E-Mail erhalten',
      erlaeuterung: 'Freiwillig, deine Bestellung klappt auch ohne. Du bekommst zuerst eine E-Mail zum Bestätigen. ' +
        'Abmelden kannst du dich jederzeit, zum Beispiel über den Link in jeder E-Mail. Mehr in der {datenschutz}.',
    },
  };
  const VERSION = '2026-12-06b';
  // Fassungen der übrigen Texte, je Einwilligung mit gespeichert (Textbaustein h)
  const FASSUNG = { bestaetigungsMail: '2026-12-06b', fusszeile: '2026-12-06b', datenschutz: '2026-12-06b' };

  const GUELTIG_TAGE = 7;           // Bestätigungs-Link (Textbaustein b)
  const OFFEN_LOESCHEN_TAGE = 30;   // nie bestätigte Anmeldung wird gelöscht (Textbausteine b, e, h)
  const SPERRE_STUNDEN = 24;        // höchstens eine Bestätigungs-Mail je Adresse und Zeitraum
  const NACHWEIS_JAHRE = 3;         // Nachweis nach der Abmeldung, dann gelöscht (Textbausteine e, h)
  const RUHE_JAHRE = 2;             // so lange ohne Aktions-Mail: nicht mehr anschreiben (Textbaustein h)
  const TAG = 24 * 60 * 60 * 1000;

  // ─── Alle übrigen Texte (Textbausteine b, c, d) ─────────────────────────────
  const TEXTE = {
    // Bestellseite
    datenschutzLink: 'Datenschutzerklärung',
    datenschutzAbschnitt: 'Angebote per E-Mail',   // Überschrift der eigenen Ergänzung im Datenschutztext (index.html, account.html, datenschutz.html)

    // Bestätigungs-Mail (Textbaustein b). Keine Werbung, kein Gutschein, kein Bild.
    bestaetigung: {
      betreff: 'Bitte bestätigen: E-Mails von {laden}',
      anrede: 'Guten Tag,',
      absaetze: [
        'auf {domain} wurde diese E-Mail-Adresse am {datum} um {uhrzeit} Uhr für Angebote und Aktionen von {laden} per E-Mail angemeldet.',
        'Bitte bestätigen Sie die Anmeldung mit diesem Link:',
      ],
      knopf: 'Anmeldung bestätigen',
      gueltig: 'Der Link gilt {tage} Tage.',
      nichtSie: 'Sie haben sich nicht angemeldet oder möchten doch keine E-Mails? Dann ignorieren Sie diese Nachricht. ' +
        'Ohne Ihre Bestätigung erhalten Sie keine Angebote per E-Mail, und die Anmeldung wird nach {loeschenTage} Tagen gelöscht. ' +
        'Eine Bestellung ist davon nicht betroffen.',
    },

    // Aktions-Mail: Überschrift, Absätze, Code und Knopftext kommen vom Werkzeug; Fuß nach Textbaustein d.
    aktion: {
      codeZeile: 'Ihr Code: {code}',
      grund: 'Sie erhalten diese E-Mail, weil Sie Angebote von {laden} per E-Mail bestellt und am {bestaetigtAm} bestätigt haben.',
      keineMehr: 'Keine Angebote mehr?',
      abmelden: 'Hier abmelden',
      abmeldenRest: '– ein Klick genügt. Sie können auch auf diese E-Mail antworten oder an {email} schreiben. ' +
        'Dafür entstehen Ihnen keine Kosten außer den üblichen Übermittlungskosten.',
      testHinweis: '[Test] ',
    },

    impressum: 'Impressum:',
    datenschutz: 'Datenschutz:',
    anrede: 'Hallo {vorname},',
    anredeOhneName: 'Guten Tag,',

    // Seiten nach dem Klick auf einen Link (Textbaustein c, vom Server ausgeliefert)
    seiten: {
      zurueck: 'Zur Bestellseite',
      // Link aus der Bestätigungs-Mail: erst der Knopf bestätigt (Mail-Scanner rufen Links auf)
      bestaetigen: { titel: 'Anmeldung bestätigen', text: ['Bitte bestätigen Sie, dass Sie Angebote und Aktionen von {laden} per E-Mail erhalten möchten.',
        'Sie haben sich nicht angemeldet? Dann schließen Sie diese Seite einfach. Ohne Klick auf den Knopf wird nichts angemeldet.'],
        knopf: 'Anmeldung bestätigen' },
      bestaetigt: { titel: 'Danke, Ihre Anmeldung ist bestätigt.', text: ['Ab jetzt erhalten Sie Angebote und Aktionen von {laden} per E-Mail. ' +
        'Abmelden können Sie sich jederzeit über den Link am Ende jeder E-Mail.'], abmeldenLink: 'Doch keine Angebote? Hier abmelden' },
      schonBestaetigt: { titel: 'Anmeldung bestätigt', text: ['Diese Anmeldung ist bereits bestätigt. Sie müssen nichts mehr tun.'] },
      ungueltig: { titel: 'Link ungültig', text: ['Dieser Link ist abgelaufen oder ungültig. Es wurde nichts angemeldet. ' +
        'Wenn Sie Angebote per E-Mail möchten, setzen Sie bei Ihrer nächsten Bestellung einfach das Häkchen.'] },
      abmeldenUngueltig: { titel: 'Link ungültig', text: ['Dieser Abmelde-Link ist ungültig. Wenn Sie keine Angebote mehr per E-Mail ' +
        'möchten, antworten Sie auf eine unserer E-Mails oder schreiben Sie an {email}.'] },
      abgemeldet: { titel: 'Sie sind abgemeldet.', text: ['Sie erhalten ab sofort keine Angebote und Aktionen von {laden} mehr per E-Mail. ' +
        'Nachrichten zu Bestellungen, die Sie aufgeben, bekommen Sie weiterhin.',
        'Aus Versehen abgemeldet? Setzen Sie bei Ihrer nächsten Bestellung wieder das Häkchen.'] },
      fehler: { titel: 'Das hat nicht geklappt', text: ['Bitte versuchen Sie es später noch einmal. Bei Fragen erreichen Sie uns unter {telefon}.'] },
    },
  };

  function ersetzen(text, werte) {
    return String(text).replace(/\{(\w+)\}/g, (m, k) => (werte && werte[k] !== undefined ? String(werte[k]) : m));
  }

  /** Wortlaut-Version aus dem Bestellrumpf: bekannte Version, true = aktuelle, sonst '' */
  function versionAus(body) {
    const w = body && typeof body === 'object' ? body.werbung : undefined;
    if (w === true) return VERSION;
    if (typeof w === 'string' && Object.prototype.hasOwnProperty.call(WORTLAUTE, w)) return w;
    return '';
  }

  /** Teile einer Version: { haekchen, erlaeuterung } mit Ladennamen, oder null */
  function wortlautTeile(version, laden) {
    const t = Object.prototype.hasOwnProperty.call(WORTLAUTE, version) ? WORTLAUTE[version] : null;
    if (!t) return null;
    if (typeof t === 'string') return { haekchen: ersetzen(t, { laden }), erlaeuterung: '' };
    return { haekchen: ersetzen(t.haekchen, { laden }), erlaeuterung: ersetzen(t.erlaeuterung, { laden }) };
  }

  /** Voller Wortlaut einer Version (Häkchen, darunter die Erläuterung) für den Nachweis, oder '' */
  function wortlaut(version, laden) {
    const t = wortlautTeile(version, laden);
    if (!t) return '';
    return [t.haekchen, ersetzen(t.erlaeuterung, { datenschutz: TEXTE.datenschutzLink })].filter(Boolean).join('\n');
  }

  /** E-Mail klein geschrieben und getrimmt, '' wenn unbrauchbar */
  function emailNormal(x) {
    const e = typeof x === 'string' ? x.trim().toLowerCase() : '';
    if (e.length > 254 || !/^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[^\s@<>"'(),;:\\]{2,}$/.test(e)) return '';
    return e;
  }

  /** "abed@fluevate.de" → "a***@fluevate.de" (für Protokolle und Antworten) */
  function kurzAdresse(email) {
    const e = String(email || '');
    const at = e.lastIndexOf('@');
    if (at < 1) return '***';
    return e[0] + '***' + e.slice(at);
  }

  // ─── Schlüssel (nur Server) ─────────────────────────────────────────────────
  function kryptografie() { return require('crypto'); }

  /** Neuer zufälliger Link-Schlüssel (32 Byte, base64url). Gespeichert wird nur hash(). */
  function tokenNeu() { return kryptografie().randomBytes(32).toString('base64url'); }

  /** SHA-256 (hex) eines Link-Schlüssels */
  function hash(token) { return kryptografie().createHash('sha256').update(String(token)).digest('hex'); }

  /** Sieht der Text aus wie ein Schlüssel von tokenNeu()? (vor jeder Datenbankabfrage) */
  function tokenFormOk(t) { return typeof t === 'string' && /^[A-Za-z0-9_-]{40,60}$/.test(t); }

  function ms(d) { const n = d instanceof Date ? d.getTime() : (d ? new Date(d).getTime() : NaN); return Number.isFinite(n) ? n : NaN; }

  /** Ablauf des Bestätigungs-Links ab jetzt */
  function bestaetigenBis(jetzt) { return new Date(ms(jetzt) + GUELTIG_TAGE * TAG); }

  /** Zeitpunkt, vor dem eine nie bestätigte Anmeldung (letzte Bestätigungs-Mail) gelöscht wird */
  function offenLoeschenVor(jetzt) { return new Date(ms(jetzt) - OFFEN_LOESCHEN_TAGE * TAG); }

  function jahreZurueck(jetzt, jahre) { const d = new Date(ms(jetzt)); d.setUTCFullYear(d.getUTCFullYear() - jahre); return d; }
  /** Abmeldungen vor diesem Zeitpunkt: Nachweis wird gelöscht (drei Jahre) */
  function nachweisLoeschenVor(jetzt) { return jahreZurueck(jetzt, NACHWEIS_JAHRE); }
  /** Bestätigte Adressen ohne Aktions-Mail (und ohne Bestätigung) seit diesem Zeitpunkt werden nicht mehr angeschrieben */
  function ruheGrenze(jetzt) { return jahreZurueck(jetzt, RUHE_JAHRE); }

  const DATUM = { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' };
  const UHR = { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  /** "06.12.2026" (Europe/Berlin) */
  function datumText(d) { return new Date(d).toLocaleDateString('de-DE', DATUM); }
  /** "21:30" (Europe/Berlin) */
  function uhrText(d) { return new Date(d).toLocaleTimeString('de-DE', UHR); }

  /**
   * Was passiert, wenn eine Bestellung mit gesetztem Häkchen eingeht?
   * @param {object|null} eintrag  gespeicherte Einwilligung zur Adresse
   * @returns {{ tun: 'neu'|'nichts', grund: string }}
   *   neu    → offen setzen, neuer Bestätigungs-Link, Bestätigungs-Mail schicken
   *   nichts → keine Mail (schon bestätigt, oder offen und die letzte Mail ist jünger als 24 h)
   */
  function schritt(eintrag, jetzt) {
    const j = ms(jetzt);
    if (!eintrag) return { tun: 'neu', grund: 'neu' };
    if (eintrag.status === 'bestaetigt') return { tun: 'nichts', grund: 'schon bestätigt' };
    if (eintrag.status === 'abgemeldet') return { tun: 'neu', grund: 'nach Abmeldung erneut' };
    if (eintrag.status === 'offen') {
      if (!(ms(eintrag.bestaetigenBis) > j)) return { tun: 'neu', grund: 'Link abgelaufen' };
      const zuletzt = ms(eintrag.mailGesendetAm);
      if (Number.isFinite(zuletzt) && j - zuletzt < SPERRE_STUNDEN * 60 * 60 * 1000) return { tun: 'nichts', grund: 'Sperre 24 h' };
      return { tun: 'neu', grund: 'offen, erneut' };
    }
    return { tun: 'neu', grund: 'unbekannter Zustand' };
  }

  /** Klick auf den Bestätigungs-Link: 'bestaetigen' | 'schon' | 'unbekannt' (auch abgelaufen) */
  function bestaetigenPruefen(eintrag, jetzt) {
    if (!eintrag) return 'unbekannt';
    if (eintrag.status === 'bestaetigt') return 'schon';
    if (eintrag.status === 'offen' && ms(eintrag.bestaetigenBis) > ms(jetzt)) return 'bestaetigen';
    return 'unbekannt';
  }

  // ─── HTML ───────────────────────────────────────────────────────────────────
  /** Text für HTML maskieren (alles, was vom Werkzeug oder Gast kommt) */
  function maskieren(x) {
    return String(x === undefined || x === null ? '' : x)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Text in Absätze (Leerzeile trennt), Zeilenumbrüche im Absatz bleiben Zeilen */
  function absaetze(text) {
    return String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)
      .map(a => a.split('\n').map(z => z.trim()).filter(Boolean).join('\n')).filter(Boolean);
  }

  function absatzHtml(a, stil) {
    return `<p style="${stil}">${a.split('\n').map(maskieren).join('<br>')}</p>`;
  }

  function anrede(vorname) {
    const v = typeof vorname === 'string' ? vorname.trim().slice(0, 60) : '';
    return v ? ersetzen(TEXTE.anrede, { vorname: v }) : TEXTE.anredeOhneName;
  }

  function fussZeile(laden) {
    return [laden.name, laden.strasse, `${laden.plz} ${laden.ort}`, laden.telefon ? 'Tel: ' + laden.telefon : '']
      .filter(Boolean).join(' · ');
  }

  /** Impressum für die Mails (Textbaustein d): Inhaber, Laden, Anschrift · Telefon · E-Mail · USt-IdNr. */
  function impressumZeile(laden) {
    const kopf = [laden.inhaber, laden.name, laden.strasse, `${laden.plz} ${laden.ort}`].filter(Boolean).join(', ');
    return [kopf, laden.telefon ? 'Telefon ' + laden.telefon : '', laden.email ? 'E-Mail ' + laden.email : '',
      laden.ustid ? 'USt-IdNr. ' + laden.ustid : ''].filter(Boolean).join(' · ');
  }

  // Gerüst im Stil der Bestellmails (server.js sendConfirmationEmail): heller Grund,
  // Kopf in der Ladenfarbe, grauer Fuß mit Impressum. Nur Tabellen und Inline-Stile, keine Bilder.
  function mailGeruest({ laden, inhalt, fussExtra }) {
    const farbe = laden.farbe || '#dbab61';
    return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${maskieren(laden.name)}</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#222222">
  <div style="background:${farbe};color:#ffffff;padding:22px;text-align:center">
    <h1 style="margin:0;font-size:22px">${maskieren(laden.name)}</h1>
    <p style="margin:4px 0 0;opacity:.85;font-size:13px">${maskieren(laden.strasse)} · ${maskieren(laden.plz)} ${maskieren(laden.ort)}</p>
  </div>
  <div style="padding:26px 22px;font-size:15px;line-height:1.55">
${inhalt}
  </div>
  <div style="background:#f7f3ee;padding:14px 18px;text-align:center;font-size:11px;line-height:1.6;color:#666666">${fussExtra || ''}<strong>${maskieren(TEXTE.impressum)}</strong> ${maskieren(impressumZeile(laden))}</div>
</div>
</body></html>`;
  }

  function knopfHtml(text, href, laden) {
    const grund = (laden.palette && laden.palette.akzent) || '#795921';
    // Schrift auf dem Knopf wie auf der Seite (palette.auf_akzent; bei ATAS Creme auf Bordeaux)
    const schrift = (laden.palette && laden.palette.auf_akzent) || '#ffffff';
    return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0"><tr><td style="border-radius:8px;background:${grund}">
      <a href="${maskieren(href)}" style="display:inline-block;padding:13px 26px;color:${schrift};font-weight:bold;font-size:15px;text-decoration:none;border-radius:8px">${maskieren(text)}</a>
    </td></tr></table>`;
  }

  const ABSATZ = 'margin:0 0 12px';

  /**
   * Bestätigungs-Mail (Textbaustein b).
   * @param {{ laden: object, link: string, angemeldetAm: Date }} o  angemeldetAm: Zeitpunkt des Häkchens
   * @returns {{ subject: string, html: string, text: string }}
   */
  function bestaetigungsMail({ laden, link, angemeldetAm }) {
    const T = TEXTE.bestaetigung;
    const am = angemeldetAm || new Date();
    const w = { laden: laden.name, domain: laden.domain, datum: datumText(am), uhrzeit: uhrText(am),
                tage: GUELTIG_TAGE, loeschenTage: OFFEN_LOESCHEN_TAGE };
    const saetze = T.absaetze.map(a => ersetzen(a, w));
    const gueltig = ersetzen(T.gueltig, w), nichtSie = ersetzen(T.nichtSie, w);
    const inhalt = [
      absatzHtml(T.anrede, ABSATZ),
      ...saetze.map(a => absatzHtml(a, ABSATZ)),
      knopfHtml(T.knopf, link, laden),
      absatzHtml(gueltig, ABSATZ),
      absatzHtml(nichtSie, 'margin:0 0 16px;font-size:13px;color:#555555'),
      absatzHtml(laden.name, 'margin:0'),
    ].join('\n');
    const text = [T.anrede, '', ...saetze.flatMap(a => [a, '']), `${T.knopf}: ${link}`, '', gueltig, '', nichtSie, '', laden.name,
      '', '-- ', `${TEXTE.impressum} ${impressumZeile(laden)}`].join('\n');
    return { subject: ersetzen(T.betreff, w), html: mailGeruest({ laden, inhalt }), text };
  }

  /**
   * Aktions-Mail. Alle Eingaben aus dem Werkzeug werden maskiert; der Knopf führt immer
   * auf die eigene Bestellseite (bestellLink). Fuß nach Textbaustein d: Grund mit Datum der
   * Bestätigung, Abmelde-Link, Antwort-Möglichkeit, Impressum, Datenschutzerklärung.
   * @param {{ laden, aktion: { betreff, ueberschrift, text, knopf, code }, bestellLink, abmeldeLink,
   *           datenschutzLink, bestaetigtAm, vorname, test }} o
   */
  function aktionsMail({ laden, aktion, bestellLink, abmeldeLink, datenschutzLink, bestaetigtAm, vorname, test }) {
    const T = TEXTE.aktion;
    const teile = absaetze(aktion.text);
    const code = typeof aktion.code === 'string' ? aktion.code.trim() : '';
    const grund = ersetzen(T.grund, { laden: laden.name, bestaetigtAm: datumText(bestaetigtAm || new Date()) });
    const rest = ersetzen(T.abmeldenRest, { email: laden.email || '' });
    const akzent = (laden.palette && laden.palette.akzent) || '#795921';
    const inhalt = [
      `<h2 style="color:${akzent};margin:0 0 14px;font-size:20px">${maskieren(aktion.ueberschrift)}</h2>`,
      absatzHtml(anrede(vorname), ABSATZ),
      ...teile.map(a => absatzHtml(a, ABSATZ)),
      code ? `<p style="margin:16px 0;padding:12px 16px;background:#fff8f0;border-left:4px solid #d4a76a;border-radius:0 8px 8px 0;font-size:15px">${
        T.codeZeile.split('{code}').map(maskieren).join(`<strong style="letter-spacing:1px">${maskieren(code)}</strong>`)}</p>` : '',
      knopfHtml(aktion.knopf, bestellLink, laden),
    ].filter(Boolean).join('\n');
    const link = 'color:#555555;text-decoration:underline';
    const fussExtra = `${maskieren(grund)}<br><br><strong>${maskieren(T.keineMehr)}</strong> ` +
      `<a href="${maskieren(abmeldeLink)}" style="${link}">${maskieren(T.abmelden)}</a> ${maskieren(rest)}<br><br>` +
      `<strong>${maskieren(TEXTE.datenschutz)}</strong> <a href="${maskieren(datenschutzLink)}" style="${link}">${maskieren(TEXTE.datenschutzLink)}</a><br>`;
    const text = [
      aktion.ueberschrift, '', anrede(vorname), '', ...teile.flatMap(a => [a, '']),
      code ? ersetzen(T.codeZeile, { code }) : null, code ? '' : null,
      `${aktion.knopf}: ${bestellLink}`, '', '-- ', grund, '',
      `${T.keineMehr} ${T.abmelden}: ${abmeldeLink} ${rest}`, '',
      `${TEXTE.impressum} ${impressumZeile(laden)}`, `${TEXTE.datenschutz} ${datenschutzLink}`,
    ].filter(z => z !== null).join('\n');
    return { subject: (test ? T.testHinweis : '') + aktion.betreff, html: mailGeruest({ laden, inhalt, fussExtra }), text };
  }

  /**
   * Schlichte Seite nach dem Klick auf einen Link (vom Server ausgeliefert, ohne fremde Hosts,
   * ohne Skript). Farben aus der Palette des Ladens, Logo vom eigenen Server.
   * @param {{ laden, art: string, zurueck: string, formular?: string, link?: { text, href }, logo?: string }} o
   *   art      Schlüssel in TEXTE.seiten
   *   formular Ziel eines POST-Knopfs, sonst keiner
   */
  // ATAS: ohne <link rel="icon">. Der Server liefert keine Dateien aus (kein Quelltext über die
  // api-Adresse, test/kein-quelltext.test.js), ein Verweis auf /favicon.svg ginge ins Leere (404).
  function seite({ laden, art, zurueck, formular, link, logo }) {
    const S = TEXTE.seiten[art] || TEXTE.seiten.fehler;
    const p = Object.assign({ grund: '#f6f2e9', flaeche: '#fcfaf4', rahmen: '#d6d1c5', schrift: '#24251e',
      schrift_leise: '#5e6057', akzent: '#795921', akzent_2: '#5f4517', auf_akzent: '#ffffff' }, laden.palette || {});
    const w = { laden: laden.name, telefon: laden.telefon || '', email: laden.email || '' };
    const text = S.text.map(t => `<p>${maskieren(ersetzen(t, w))}</p>`).join('\n      ');
    const knopf = formular
      ? `<form method="post" action="${maskieren(formular)}"><button type="submit" class="knopf">${maskieren(S.knopf || 'OK')}</button></form>`
      : '';
    const extra = link ? `<p class="klein"><a href="${maskieren(link.href)}">${maskieren(link.text)}</a></p>` : '';
    return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${maskieren(S.titel)} – ${maskieren(laden.name)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:${p.grund};color:${p.schrift};font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif}
  .kopf{background:${p.dunkel ? p.flaeche : p.schrift};padding:18px 16px;text-align:center;border-bottom:1px solid ${p.rahmen}}
  .kopf img{display:block;margin:0 auto;width:150px;max-width:50%;height:auto}
  .kopf span{color:${p.dunkel ? p.schrift : '#fff'};font-weight:700;font-size:20px}
  main{max-width:560px;margin:28px auto;padding:0 16px}
  .karte{background:${p.flaeche};border:1px solid ${p.rahmen};border-radius:14px;padding:24px 22px}
  h1{margin:0 0 12px;font-size:22px;color:${p.akzent}}
  p{margin:0 0 12px}
  .klein{font-size:14px;color:${p.schrift_leise}}
  a{color:${p.akzent}}
  .knopf,.zurueck{display:inline-block;min-height:46px;padding:12px 22px;border-radius:10px;font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
  .knopf{border:0;background:${p.akzent};color:${p.auf_akzent}}
  .knopf:hover{background:${p.akzent_2}}
  .zurueck{margin-top:8px;border:1px solid ${p.rahmen};background:transparent;color:${p.schrift}}
  form{margin:6px 0 14px}
  footer{max-width:560px;margin:0 auto 30px;padding:0 16px;font-size:13px;color:${p.schrift_leise};text-align:center}
</style>
</head>
<body>
  <div class="kopf">${logo ? `<img src="${maskieren(logo)}" alt="${maskieren(laden.name)}" width="150" height="120">` : `<span>${maskieren(laden.name)}</span>`}</div>
  <main>
    <div class="karte">
      <h1>${maskieren(S.titel)}</h1>
      ${text}
      ${knopf}
      ${extra}
      <a class="zurueck" href="${maskieren(zurueck)}">${maskieren(TEXTE.seiten.zurueck)}</a>
    </div>
  </main>
  <footer>${maskieren(fussZeile(laden))}</footer>
</body>
</html>`;
  }

  // ─── Browser ────────────────────────────────────────────────────────────────
  let haken = null;

  /** Feld für den Bestellrumpf: { werbung: Version } nur bei gesetztem Häkchen */
  function feld() {
    try { return haken && haken.checked ? { werbung: VERSION } : {}; } catch (e) { return {}; }
  }

  /**
   * @param {{ feld: string, haken: string, text: string, info: string }} o  IDs
   *   Ladenname aus <meta property="og:site_name"> (seo-einsetzen.js aus stammdaten.json).
   *   info: Absatz für die Erläuterung; „Datenschutzerklärung“ darin öffnet den Abschnitt.
   */
  function starten(o) {
    if (typeof document === 'undefined' || !o) return;
    function zumAbschnitt(ev) {
      ev.preventDefault();
      if (typeof wurzel.openLegal !== 'function') return;
      wurzel.openLegal('datenschutz');
      const inhalt = document.getElementById('legalContent');
      const ziel = inhalt && Array.prototype.find.call(inhalt.querySelectorAll('h1,h2,h3,h4,h5,p'),
        el => el.textContent.trim() === TEXTE.datenschutzAbschnitt);
      if (ziel) ziel.scrollIntoView({ block: 'start' });
    }
    function los() {
      try {
        const kasten = document.getElementById(o.feld);
        const h = document.getElementById(o.haken);
        const t = document.getElementById(o.text);
        const info = document.getElementById(o.info);
        const meta = document.querySelector('meta[property="og:site_name"]');
        const name = meta && meta.getAttribute('content');
        const w = wortlautTeile(VERSION, name || '');
        if (!kasten || !h || !t || !info || !name || !w) return;   // ohne Namen lieber kein Häkchen als ein falsches
        t.textContent = w.haekchen;
        const [vor, nach] = w.erlaeuterung.split('{datenschutz}');
        info.textContent = '';
        info.appendChild(document.createTextNode(vor));
        const link = document.createElement('button');
        link.type = 'button';
        link.className = 'werbung-mehr';
        link.textContent = TEXTE.datenschutzLink;
        link.addEventListener('click', zumAbschnitt);
        info.appendChild(link);
        info.appendChild(document.createTextNode(nach || ''));
        h.checked = false;
        haken = h;
        kasten.hidden = false;
      } catch (e) { /* ohne Häkchen läuft die Bestellung wie bisher */ }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', los); else los();
  }

  function gesetzt() { return Boolean(haken && haken.checked); }

  const api = { VERSION, WORTLAUTE, FASSUNG, TEXTE, GUELTIG_TAGE, OFFEN_LOESCHEN_TAGE, SPERRE_STUNDEN, versionAus, wortlaut,
    wortlautTeile, emailNormal, kurzAdresse, tokenNeu, hash, tokenFormOk, bestaetigenBis, offenLoeschenVor, datumText, uhrText,
    NACHWEIS_JAHRE, RUHE_JAHRE, nachweisLoeschenVor, ruheGrenze,
    impressumZeile, schritt, bestaetigenPruefen, maskieren, absaetze, ersetzen,
    bestaetigungsMail, aktionsMail, seite, feld, starten, gesetzt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.Werbung = api;
})(typeof window !== 'undefined' ? window : this);
