// Abrechnung fuer Wochen- und Monatsbericht (abrechnung.js).
// Laeuft ohne Datenbank und ohne .env: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const A      = require('../abrechnung');

const FIX_MONAT = { sv: 0.99, grund: 150, domain: 0 };
const bar    = (total, extra = {}) => ({ payment: 'bar', total, serviceFee: 0.99, ...extra });
const online = (total, extra = {}) => ({ payment: 'stripe', paymentStatus: 'paid', total, serviceFee: 0.99, ...extra });
const direkt = (total, gebuehrCent) => online(total, { stripeAccount: 'acct_laden', stripeGebuehrCent: gebuehrCent });
const VERBOTEN = /Überweisung an Sie|Überweisung an den Laden|Offener Betrag|eingezogen oder ist an FlueVate/;
const alleTexte = a => [A.abrechnungMailZeilen(a), A.abrechnungOwnerText(a), A.bleibtErklaerung(a),
  A.svcRechnungText(a), ...Object.values(A.einzug(a))].join('\n');

test('nur bar: Grundgebuehr + Servicegebuehr per Rechnung (Nordkirchen November)', () => {
  const orders = Array.from({ length: 31 }, () => bar(10));
  orders[0] = bar(996.19 - 300);   // Umsatz wie im November: 996,19 €
  const a = A.berichtAbrechnung(orders, FIX_MONAT);
  assert.equal(a.n, 31);
  assert.equal(a.brutto, 996.19);
  assert.equal(a.umsatzLaden, 996.19);
  assert.equal(a.nAlt, 0);
  assert.equal(a.nDirekt, 0);
  assert.equal(a.svc, 30.69);
  assert.equal(a.svcRechnung, 30.69);
  assert.equal(a.perRechnung, 180.69);
  assert.equal(a.fluevate, 180.69);
  assert.equal(a.stripeGeb, 0);
  assert.equal(a.bleibt, 815.5);
  assert.equal(A.svcRechnungText(a), 'Servicegebühr  (31 × 0,99 €)');
  assert.equal(A.bleibtErklaerung(a), 'Kasse 996,19 € – Rechnung FlueVate 180,69 €');
});

test('Wochenbericht: ohne Grundgebuehr und Domain', () => {
  const a = A.berichtAbrechnung([bar(20), bar(30)], { sv: 0.99 });
  assert.equal(a.grund, 0);
  assert.equal(a.perRechnung, 1.98);
  assert.equal(a.bleibt, 48.02);
});

test('gemischt, alter Weg: Stripe behaelt nur Servicegebuehr + Pauschale der Online-Bestellungen', () => {
  // Online 40,00 €: Pauschale 0,60 + 0,25 = 0,85 €; Online 25,99 €: 0,38985 + 0,25 = 0,64 €
  const orders = [bar(30), bar(12.5), online(40), online(25.99)];
  const a = A.berichtAbrechnung(orders, FIX_MONAT);
  assert.equal(a.nLaden, 2);
  assert.equal(a.nAlt, 2);
  assert.equal(a.umsatzLaden, 42.5);
  assert.equal(a.umsatzAlt, 65.99);
  assert.equal(a.brutto, 108.49);
  assert.equal(a.svcAlt, 1.98);
  assert.equal(a.stripeGebAlt, 1.49);
  assert.equal(a.auszahlungStripe, 62.52);             // 65,99 − 1,98 − 1,49
  assert.equal(a.svcRechnung, 1.98);                    // nur die Barbestellungen
  assert.equal(a.perRechnung, 151.98);                  // 150 + 2 × 0,99
  // Schlusszeile unveraendert gegenueber der alten Rechnung: Umsatz − alle Gebuehren
  assert.equal(a.bleibt, Math.round((108.49 - 150 - 4 * 0.99 - 1.49) * 100) / 100);
  // und gleich Kasse + Auszahlung − Rechnung
  assert.equal(a.bleibt, Math.round((a.umsatzLaden + a.auszahlungStripe - a.perRechnung) * 100) / 100);
  assert.equal(A.svcRechnungText(a), 'Servicegebühr Bar / EC-Karte  (2 × 0,99 €)');
  assert.match(A.bleibtErklaerung(a), /^Kasse 42,50 € \+ von Stripe ausgezahlt 62,52 € – Rechnung FlueVate 151,98 €$/);
  assert.match(A.abrechnungMailZeilen(a), /Von Stripe an Sie ausgezahlt/);
});

test('Pauschale wie appFee im Checkout (Cent)', () => {
  for (const total of [9.99, 17.49, 33.33, 100, 0.5]) {
    const appFeeOhneSvc = Math.round((total * 0.015 + 0.25) * 100);
    assert.equal(A.stripePauschaleCent({ total }), appFeeOhneSvc);
  }
});

test('mit Direktzahlung: echte Stripe-Gebuehr, Servicegebuehr per Rechnung', () => {
  const orders = [bar(20), online(30), direkt(50, 100), direkt(10, null)];
  const a = A.berichtAbrechnung(orders, FIX_MONAT);
  assert.equal(a.nAlt, 1);
  assert.equal(a.nDirekt, 2);
  assert.equal(a.nOnline, 3);
  assert.equal(a.umsatzDirekt, 60);
  assert.equal(a.umsatzOnline, 90);
  assert.equal(a.stripeGebDirekt, 1);                   // nur gespeicherte Werte
  assert.equal(a.nStripeGebUnbekannt, 1);
  assert.equal(a.verbleibtDirekt, 59);
  assert.equal(a.svcAlt, 0.99);
  assert.equal(a.svcDirekt, 1.98);
  assert.equal(a.nRechnung, 3);                         // bar + zwei Direktzahlungen
  assert.equal(a.svcRechnung, 2.97);
  assert.equal(a.perRechnung, 152.97);
  assert.equal(a.auszahlungStripe, Math.round((30 - 0.99 - 0.7) * 100) / 100);
  assert.equal(a.bleibt, Math.round((a.umsatzLaden + a.auszahlungStripe + a.verbleibtDirekt - a.perRechnung) * 100) / 100);
  assert.equal(a.bleibt, Math.round((110 - a.fluevate - a.stripeGeb) * 100) / 100);
  assert.equal(A.svcRechnungText(a), 'Servicegebühr Bar / EC-Karte und Ihr Stripe-Konto  (3 × 0,99 €)');
  assert.match(A.stripeDirektGebText(a), /1 von 2 Zahlungen noch ohne Betrag/);
  assert.match(A.bleibtErklaerung(a), /\+ Stripe-Konto 59,00 €/);
});

test('nur Direktzahlung: kein Block fuer den alten Weg, alle Servicegebuehren per Rechnung', () => {
  const a = A.berichtAbrechnung([direkt(40, 85)], { sv: 0.99 });
  assert.equal(a.nAlt, 0);
  assert.equal(a.svcRechnung, 0.99);
  assert.equal(A.svcRechnungText(a), 'Servicegebühr  (1 × 0,99 €)');
  assert.doesNotMatch(A.abrechnungMailZeilen(a), /Von Stripe an Sie ausgezahlt/);
});

test('ohne SEPA-Mandat (Nordkirchen): nirgends SEPA oder Lastschrift', () => {
  for (const orders of [[bar(10)], [bar(10), online(20)], [bar(10), online(20), direkt(30, 70)]]) {
    const a = A.berichtAbrechnung(orders, { ...FIX_MONAT, perSepa: false });
    const t = alleTexte(a);
    assert.doesNotMatch(t, /SEPA|Lastschrift/);
    assert.doesNotMatch(t, VERBOTEN);
    assert.equal(A.einzug(a).block, 'GEBÜHREN FLUEVATE – PER RECHNUNG');
    assert.equal(A.einzug(a).summe, 'Wird per Rechnung berechnet');
    assert.match(A.bleibtErklaerung(a), /– Rechnung FlueVate /);
  }
});

test('mit SEPA-Mandat (Klone): Wortlaut per Rechnung und SEPA-Lastschrift, Betraege gleich', () => {
  const orders = [bar(10), online(20)];
  const ohne = A.berichtAbrechnung(orders, { ...FIX_MONAT, perSepa: false });
  const mit  = A.berichtAbrechnung(orders, { ...FIX_MONAT, perSepa: true });
  assert.equal(A.einzug(mit).block, 'GEBÜHREN FLUEVATE – PER RECHNUNG UND SEPA-LASTSCHRIFT');
  assert.equal(A.einzug(mit).summe, 'Wird per Rechnung und SEPA-Lastschrift eingezogen');
  assert.match(A.bleibtErklaerung(mit), /– Lastschrift FlueVate /);
  assert.match(A.abrechnungMailZeilen(mit), /per Rechnung und SEPA-Lastschrift/);
  assert.match(A.abrechnungOwnerText(mit), /Per Rechnung und SEPA-Lastschrift einziehen/);
  assert.doesNotMatch(alleTexte(mit), VERBOTEN);
  for (const k of Object.keys(ohne)) if (k !== 'perSepa') assert.equal(mit[k], ohne[k], k);
  // ohne Angabe: kein SEPA
  assert.equal(A.berichtAbrechnung(orders, FIX_MONAT).perSepa, false);
});

test('Bestellung ohne eigene Servicegebuehr zaehlt mit der Standardgebuehr (wie bisher)', () => {
  const a = A.berichtAbrechnung([{ payment: 'bar', total: 10 }], { sv: 0.99 });
  assert.equal(a.svc, 0.99);
});
