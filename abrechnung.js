// ─── Abrechnung fuer Wochen- und Monatsbericht ───────────────────
// Reine Rechnung ohne Datenbank und ohne .env; Tests: test/abrechnung.test.js.
// Die Festwerte (Servicegebuehr, Grundgebuehr, Domain) kommen als Parameter aus server.js.
//
// Berichtigt am 01.12.2026: Bisher zog die Zeile "Ueberweisung an Sie" vom Online-Umsatz
// auch Grundgebuehr, Domain und die Servicegebuehr der Barbestellungen ab. Stripe behaelt
// je Online-Zahlung im alten Weg (Destination Charge, application_fee_amount im Checkout)
// aber nur die Servicegebuehr dieser Bestellung und die Stripe-Pauschale (1,5 % + 0,25 €)
// ein. Alles andere berechnet FlueVate per Rechnung - je nach Laden mit SEPA-Lastschrift
// (fix.perSepa = true, Laden hat ein Mandat) oder ohne (false, z. B. Nordkirchen: kein
// Mandat, dort wird nichts eingezogen). Der Schalter aendert nur die Texte, nie die Betraege.
//
// Drei Zahlungswege:
//   - Bar / EC-Karte (alles, was nicht payment 'stripe' ist): liegt in der Kasse des Ladens.
//   - Online, alter Weg (payment 'stripe' ohne stripeAccount): Stripe behaelt Servicegebuehr
//     + Pauschale ein und zahlt den Rest an den Laden aus.
//   - Online, Direktzahlung (payment 'stripe' mit stripeAccount, Vorbild Amoura/Ahaus): Das
//     Geld liegt auf dem eigenen Stripe-Konto des Ladens, Stripe zieht dort seine echte
//     Gebuehr ab (gespeichert in stripeGebuehrCent, nichts geschaetzt). Die Servicegebuehr
//     geht per Rechnung. In diesem Repo gibt es den Weg noch nicht.
//
// "Ihnen bleiben" ist wie bisher Umsatz minus alle Gebuehren; aufgeschluesselt:
//   Kasse + von Stripe ausgezahlt + Stripe-Konto - Rechnung FlueVate.
'use strict';

const cent = eur => {
  const n = Number(eur);
  return Number.isFinite(n) ? Math.round(Number((n * 100).toFixed(6))) : 0;
};
const euro = c => c / 100;
const fmt = n => (Number(n) || 0).toFixed(2).replace('.', ',') + ' €';

const istDirektBestellung = o => !!o && o.payment === 'stripe' && !!o.stripeAccount;
const istAlterOnlineWeg   = o => !!o && o.payment === 'stripe' && !o.stripeAccount;

// Die Pauschale, die der Checkout je Online-Zahlung einbehaelt (1,5 % + 0,25 €), in Cent -
// genau wie appFee im Checkout: Math.round((total * 0.015 + 0.25) * 100).
const stripePauschaleCent = o => Math.round(((Number(o.total) || 0) * 0.015 + 0.25) * 100);

// fix: { sv, grund, domain, perSepa } - Standard-Servicegebuehr (gilt, wenn eine Bestellung
// keine eigene traegt, wie bisher), Grundgebuehr und Domain (nur im Monatsbericht, im
// Wochenbericht 0), Einzug per SEPA-Lastschrift ja/nein (nur fuer die Texte).
function berichtAbrechnung(orders, fix = {}) {
  const sv = fix.sv != null ? fix.sv : 0.99;
  const liste = Array.isArray(orders) ? orders : [];
  const svcCent = o => cent(o.serviceFee || sv);
  const summe = (l, f) => l.reduce((s, o) => s + f(o), 0);

  const laden  = liste.filter(o => !o || o.payment !== 'stripe');
  const alt    = liste.filter(istAlterOnlineWeg);
  const direkt = liste.filter(istDirektBestellung);
  const bekannt = direkt.filter(o => Number.isInteger(o.stripeGebuehrCent) && o.stripeGebuehrCent >= 0);

  const c = {
    laden: summe(laden, o => cent(o.total)),
    alt: summe(alt, o => cent(o.total)),
    direkt: summe(direkt, o => cent(o.total)),
    svc: summe(liste, svcCent),
    svcAlt: summe(alt, svcCent),
    svcDirekt: summe(direkt, svcCent),
    stripeAlt: summe(alt, stripePauschaleCent),
    stripeDirekt: summe(bekannt, o => o.stripeGebuehrCent),
    grund: cent(fix.grund || 0),
    domain: cent(fix.domain || 0),
  };
  const brutto      = c.laden + c.alt + c.direkt;
  const auszahlung  = c.alt - c.svcAlt - c.stripeAlt;            // von Stripe an den Laden (alter Weg)
  const verbleibt   = c.direkt - c.stripeDirekt;                  // auf dem eigenen Stripe-Konto
  const svcRech     = c.svc - c.svcAlt;                           // Bar/EC + Direktzahlung
  const perRechnung = c.grund + c.domain + svcRech;               // berechnet FlueVate per Rechnung
  const fluevate    = c.grund + c.domain + c.svc;
  const stripeGeb   = c.stripeAlt + c.stripeDirekt;
  const bleibt      = brutto - fluevate - stripeGeb;

  return {
    n: liste.length, nLaden: laden.length, nOnline: alt.length + direkt.length,
    nAlt: alt.length, nDirekt: direkt.length, nRechnung: liste.length - alt.length,
    nStripeGebUnbekannt: direkt.length - bekannt.length,
    sv, perSepa: !!fix.perSepa,
    umsatzLaden: euro(c.laden), umsatzAlt: euro(c.alt), umsatzDirekt: euro(c.direkt),
    umsatzOnline: euro(c.alt + c.direkt), brutto: euro(brutto),
    svc: euro(c.svc), svcAlt: euro(c.svcAlt), svcDirekt: euro(c.svcDirekt), svcRechnung: euro(svcRech),
    stripeGebAlt: euro(c.stripeAlt), stripeGebDirekt: euro(c.stripeDirekt), stripeGeb: euro(stripeGeb),
    auszahlungStripe: euro(auszahlung), verbleibtDirekt: euro(verbleibt),
    grund: euro(c.grund), domain: euro(c.domain),
    perRechnung: euro(perRechnung), fluevate: euro(fluevate), gebuehren: euro(fluevate + stripeGeb),
    bleibt: euro(bleibt),
  };
}

// ─── Texte (PDF und Mails) ───────────────────────────────────────
// Wortlaut des Einzugswegs. Ohne Mandat (perSepa false) steht nirgends SEPA oder Lastschrift.
function einzug(a) {
  return a.perSepa ? {
    block: 'GEBÜHREN FLUEVATE – PER RECHNUNG UND SEPA-LASTSCHRIFT',
    summe: 'Wird per Rechnung und SEPA-Lastschrift eingezogen',
    kurz: 'Lastschrift FlueVate',
    mail: 'Gebühren FlueVate per Rechnung und SEPA-Lastschrift',
    owner: 'Per Rechnung und SEPA-Lastschrift einziehen',
  } : {
    block: 'GEBÜHREN FLUEVATE – PER RECHNUNG',
    summe: 'Wird per Rechnung berechnet',
    kurz: 'Rechnung FlueVate',
    mail: 'Gebühren FlueVate per Rechnung',
    owner: 'Per Rechnung berechnen',
  };
}

// "41 × 0,99 €", solange jede Bestellung die Standardgebuehr traegt, sonst nur die Anzahl
function svcText(n, betrag, sv) {
  return Math.abs(betrag - n * sv) < 0.005 ? `${n} × ${fmt(sv)}` : `${n} Bestellungen`;
}

// Bezeichnung der Servicegebuehr im Rechnungs-Block: nur die Bestellungen, deren Gebuehr
// nicht schon Stripe einbehalten hat
function svcRechnungText(a) {
  const wer = a.nAlt ? (a.nDirekt ? 'Bar / EC-Karte und Ihr Stripe-Konto' : 'Bar / EC-Karte') : '';
  return `Servicegebühr${wer ? ' ' + wer : ''}  (${svcText(a.nRechnung, a.svcRechnung, a.sv)})`;
}

function stripeDirektGebText(a) {
  return a.nStripeGebUnbekannt
    ? `Stripe-Gebühr  (${a.nStripeGebUnbekannt} von ${a.nDirekt} Zahlungen noch ohne Betrag von Stripe)`
    : 'Stripe-Gebühr  (laut Stripe)';
}

// Die kleine Zeile unter "Ihnen bleiben": wie sich der Betrag zusammensetzt
function bleibtErklaerung(a) {
  return `Kasse ${fmt(a.umsatzLaden)}`
    + (a.nAlt ? ` + von Stripe ausgezahlt ${fmt(a.auszahlungStripe)}` : '')
    + (a.nDirekt ? ` + Stripe-Konto ${fmt(a.verbleibtDirekt)}` : '')
    + ` – ${einzug(a).kurz} ${fmt(a.perRechnung)}`;
}

// Tabellenzeilen fuer die Mails an Laden und Inhaber
function abrechnungMailZeilen(a) {
  const td = 'style="padding:8px"', tdr = 'style="padding:8px;text-align:right"';
  const teile = [a.grund && 'Grundgebühr', a.domain && 'Domain', `Servicegebühr ${a.nRechnung} Bestellungen`].filter(Boolean).join(', ');
  const zeilen = [[`Gesamtumsatz (Brutto)`, fmt(a.brutto)]];
  if (a.nAlt) zeilen.push([`<b>Von Stripe an Sie ausgezahlt</b> (Online-Umsatz ${fmt(a.umsatzAlt)} abzüglich bereits einbehaltener Servicegebühr ${fmt(a.svcAlt)} und Stripe-Gebühr ${fmt(a.stripeGebAlt)})`, `<b>${fmt(a.auszahlungStripe)}</b>`]);
  if (a.nDirekt) zeilen.push([`Verbleibt auf Ihrem Stripe-Konto (Online-Umsatz ${fmt(a.umsatzDirekt)} abzüglich Stripe-Gebühr)`, fmt(a.verbleibtDirekt)]);
  zeilen.push([`<b>${einzug(a).mail}</b> (${teile})`, `<b>${fmt(a.perRechnung)}</b>`]);
  zeilen.push([`Bar / EC-Karte in Ihrer Kasse`, fmt(a.umsatzLaden)]);
  return zeilen.map(([t, w], i) => `<tr${i % 2 ? ' style="background:#f5f5f5"' : ''}><td ${td}>${t}</td><td ${tdr}>${w}</td></tr>`).join('')
    + `<tr style="background:#e8f5e9"><td style="padding:10px;font-weight:bold;color:#2e7d32;font-size:15px">Ihnen bleiben nach allen Gebühren</td><td style="padding:10px;text-align:right;font-weight:bold;color:#2e7d32;font-size:15px">${fmt(a.bleibt)}</td></tr>`;
}

// Fliesstext fuer die Mail an OWNER_EMAIL
function abrechnungOwnerText(a) {
  const teile = [a.grund && `Grundgebühr ${fmt(a.grund)}`, a.domain && `Domain ${fmt(a.domain)}`,
    `Servicegebühr ${fmt(a.svcRechnung)} (${a.nRechnung} Bestellungen)`].filter(Boolean).join(', ');
  return `<b>${einzug(a).owner}:</b> ${fmt(a.perRechnung)} (${teile})`
    + (a.nAlt ? `<br><b>Von Stripe einbehalten:</b> Servicegebühr ${fmt(a.svcAlt)} (${a.nAlt} Online-Zahlungen), Stripe-Gebühr ${fmt(a.stripeGebAlt)}; an den Laden ausgezahlt ${fmt(a.auszahlungStripe)}` : '')
    + (a.nDirekt ? `<br><b>Direktzahlung (Stripe-Konto des Ladens):</b> ${a.nDirekt} Zahlungen, ${fmt(a.umsatzDirekt)}, Stripe-Gebühr ${fmt(a.stripeGebDirekt)}`
      + (a.nStripeGebUnbekannt ? ` (${a.nStripeGebUnbekannt} noch ohne Betrag)` : '') : '')
    + `<br><b>Gebühren FlueVate gesamt:</b> ${fmt(a.fluevate)}`;
}

module.exports = {
  berichtAbrechnung, istDirektBestellung, istAlterOnlineWeg, stripePauschaleCent,
  einzug, svcText, svcRechnungText, stripeDirektGebText, bleibtErklaerung,
  abrechnungMailZeilen, abrechnungOwnerText, fmt,
};
