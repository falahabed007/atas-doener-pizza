// Seiten "Umsatzsteuer" (pdfkit, A4 quer) und Anhängen an den Monatsbericht (pdf-lib).
// Optik wie berichte-pdf.js in OdisBowlAhaus (Farben, Helvetica, Tabellenzeilen).
//
// Dieselbe Datei liegt Byte für Byte als ust-pdf.js in den Laden-Repos (Prüfung: gleichstand.js).
// Dort heißt der Rechenkern umsatzsteuer.js statt ust.js, und es gibt nur pdfkit: pdf-lib wird
// deshalb erst in anhaengen/querseitenEntfernen geladen (nur das Werkzeug braucht die beiden).
// Der Laden-Server zeichnet die Seiten mit zeichnen() direkt in sein Berichtsdokument.
'use strict';
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const Ust = fs.existsSync(path.join(__dirname, 'umsatzsteuer.js')) ? require('./umsatzsteuer') : require('./ust');
const pdfLib = () => require('pdf-lib').PDFDocument;

const M = 50;
const fmt = n => (Number(n) || 0).toFixed(2).replace('.', ',');
const eur = n => fmt(n) + ' €';
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

function monatsText(monat) {
  const [j, m] = monat.split('-').map(Number);
  const letzter = new Date(Date.UTC(j, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { titel: `${MONATE[m - 1]} ${j}`, vonBis: `01.${mm}.${j} – ${letzter}.${mm}.${j}` };
}

// opt: { laden, monat, karte(tabelle), ausgeschlossen: [{orderNum, grund}] }
function ustSeiten(auswertung, opt) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: M, bufferPages: true,
      info: { Title: `Umsatzsteuer ${opt.laden} ${monatsText(opt.monat).titel}`, Author: 'FlueVate' } });
    const teile = [];
    doc.on('data', c => teile.push(c));
    doc.on('end', () => resolve(Buffer.concat(teile)));
    doc.on('error', reject);
    try { bauen(doc, auswertung, opt); } catch (e) { reject(e); return; }
    fusszeilen(doc, doc.bufferedPageRange().start, opt);
    doc.end();
  });
}

// Fußzeile mit Seitenzahl auf jeder Umsatzsteuer-Seite ab Seite `erste` (Rand kurz auf 0, sonst neue Seite).
// Braucht gepufferte Seiten (bufferPages).
function fusszeilen(doc, erste, opt) {
  const r = doc.bufferedPageRange();
  const ende = r.start + r.count;
  const { titel } = monatsText(opt.monat);
  for (let i = erste; i < ende; i++) {
    doc.switchToPage(i);
    const mb = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7).fillColor('#999')
      .text(`FlueVate · ${opt.laden} · Umsatzsteuer ${titel} · Seite ${i - erste + 1} von ${ende - erste}`,
        M, doc.page.height - 28, { width: doc.page.width - 2 * M, align: 'center', lineBreak: false });
    doc.page.margins.bottom = mb;
  }
}

// Umsatzsteuer-Seiten ans Ende eines vorhandenen pdfkit-Dokuments zeichnen (Monatsbericht im Laden-Server:
// ein PDF, kein zweites Paket). Für die Dauer gelten A4 quer und gepufferte Seiten auch für Seiten, die pdfkit
// selbst umbricht; danach gelten wieder die Vorgaben des Dokuments (dort A4 hoch), falls noch etwas folgt.
// Das Dokument steht danach auf der letzten Umsatzsteuer-Seite.
function zeichnen(doc, auswertung, opt) {
  const vorgaben = doc.options;
  doc.options = { ...vorgaben, size: 'A4', layout: 'landscape', margin: M, bufferPages: true };
  try {
    doc.addPage();
    doc.x = M; doc.y = M;
    const r = doc.bufferedPageRange();
    const erste = r.start + r.count - 1;
    bauen(doc, auswertung, opt);
    fusszeilen(doc, erste, opt);
  } finally {
    doc.options = vorgaben;
  }
}

function bauen(doc, auswertung, opt) {
  const { eintraege, summe, gratisModus } = auswertung;
  const PW = doc.page.width, w = PW - 2 * M;
  const ft = doc.page.height - M - 2;                // 543: darunter bricht pdfkit selbst um
  const { titel, vonBis } = monatsText(opt.monat);
  const b = Ust.satzBeschriftung(eintraege);
  const neueSeite = () => { doc.addPage({ size: 'A4', layout: 'landscape', margin: M }); doc.x = M; doc.y = M; };

  // ── Kopf ──
  doc.rect(0, 0, PW, 54).fill('#1a1a2e');
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#fff').text(`Umsatzsteuer ${titel}`, M, 12, { lineBreak: false });
  doc.font('Helvetica').fontSize(9).fillColor('#ffffff', 0.8)
    .text(`${opt.laden}  ·  ${vonBis}  ·  Bestellungen über das FlueVate-Bestellsystem, wie im Monatsbericht gezählt`, M, 33, { lineBreak: false });
  doc.fillOpacity(1);
  const top = 70;

  // ── (a) Summen nach Steuersatz (links) ──
  const tabelle = (x, y, breite, titelText, kopf, zeilen, spaltenBreiten) => {
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#1a1a2e').text(titelText, x, y, { lineBreak: false });
    let yy = y + 16;
    const zeile = (werte, { kopfZeile = false, fett = false, grund = null } = {}) => {
      const h = kopfZeile ? 16 : 18;
      if (grund) doc.rect(x, yy, breite, h).fill(grund);
      let cx = x;
      werte.forEach((t, i) => {
        const bw = spaltenBreiten[i];
        doc.font(kopfZeile || fett ? 'Helvetica-Bold' : 'Helvetica').fontSize(kopfZeile ? 8 : 9)
          .fillColor(kopfZeile ? '#444' : '#222')
          .text(t, cx + (i === 0 ? 6 : 0), yy + (kopfZeile ? 4 : 5), { width: bw - (i === 0 ? 6 : 6), align: i === 0 ? 'left' : 'right', lineBreak: false, ellipsis: true });
        cx += bw;
      });
      yy += h;
    };
    zeile(kopf, { kopfZeile: true, grund: '#eaeef3' });
    zeilen.forEach((z, i) => zeile(z.werte, { fett: z.fett, grund: z.fett ? '#e6ecf3' : (i % 2 ? '#f5f7fa' : null) }));
    return yy;
  };

  const s = eintraege.length ? eintraege[0].ust.saetze : Ust.saetzeAm(new Date());
  const satzZeilen = (summe.nachSatz.length ? summe.nachSatz : [s.speisen, s.getraenke].map(satz => ({ satz, brutto: 0, netto: 0, ust: 0 })))
    .map(r => ({ werte: [`${r.satz} %  ${r.satz === s.speisen ? 'Speisen (inkl. Milchgetränke)' : r.satz === s.getraenke ? 'Getränke' : ''}`, eur(r.brutto), eur(r.netto), eur(r.ust)] }));
  satzZeilen.push({ fett: true, werte: [`Gesamt  (${summe.anzahl} Bestellungen)`, eur(summe.brutto), eur(summe.netto), eur(summe.ust)] });
  const yLinks = tabelle(M, top, 350, 'SUMMEN NACH STEUERSATZ', ['Steuersatz', 'Brutto', 'Netto', 'Umsatzsteuer'], satzZeilen, [152, 66, 66, 66]);

  // ── (b) Aufteilung nach Gruppen (rechts) ──
  const g = summe.gruppen;
  const gz = [];
  const gruppe = (name, a, c, immer = false) => { if (immer || Ust.cent(a) || Ust.cent(c)) gz.push({ werte: [name, eur(a), eur(c), eur(a + c)] }); };
  gruppe('Speisen', g.speisen7, 0, true);
  gruppe('Milchgetränke (außer Haus)', g.milch7, 0);
  gruppe(`Getränke${summe.gratisWert ? ' (inkl. Gratis-Anteil)' : ''}`, 0, g.getraenke19, true);
  gruppe('Liefergebühr (anteilig)', g.liefer7, g.liefer19, true);
  gruppe('Servicegebühr (anteilig)', g.service7, g.service19, true);
  if (Ust.cent(g.rabatt7) || Ust.cent(g.rabatt19)) gz.push({ werte: ['Rabatt (anteilig)', '– ' + eur(g.rabatt7), '– ' + eur(g.rabatt19), '– ' + eur(g.rabatt7 + g.rabatt19)] });
  gruppe('Differenz Gesamtbetrag (anteilig)', g.abweichung7, g.abweichung19);
  gz.push({ fett: true, werte: ['Summe brutto', eur(summe.brutto7), eur(summe.brutto19), eur(summe.brutto)] });
  const xr = M + 372;
  const yRechts = tabelle(xr, top, w - 372, 'AUFTEILUNG NACH GRUPPEN (BRUTTO)', ['Gruppe', b.s, b.g, 'Gesamt'], gz, [160, 70, 70, w - 372 - 300]);

  // ── Hinweise unter den Tabellen ──
  doc.y = Math.max(yLinks, yRechts) + 8;
  const hinweis = (text, farbe = '#555', fett = false) => {
    doc.font(fett ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5).fillColor(farbe);
    if (doc.y + doc.heightOfString(text, { width: w - 8 }) + 2 > ft) neueSeite();
    doc.text(text, M + 4, doc.y + 2, { width: w - 8 });
  };
  if (summe.gratisAnzahl) {
    hinweis(gratisModus === 'einzelpreis'
      ? `Gratis-Getränke: ${summe.gratisAnzahl} Stück, zusammen ${eur(summe.gratisWert)} zum Kartenpreis, im Aufteilungsschlüssel ihrer Bestellung berücksichtigt `
        + '(Teil des bezahlten Pakets). Versteuert wird nur der gezahlte Betrag.'
      : `Gratis-Getränke: ${summe.gratisAnzahl} Stück (Kartenwert ${eur(summe.gratisKartenwert)}) mit 0 € gerechnet.`);
  }
  if (summe.menues.length) {
    const getr = summe.menues.reduce((x, m) => x + Ust.cent(m.anteilGetraenk), 0) / 100;
    const anz = new Map(); summe.menues.forEach(m => anz.set(m.name, (anz.get(m.name) || 0) + 1));
    hinweis(`Menüs mit Getränk: ${[...anz].map(([n, k]) => `${k} × ${n}`).join(', ')}; nach Einzelverkaufspreisen geteilt, Getränkeanteil ${eur(getr)}.`);
    const annahmen = [...new Set(summe.menues.map(m => m.annahme).filter(Boolean))];
    annahmen.forEach(a => hinweis(a, '#7a5c00'));
  }
  if (summe.gratisSpeisen) {
    hinweis(`Gratis-Speisen (Aktionen): ${summe.gratisSpeisen} Stück mit 0 €, ohne Einfluss auf die Aufteilung.`);
  }
  if (opt.ausgeschlossen && opt.ausgeschlossen.length) {
    hinweis('Nicht enthalten: ' + opt.ausgeschlossen.map(a => `Nr. ${a.orderNum} (${a.grund})`).join(', ') + '.', '#7a5c00');
  }
  doc.y += 6;

  // ── (c) jede Bestellung ──
  const spalten = [
    ['Datum', 66, 'left'], ['Nr.', 38, 'left'], ['Art', 54, 'left'], ['Gesamt', 60, 'right'],
    [`Brutto ${b.s}`, 60, 'right'], [`Netto ${b.s}`, 58, 'right'], [`USt ${b.s}`, 50, 'right'],
    [`Brutto ${b.g}`, 60, 'right'], [`Netto ${b.g}`, 58, 'right'], [`USt ${b.g}`, 50, 'right'],
  ];
  const fest = spalten.reduce((x, c) => x + c[1], 0);
  spalten.push(['Hinweis', w - fest, 'left']);
  const xs = []; spalten.reduce((x, c) => { xs.push(x); return x + c[1]; }, M);
  const H = 14;
  const kopf = () => {
    const hy = doc.y;
    doc.rect(M, hy, w, 17).fill('#1a1a2e');
    doc.rect(xs[4], hy, spalten[4][1] + spalten[5][1] + spalten[6][1], 17).fill('#2c5282');
    doc.rect(xs[7], hy, spalten[7][1] + spalten[8][1] + spalten[9][1], 17).fill('#276749');
    spalten.forEach(([t, bw, a], i) => doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#fff')
      .text(t, xs[i] + 3, hy + 5, { width: bw - 6, align: a, lineBreak: false }));
    doc.y = hy + 17;
  };
  // pdfkit kürzt mit lineBreak:false nicht zuverlässig – selbst auf die Spaltenbreite kürzen
  const passend = (t, breite) => {
    let x = String(t);
    if (doc.widthOfString(x) <= breite) return x;
    while (x.length > 1 && doc.widthOfString(x + '…') > breite) x = x.slice(0, -1);
    return x.trimEnd() + '…';
  };
  const zellen = (werte, y, fett) => werte.forEach((t, i) => {
    const [, bw, a] = spalten[i];
    doc.font(fett ? 'Helvetica-Bold' : 'Helvetica').fontSize(i === 10 ? 6.5 : 7.5).fillColor(i === 10 ? '#555' : '#222');
    doc.text(passend(t, bw - 6), xs[i] + 3, y + (i === 10 ? 4.5 : 4), { width: bw - 6, align: a, lineBreak: false });
  });
  const kurzDatum = d => new Date(d).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');
  const kurzHinweis = u => {
    const t = [];
    if (u.unklar.length) t.push('unklar: ' + u.unklar.map(x => x.name).join(', '));
    if (u.gratis.length) t.push('Gratis ' + u.gratis.map(x => `${x.menge > 1 ? x.menge + '× ' : ''}${x.name} (${fmt(x.preis)})`).join(', '));
    if (u.menues.length) t.push(`Menü, Getränkeanteil ${fmt(u.menues.reduce((x, m) => x + Ust.cent(m.anteilGetraenk), 0) / 100)}`);
    if (Ust.cent(u.abweichung) !== 0) t.push(`Differenz ${fmt(u.abweichung)}`);
    return t.join('; ');
  };

  if (doc.y > ft - 60) neueSeite();
  const ly = doc.y;
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#1a1a2e').text('ALLE BESTELLUNGEN (Zeit: deutsche Ortszeit)', M, ly, { lineBreak: false });
  doc.y = ly + 15;
  kopf();
  if (!eintraege.length) {
    doc.font('Helvetica').fontSize(8.5).fillColor('#555').text('Keine Bestellungen im Zeitraum.', M + 8, doc.y + 4, { lineBreak: false });
    doc.y += H + 4;
  }
  eintraege.forEach(({ order: o, ust: u }, i) => {
    if (doc.y > ft - (i === eintraege.length - 1 ? H + 20 : H)) { neueSeite(); kopf(); }
    const ry = doc.y;
    if (i % 2 === 0) doc.rect(M, ry, w, H).fill('#f5f7fa');
    zellen([kurzDatum(o.createdAt), String(o.orderNum ?? '–') + (u.unklar.length ? ' *' : ''), Ust.artText(o),
      fmt(u.brutto7 + u.brutto19), fmt(u.brutto7), fmt(u.netto7), fmt(u.ust7), fmt(u.brutto19), fmt(u.netto19), fmt(u.ust19),
      kurzHinweis(u)], ry, false);
    doc.y = ry + H;
  });
  if (doc.y > ft - 20) { neueSeite(); kopf(); }
  const sy = doc.y;
  doc.rect(M, sy, w, 18).fill('#e6ecf3');
  zellen([`Summe (${summe.anzahl})`, '', '', fmt(summe.brutto), fmt(summe.brutto7), fmt(summe.netto7), fmt(summe.ust7),
    fmt(summe.brutto19), fmt(summe.netto19), fmt(summe.ust19), ''], sy + 2, true);
  doc.y = sy + 18 + 10;

  // ── (d) Hinweise, Regeln, unklare Positionen ──
  const absatz = (ueberschrift, text, farbe = '#444') => {
    doc.font('Helvetica').fontSize(7.5);
    const h = doc.heightOfString(text, { width: w }) + 14;
    if (doc.y + h > ft) neueSeite();
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#1a1a2e').text(ueberschrift, M, doc.y, { width: w });
    doc.font('Helvetica').fontSize(7.5).fillColor(farbe).text(text, M, doc.y + 1, { width: w });
    doc.y += 6;
  };
  absatz('Umfang',
    'Nur Bestellungen über das FlueVate-Online-Bestellsystem (Abholung und Lieferung), genau die des Monatsberichts. '
    + 'Umsätze der eigenen Ladenkasse sind nicht enthalten, stornierte Bestellungen zählen nicht. Beträge in Euro, brutto = einschließlich Umsatzsteuer.');
  absatz('Angewandte Regeln',
    `Speisen ${s.speisen} %, Getränke ${s.getraenke} %, Milchgetränke (z. B. Ayran) ${s.speisen} %, da jede Online-Bestellung außer Haus ist; Satz am Bestelltag. `
    + 'Liefer- und Servicegebühr sowie Rabatte folgen als Nebenleistung je Bestellung dem Verhältnis der Brutto-Warenwerte. '
    + 'Menüs mit Getränk werden nach Einzelverkaufspreisen geteilt; Gratis-Getränke gehen '
    + (gratisModus === 'einzelpreis' ? 'mit ihrem Kartenpreis in diesen Schlüssel ein. ' : 'mit 0 € in diesen Schlüssel ein. ')
    + `Netto und Steuer je Bestellung und Satz auf Cent gerundet; Brutto ${b.s} + Brutto ${b.g} ergibt je Bestellung den gezahlten Betrag.`);
  if (summe.unklar.length) {
    absatz('Nicht eindeutig zugeordnete Positionen (als Speise mit dem ermäßigten Satz gerechnet, bitte prüfen)',
      summe.unklar.map(u => `Nr. ${u.orderNum}: ${u.name} – ${u.grund}`).join('; ') + '.', '#9b2c2c');
  } else {
    absatz('Zuordnung', 'Alle Positionen sind eindeutig über die Speisekarte zugeordnet.');
  }
  if (summe.abweichungen.length) {
    absatz('Abweichungen', 'Gezahlter Betrag weicht von Positionen + Gebühren - Rabatt ab (aufgeteilt wurde der gezahlte Betrag): '
      + summe.abweichungen.map(a => `Nr. ${a.orderNum} (${a.totalFehlt ? 'Gesamtbetrag fehlt' : (a.betrag > 0 ? '+' : '') + eur(a.betrag)})`).join(', ') + '.', '#9b2c2c');
  }
}

// Monatsbericht (Buffer) + Umsatzsteuer-Seiten (Buffer) → ein PDF
async function anhaengen(monatsbericht, ustPdf) {
  const PdfLib = pdfLib();
  const ziel = await PdfLib.load(monatsbericht);
  const quelle = await PdfLib.load(ustPdf);
  const seiten = await ziel.copyPages(quelle, quelle.getPageIndices());
  seiten.forEach(p => ziel.addPage(p));
  return Buffer.from(await ziel.save());
}

// Nimmt alle Seiten im Querformat aus einem PDF. Gebraucht für Läden, deren Bericht schon eigene Umsatzsteuer-Seiten
// hat (Ahaus): Der Bericht selbst steht im Hochformat, nur die Umsatzsteuer-Seiten liegen quer.
async function querseitenEntfernen(pdf) {
  const doc = await pdfLib().load(pdf);
  let entfernt = 0;
  for (let i = doc.getPageCount() - 1; i >= 0; i--) {
    const { width, height } = doc.getPage(i).getSize();
    if (width > height) { doc.removePage(i); entfernt++; }
  }
  return { pdf: Buffer.from(await doc.save()), entfernt };
}

module.exports = { ustSeiten, bauen, zeichnen, anhaengen, querseitenEntfernen, monatsText, MONATE };
