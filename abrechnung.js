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
  return a;
}

module.exports = { berichtAbrechnungMitUebertrag };
