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

// true: Der Zeitraum gehoert zur neuen Regel (Einzug per SEPA statt Uebertrag).
// Monatsbericht: am Monatsersten entschieden. Tages-/Wochenbericht (mitFixkosten ist
// true/false): an der juengsten Bestellung, ohne Bestellungen am heutigen Tag.
function einzugPerSepa(orders, mitFixkosten, jetzt = new Date()) {
  if (mitFixkosten instanceof Date) return mitFixkosten >= UEBERTRAG_ENDE;
  const zeiten = (orders || []).map(o => new Date(o.createdAt).getTime()).filter(Number.isFinite);
  return (zeiten.length ? Math.max(...zeiten) : jetzt.getTime()) >= UEBERTRAG_ENDE.getTime();
}

// mitFixkosten: erster Tag des Berichtsmonats (Date) oder true/false.
// fix: { sv, grund, domain } wie bei stripeDirekt.berichtAbrechnung.
function berichtAbrechnungMitUebertrag(orders, mitFixkosten, uebertrag = 0, fix) {
  const a = stripeDirekt.berichtAbrechnung(orders, mitFixkosten, fix);
  a.uebertrag = uebertrag;
  a.uebertragMonat = mitFixkosten instanceof Date
    ? new Date(mitFixkosten.getFullYear(), mitFixkosten.getMonth() - 1, 1).toLocaleDateString('de-DE', { month: 'long' }) : 'Vormonat';
  // Wie bisher, nur der Uebertrag kommt hinzu (umsatzOnline, stripeGeb und fluevate
  // enthalten keine Direct-Bestellungen)
  const rest  = Math.round((a.umsatzOnline - a.stripeGeb - a.fluevate - a.uebertrag) * 100) / 100;
  a.ueberweisung = Math.max(0, rest);
  a.offen        = Math.max(0, -rest);
  a.offenPerSepa = einzugPerSepa(orders, mitFixkosten);
  return a;
}

module.exports = { berichtAbrechnungMitUebertrag, einzugPerSepa, UEBERTRAG_ENDE };
