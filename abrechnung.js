// ─── Abrechnung fuer Wochen- und Monatsbericht (ATAS) ────────────
// ATAS-Besonderheit (Abed, 02.11.2026): Ein offener Betrag wird nicht eingezogen,
// sondern in den Folgemonat uebertragen und dort von der Stripe-Auszahlung
// abgezogen (uebertragFuer in server.js).
//
// Die Grundrechnung kommt aus stripe-direkt.js: fuer alle Bestellungen ausser
// Direct Charges unveraendert, Direct-Bestellungen getrennt. Hier kommt nur der
// Uebertrag dazu, und zwar ausschliesslich auf den alten Teil, also auf das Geld,
// das ueber die FlueVate-Plattform laeuft. Direct-Umsatz liegt schon auf dem
// eigenen Stripe-Konto des Ladens und zaehlt weder zur Ueberweisung noch zum
// offenen Betrag.
//
// Ohne Direct-Bestellungen ist das Ergebnis centgenau das der frueheren
// berichtAbrechnung aus server.js (Vergleich in test/abrechnung.test.js).
//
// Bewusst eigene Datei ohne Express, Mongoose und Stripe: laeuft in npm test.

const stripeDirekt = require('./stripe-direkt');

// Ende des Uebertrags (Abed, 01.12.2026): Seit dem 01.12.2026 laufen die Online-Zahlungen
// auf dem eigenen Stripe-Konto des Ladens, FlueVate zahlt nichts mehr aus. Es gibt also
// keine Auszahlung mehr, von der ein offener Betrag abgezogen werden koennte. Was bis
// 30.11.2026 offen war, wird mit dem Guthaben auf dem alten Stripe-Konto verrechnet; ab
// Dezember 2026 wird ein offener Betrag per Rechnung und SEPA-Lastschrift eingezogen und
// nicht mehr uebertragen.
const UEBERTRAG_ENDE = new Date(2026, 11, 1);

// Provision statt Grundgebuehr (Abed, 01.12.2026, rueckwirkend ab 01.11.2026): ATAS zahlt
// keine feste Grundgebuehr mehr, sondern 10 % vom Umsatz aller Bestellungen (bar, Karte,
// Online auf altem und neuem Weg) ohne die Servicegebuehr, hoechstens 150 € im Monat. Die
// Servicegebuehr je Bestellung kommt wie bisher dazu. Der Oktober 2026 bleibt bei 150 €.
const PROVISION_AB   = new Date(2026, 10, 1);
const PROVISION_SATZ = 0.10;
const PROVISION_MAX  = 150;

// true: Der Zeitraum liegt am oder nach dem Stichtag. Monatsbericht: am Monatsersten
// entschieden. Tages-/Wochenbericht (mitFixkosten ist true/false): an der juengsten
// Bestellung, ohne Bestellungen am heutigen Tag.
function zeitraumAb(stichtag, orders, mitFixkosten, jetzt = new Date()) {
  if (mitFixkosten instanceof Date) return mitFixkosten >= stichtag;
  const zeiten = (orders || []).map(o => new Date(o.createdAt).getTime()).filter(Number.isFinite);
  return (zeiten.length ? Math.max(...zeiten) : jetzt.getTime()) >= stichtag.getTime();
}

// true: Der Zeitraum gehoert zur neuen Regel (Einzug per SEPA statt Uebertrag).
function einzugPerSepa(orders, mitFixkosten, jetzt = new Date()) {
  return zeitraumAb(UEBERTRAG_ENDE, orders, mitFixkosten, jetzt);
}

// 10 % vom Umsatz ohne Servicegebuehr, hoechstens PROVISION_MAX. In Cent gerechnet, damit
// die Rundung nicht an Gleitkommaresten haengt (halbe Cent runden auf).
// -> { basis, betrag, gedeckelt } in Euro. Im Wochenbericht ist es die Provision der Woche;
// die Monatsgrenze greift dort nur, wenn schon eine einzelne Woche sie erreicht.
function provisionFuer(orders, sv) {
  const cent = n => Math.round((Number(n) || 0) * 100);
  const basisCent = (orders || []).reduce((s, o) => s + Math.max(0, cent(o.total) - cent(o.serviceFee || sv)), 0);
  const roh = Math.round(basisCent * PROVISION_SATZ);
  const maxCent = cent(PROVISION_MAX);
  return { basis: basisCent / 100, betrag: Math.min(roh, maxCent) / 100, gedeckelt: roh > maxCent };
}

// mitFixkosten: erster Tag des Berichtsmonats (Date) oder true/false.
// fix: { sv, grund, domain } wie bei stripeDirekt.berichtAbrechnung.
// opts.provisionAb: Stichtag der Provision (Standard PROVISION_AB, null schaltet sie ab - nur fuer
// den Vergleich mit der frueheren Rechnung in den Tests). opts.jetzt: Uhr fuer Zeitraeume ohne Bestellung.
function berichtAbrechnungMitUebertrag(orders, mitFixkosten, uebertrag = 0, fix, opts = {}) {
  const provisionAb  = opts.provisionAb === undefined ? PROVISION_AB : opts.provisionAb;
  const mitProvision = !!provisionAb && zeitraumAb(provisionAb, orders, mitFixkosten, opts.jetzt);
  // Mit Provision gibt es keine Grundgebuehr mehr; alles andere rechnet stripe-direkt.js wie bisher
  const a = stripeDirekt.berichtAbrechnung(orders, mitFixkosten, mitProvision ? { ...fix, grund: 0 } : fix);
  if (mitProvision) {
    // Basis sind alle Bestellungen des Zeitraums, auch die auf dem eigenen Stripe-Konto des Ladens
    const p = provisionFuer(orders, fix.sv);
    a.provision     = p.betrag;
    a.provBasis     = p.basis;
    a.provGedeckelt = p.gedeckelt;
    a.fluevate  += p.betrag;
    a.gebuehren += p.betrag;
    a.bleibt    -= p.betrag;
  }
  a.uebertrag = uebertrag;
  a.uebertragMonat = mitFixkosten instanceof Date
    ? new Date(mitFixkosten.getFullYear(), mitFixkosten.getMonth() - 1, 1).toLocaleDateString('de-DE', { month: 'long' }) : 'Vormonat';
  // Wie bisher, nur der Uebertrag kommt hinzu (umsatzOnline, stripeGeb und fluevate
  // enthalten keine Direct-Bestellungen)
  const rest  = Math.round((a.umsatzOnline - a.stripeGeb - a.fluevate - a.uebertrag) * 100) / 100;
  a.ueberweisung = Math.max(0, rest);
  a.offen        = Math.max(0, -rest);
  a.offenPerSepa = einzugPerSepa(orders, mitFixkosten, opts.jetzt);
  return a;
}

module.exports = { berichtAbrechnungMitUebertrag, einzugPerSepa, provisionFuer, UEBERTRAG_ENDE, PROVISION_AB, PROVISION_SATZ, PROVISION_MAX };
