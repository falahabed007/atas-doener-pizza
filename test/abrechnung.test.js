// Abrechnung fuer Wochen- und Monatsbericht mit Uebertrag (abrechnung.js).
// Laeuft ohne Datenbank und ohne .env: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const { berichtAbrechnungMitUebertrag, einzugPerSepa, provisionFuer, UEBERTRAG_ENDE, PROVISION_AB } = require('../abrechnung');

// ─── Wortgleiche Kopie der Rechnung aus server.js vor Direct Charges (Stand 4009645) ──
// Die Konstanten kommen als Parameter, damit sich auch andere Werte pruefen lassen.
function alteAbrechnungMit(PDF_SV, PDF_BASE, PDF_DOMAIN) {
const stripePauschale = o => Math.round(((o.total || 0) * 0.015 + 0.25) * 100) / 100;
// ATAS: Ein offener Betrag wird nicht eingezogen, sondern in den Folgemonat uebertragen und dort von der Stripe-
// Auszahlung abgezogen (Abed, 02.11.2026). mitFixkosten = erster Tag des Berichtsmonats (oder true/false).
function berichtAbrechnung(orders, mitFixkosten, uebertrag = 0) {
  const summe  = (liste, f) => Math.round(liste.reduce((s, o) => s + f(o), 0) * 100) / 100;
  const online = orders.filter(o => o.payment === 'stripe');
  const laden  = orders.filter(o => o.payment !== 'stripe');
  const a = {
    n: orders.length, nOnline: online.length, nLaden: laden.length,
    umsatzOnline: summe(online, o => o.total || 0), umsatzLaden: summe(laden, o => o.total || 0),
    svc: summe(orders, o => o.serviceFee || PDF_SV), stripeGeb: summe(online, stripePauschale),
    grund: mitFixkosten ? PDF_BASE : 0, domain: mitFixkosten ? PDF_DOMAIN : 0,
  };
  a.brutto    = a.umsatzOnline + a.umsatzLaden;
  a.fluevate  = a.grund + a.domain + a.svc;
  a.gebuehren = a.fluevate + a.stripeGeb;
  a.bleibt    = a.brutto - a.gebuehren;
  a.uebertrag = uebertrag;
  a.uebertragMonat = mitFixkosten instanceof Date
    ? new Date(mitFixkosten.getFullYear(), mitFixkosten.getMonth() - 1, 1).toLocaleDateString('de-DE', { month: 'long' }) : 'Vormonat';
  const rest  = Math.round((a.umsatzOnline - a.stripeGeb - a.fluevate - a.uebertrag) * 100) / 100;
  a.ueberweisung = Math.max(0, rest);
  a.offen        = Math.max(0, -rest);
  return a;
}
return berichtAbrechnung;
}

// Werte wie in server.js (PDF_SV, PDF_BASE, PDF_DOMAIN)
const ATAS = { sv: 0.99, grund: 150, domain: 0 };
const alt  = alteAbrechnungMit(ATAS.sv, ATAS.grund, ATAS.domain);
// offenPerSepa ist seit dem 01.12.2026 neu und betrifft nur den Wortlaut im Bericht, nicht die Rechnung.
// Die alte Rechnung kannte das Feld nicht, darum wird es fuer den Vergleich abgenommen und unten eigens geprueft.
const neu  = (orders, fix, uebertrag) => {
  // provisionAb: null = ohne die Provision vom 01.11.2026; die hat unten eigene Tests
  const { offenPerSepa, ...a } = berichtAbrechnungMitUebertrag(orders, fix, uebertrag, ATAS, { provisionAb: null });
  return a;
};

// Deterministischer Zufall, damit ein Fehlschlag reproduzierbar ist
function zufall(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function bestellungen(r, n, { direktAnteil = 0 } = {}) {
  const arten = ['bar', 'stripe', 'paypal', 'karte'];
  return Array.from({ length: n }, () => {
    const payment = arten[Math.floor(r() * arten.length)];
    const o = { payment, total: Math.round((5 + r() * 80) * 100) / 100 };
    if (r() < 0.1) o.serviceFee = 0;           // 0 faellt wie bisher auf 0,99 zurueck
    else if (r() < 0.8) o.serviceFee = 0.99;
    if (r() < 0.05) delete o.total;
    if (payment === 'stripe' && r() < direktAnteil) {
      o.stripeAccount = 'acct_direkt';
      if (r() < 0.7) o.stripeGebuehrCent = Math.round((o.total || 0) * 1.5 + 25);
    }
    return o;
  });
}
const betrag = r => Math.round(r() * 40000) / 100;   // 0,00 bis 400,00 €

// Fixkosten-Angaben, wie server.js sie uebergibt: Wochenbericht false, Monatsbericht der Monatserste
const FIXKOSTEN = [false, true, new Date(2026, 10, 1), new Date(2026, 0, 1), new Date(2026, 9, 1)];

// ─── Ohne Direct-Bestellungen: centgenau wie bisher ─────────────

test('ohne Direct: identisch mit der alten Rechnung (600 Zufallsmonate, mit und ohne Uebertrag)', () => {
  const r = zufall(2026);
  for (let i = 0; i < 600; i++) {
    const orders = bestellungen(r, Math.floor(r() * 150));
    for (const fix of FIXKOSTEN) {
      for (const uebertrag of [undefined, 0, betrag(r), 0.01, 1234.56]) {
        const n = neu(orders, fix, uebertrag);
        const a = alt(orders, fix, uebertrag);
        assert.equal(n.nDirekt, 0);
        delete n.nDirekt;
        assert.deepEqual(n, a);   // strikt: gleiche Felder, gleiche Gleitkommawerte, gleicher Monatsname
      }
    }
  }
});

test('ohne Direct: leerer Zeitraum wie bisher', () => {
  for (const fix of FIXKOSTEN) {
    for (const uebertrag of [0, 42.5]) {
      const n = neu([], fix, uebertrag);
      delete n.nDirekt;
      assert.deepEqual(n, alt([], fix, uebertrag));
    }
  }
});

test('ohne Direct: auch mit anderen Konstanten (Domain gesetzt) identisch', () => {
  const fixAnders = { sv: 0.99, grund: 150, domain: 20 };
  const altAnders = alteAbrechnungMit(0.99, 150, 20);
  const r = zufall(11);
  for (let i = 0; i < 200; i++) {
    const orders = bestellungen(r, Math.floor(r() * 80));
    const u = betrag(r);
    const { offenPerSepa: _neu, ...n } = berichtAbrechnungMitUebertrag(orders, new Date(2026, 11, 1), u, fixAnders, { provisionAb: null });
    delete n.nDirekt;
    assert.deepEqual(n, altAnders(orders, new Date(2026, 11, 1), u));
  }
});

// Nachbau von uebertragFuer aus server.js: jeder Monat traegt seinen offenen Betrag weiter
function kette(rechnung, monate) {
  let uebertrag = 0;
  const ergebnisse = [];
  monate.forEach(({ orders, start }) => {
    const a = rechnung(orders, start, uebertrag);
    ergebnisse.push(a);
    uebertrag = a.offen;
  });
  return ergebnisse;
}
function monatsfolge(r, anzahl, opts) {
  return Array.from({ length: anzahl }, (_, i) => ({
    start: new Date(2026, 9 + i, 1),
    // wenig Online-Umsatz, damit offene Betraege und Uebertraege wirklich vorkommen
    orders: bestellungen(r, Math.floor(r() * 60), opts),
  }));
}

test('ohne Direct: Uebertragskette ueber 8 Monate wie bisher (200 Folgen)', () => {
  const r = zufall(99);
  let mitUebertrag = 0;
  for (let i = 0; i < 200; i++) {
    const monate = monatsfolge(r, 8);
    const n = kette(neu, monate), a = kette(alt, monate);
    n.forEach((x, k) => {
      assert.equal(x.nDirekt, 0);
      delete x.nDirekt;
      assert.deepEqual(x, a[k], `Folge ${i}, Monat ${k}`);
      if (x.uebertrag) mitUebertrag++;
    });
  }
  assert.ok(mitUebertrag > 100, 'die Folgen muessen echte Uebertraege enthalten');
});

// ─── Gemischte Monate (alt + direkt) ────────────────────────────

test('gemischt: alter Teil rechnet wie die alte Rechnung nur ueber die alten Bestellungen', () => {
  const r = zufall(7);
  for (let i = 0; i < 400; i++) {
    const orders = bestellungen(r, 1 + Math.floor(r() * 120), { direktAnteil: 0.6 });
    const direkt = orders.filter(o => o.stripeAccount);
    const rest   = orders.filter(o => !o.stripeAccount);
    for (const fix of FIXKOSTEN) {
      const u = r() < 0.5 ? 0 : betrag(r);
      const n = neu(orders, fix, u);
      const a = alt(rest, fix, u);
      for (const k of ['n', 'nOnline', 'nLaden', 'umsatzOnline', 'umsatzLaden', 'svc', 'stripeGeb', 'grund', 'domain',
                       'fluevate', 'gebuehren', 'uebertrag', 'uebertragMonat', 'ueberweisung', 'offen']) {
        assert.equal(n[k], a[k], k);
      }
      assert.equal(n.nDirekt, direkt.length);
      if (!direkt.length) continue;
      const cent = x => Math.round(x * 100);
      assert.equal(cent(n.umsatzDirekt), cent(direkt.reduce((s, o) => s + (o.total || 0), 0)));
      assert.equal(cent(n.svcDirekt), cent(direkt.reduce((s, o) => s + (o.serviceFee || 0.99), 0)));
      const bekannt = direkt.filter(o => o.stripeGebuehrCent !== undefined);
      assert.equal(cent(n.stripeGebDirekt), bekannt.reduce((s, o) => s + o.stripeGebuehrCent, 0));
      assert.equal(n.nStripeGebUnbekannt, direkt.length - bekannt.length);
      assert.equal(cent(n.brutto), cent(a.brutto) + cent(n.umsatzDirekt));
      assert.equal(cent(n.bleibt), cent(a.bleibt) + cent(n.umsatzDirekt) - cent(n.stripeGebDirekt) - cent(n.svcDirekt));
    }
  }
});

test('gemischt: Direct-Bestellungen aendern Ueberweisung und offenen Betrag nie', () => {
  const r = zufall(5);
  for (let i = 0; i < 300; i++) {
    const orders = bestellungen(r, 1 + Math.floor(r() * 100), { direktAnteil: 0.7 });
    const ohneDirekt = orders.filter(o => !o.stripeAccount);
    const u = betrag(r);
    const mit = neu(orders, new Date(2026, 11, 1), u), ohne = neu(ohneDirekt, new Date(2026, 11, 1), u);
    assert.equal(mit.ueberweisung, ohne.ueberweisung);
    assert.equal(mit.offen, ohne.offen);
  }
});

test('gemischt: der Uebertrag aendert den Direct-Teil nicht', () => {
  const r = zufall(13);
  for (let i = 0; i < 200; i++) {
    const orders = bestellungen(r, 1 + Math.floor(r() * 100), { direktAnteil: 0.7 });
    const a0 = neu(orders, new Date(2026, 11, 1), 0), a1 = neu(orders, new Date(2026, 11, 1), betrag(r) + 0.01);
    for (const k of ['nDirekt', 'umsatzDirekt', 'svcDirekt', 'stripeGebDirekt', 'nStripeGebUnbekannt', 'verbleibtDirekt', 'brutto', 'bleibt']) {
      assert.equal(a1[k], a0[k], k);
    }
  }
});

test('gemischt: Uebertragskette laeuft nur ueber das Plattform-Geld', () => {
  const r = zufall(21);
  for (let i = 0; i < 150; i++) {
    const monate = monatsfolge(r, 8, { direktAnteil: 0.5 });
    const n = kette(neu, monate);
    const a = kette(alt, monate.map(m => ({ ...m, orders: m.orders.filter(o => !o.stripeAccount) })));
    n.forEach((x, k) => {
      for (const f of ['uebertrag', 'ueberweisung', 'offen', 'fluevate', 'stripeGeb', 'umsatzOnline']) {
        assert.equal(x[f], a[k][f], `Folge ${i}, Monat ${k}, ${f}`);
      }
    });
  }
});

test('Beispiel von Hand: Monat mit Uebertrag, alten und Direct-Bestellungen', () => {
  const orders = [
    { payment: 'bar',    total: 20.99, serviceFee: 0.99 },
    { payment: 'stripe', total: 30.99, serviceFee: 0.99 },                                   // alt
    { payment: 'stripe', total: 40.99, serviceFee: 0.99, stripeAccount: 'acct_d', stripeGebuehrCent: 86 },
    { payment: 'stripe', total: 10.99, serviceFee: 0.99, stripeAccount: 'acct_d' },          // Gebuehr noch unbekannt
  ];
  const a = neu(orders, new Date(2026, 11, 1), 50);
  // alter Teil: Bar 20,99 + Stripe 30,99; Pauschale 30,99 * 1,5 % + 0,25 = 0,71
  assert.equal(a.n, 2); assert.equal(a.nOnline, 1); assert.equal(a.nLaden, 1);
  assert.equal(a.umsatzOnline, 30.99); assert.equal(a.stripeGeb, 0.71);
  assert.equal(a.fluevate, 151.98);       // 150 Grundgebuehr + 2 × 0,99
  assert.equal(a.uebertrag, 50);
  assert.equal(a.uebertragMonat, 'November');
  assert.equal(a.ueberweisung, 0);
  assert.equal(a.offen, 171.70);          // 151,98 + 0,71 + 50 - 30,99
  // Direct-Teil
  assert.equal(a.nDirekt, 2);
  assert.equal(a.umsatzDirekt, 51.98);
  assert.equal(a.svcDirekt, 1.98);
  assert.equal(a.stripeGebDirekt, 0.86);
  assert.equal(a.nStripeGebUnbekannt, 1);
  assert.equal(a.verbleibtDirekt, 51.12);
  assert.equal(a.brutto.toFixed(2), '103.96');
  // 103,96 - 151,98 - 0,71 - 0,86 - 1,98 (Uebertrag zaehlt hier wie bisher nicht)
  assert.equal(a.bleibt.toFixed(2), '-51.57');
});

test('Beispiel von Hand: Ueberweisung bleibt gleich, wenn Direct-Umsatz dazukommt', () => {
  const alteBestellungen = [1, 2, 3].map(() => ({ payment: 'stripe', total: 100, serviceFee: 0.99 }));
  const ohne = neu(alteBestellungen, false, 20);
  // 300 - 3 × 1,75 Pauschale - 2,97 Servicegebuehr - 20 Uebertrag
  assert.equal(ohne.ueberweisung, 271.78);
  assert.equal(ohne.offen, 0);
  const mit = neu([...alteBestellungen, { payment: 'stripe', total: 50, serviceFee: 0.99, stripeAccount: 'acct_d', stripeGebuehrCent: 100 }], false, 20);
  assert.equal(mit.ueberweisung, 271.78);
  assert.equal(mit.offen, 0);
  assert.equal(mit.umsatzDirekt, 50);
  assert.equal(mit.verbleibtDirekt, 49);
  assert.equal(mit.svcDirekt, 0.99);
});

// ── Ende des Uebertrags ab Dezember 2026 (Abed, 01.12.2026) ──────────────────

test('Einzug per SEPA: Monatsbericht entscheidet am Monatsersten', () => {
  assert.equal(einzugPerSepa([], new Date(2026, 9, 1)), false);    // Oktober
  assert.equal(einzugPerSepa([], new Date(2026, 10, 1)), false);   // November
  assert.equal(einzugPerSepa([], new Date(2026, 11, 1)), true);    // Dezember
  assert.equal(einzugPerSepa([], new Date(2027, 0, 1)), true);     // Januar
  assert.equal(UEBERTRAG_ENDE.getTime(), new Date(2026, 11, 1).getTime());
});

test('Einzug per SEPA: Wochenbericht entscheidet an der juengsten Bestellung', () => {
  const am = (j, m, t) => ({ createdAt: new Date(j, m, t, 18, 0) });
  assert.equal(einzugPerSepa([am(2026, 10, 24), am(2026, 10, 29)], false), false);   // Woche ganz im November
  assert.equal(einzugPerSepa([am(2026, 10, 30), am(2026, 11, 2)], false), true);     // Woche ueber den Monatswechsel
  assert.equal(einzugPerSepa([am(2026, 11, 8)], true), true);
  // ohne Bestellungen zaehlt der heutige Tag
  assert.equal(einzugPerSepa([], false, new Date(2026, 10, 30, 23, 0)), false);
  assert.equal(einzugPerSepa([], false, new Date(2026, 11, 1, 0, 0)), true);
});

test('Einzug per SEPA: das Feld steht am Ergebnis und aendert keine Zahl', () => {
  const orders = [{ payment: 'bar', total: 20, serviceFee: 0.99, createdAt: new Date(2026, 11, 3, 18, 0) }];
  const dez = berichtAbrechnungMitUebertrag(orders, new Date(2026, 11, 1), 0, ATAS);
  const nov = berichtAbrechnungMitUebertrag(orders, new Date(2026, 10, 1), 0, ATAS);
  assert.equal(dez.offenPerSepa, true);
  assert.equal(nov.offenPerSepa, false);
  const { offenPerSepa: _a, uebertragMonat: _b, ...zahlenDez } = dez;
  const { offenPerSepa: _c, uebertragMonat: _d, ...zahlenNov } = nov;
  assert.deepEqual(zahlenDez, zahlenNov);
  assert.ok(dez.offen > 0);   // nur Barumsatz: Grundgebuehr und Servicegebuehr bleiben offen
});

// ── Provision statt Grundgebuehr ab 01.11.2026 (Abed, 01.12.2026) ────────────
// 10 % vom Umsatz aller Bestellungen ohne Servicegebuehr, hoechstens 150 € im Monat.

// Die 13 Bestellungen aus dem Monatsbericht November 2026 (Betraege wie im PDF)
const NOV_BAR    = [32.99, 26.99, 35.99, 24.49, 60.99, 22.99, 27.99];
const NOV_ONLINE = [22.99, 17.99, 25.49, 37.49, 24.74, 23.99];
const november = () => [
  ...NOV_BAR.map((total, i)    => ({ payment: 'bar',    total, serviceFee: 0.99, createdAt: new Date(2026, 10, 1 + i, 18, 0) })),
  ...NOV_ONLINE.map((total, i) => ({ payment: 'stripe', total, serviceFee: 0.99, createdAt: new Date(2026, 10, 1 + i, 19, 0) })),
];
const rund = n => Math.round(n * 100) / 100;

test('Provision: November 2026 mit den echten Bestellungen', () => {
  const a = berichtAbrechnungMitUebertrag(november(), new Date(2026, 10, 1), 37.82, ATAS);
  assert.equal(rund(a.brutto), 385.12);
  assert.equal(a.grund, 0);                 // keine Grundgebuehr mehr
  assert.equal(a.provBasis, 372.25);        // 385,12 - 13 x 0,99
  assert.equal(a.provision, 37.23);         // 10 %, halber Cent aufgerundet
  assert.equal(a.provGedeckelt, false);
  assert.equal(rund(a.svc), 12.87);
  assert.equal(rund(a.fluevate), 50.10);    // statt 162,87 mit Grundgebuehr
  assert.equal(rund(a.stripeGeb), 3.78);
  assert.equal(a.ueberweisung, 60.99);      // 152,69 - 3,78 - 50,10 - 37,82 Uebertrag aus Oktober
  assert.equal(a.offen, 0);
});

test('Provision: Oktober 2026 bleibt bei 150 € Grundgebuehr', () => {
  const orders = november().map(o => ({ ...o, createdAt: new Date(2026, 9, 5, 18, 0) }));
  const a = berichtAbrechnungMitUebertrag(orders, new Date(2026, 9, 1), 0, ATAS);
  assert.equal(a.grund, 150);
  assert.equal(a.provision, undefined);
  assert.equal(rund(a.fluevate), 162.87);
  assert.equal(PROVISION_AB.getTime(), new Date(2026, 10, 1).getTime());
});

test('Provision: hoechstens 150 € im Monat, Servicegebuehr kommt dazu', () => {
  // 100 Bestellungen zu je 30,99 €: Basis 3.000,00 €, 10 % waeren 300 €
  const orders = Array.from({ length: 100 }, (_, i) => ({ payment: i % 2 ? 'bar' : 'stripe', total: 30.99, serviceFee: 0.99, createdAt: new Date(2026, 11, 2, 18, 0) }));
  const a = berichtAbrechnungMitUebertrag(orders, new Date(2026, 11, 1), 0, ATAS);
  assert.equal(a.provBasis, 3000);
  assert.equal(a.provision, 150);
  assert.equal(a.provGedeckelt, true);
  assert.equal(rund(a.fluevate), 249);      // 150 + 100 x 0,99
  // genau an der Grenze: 1.500,00 € Basis -> 150,00 €, nicht gedeckelt
  const grenze = provisionFuer(Array.from({ length: 50 }, () => ({ total: 30.99, serviceFee: 0.99 })), 0.99);
  assert.deepEqual(grenze, { basis: 1500, betrag: 150, gedeckelt: false });
});

test('Provision: Bestellungen auf dem eigenen Stripe-Konto zaehlen zur Basis', () => {
  const orders = [
    { payment: 'bar',    total: 20.99, serviceFee: 0.99, createdAt: new Date(2026, 11, 3, 18, 0) },
    { payment: 'stripe', total: 40.99, serviceFee: 0.99, createdAt: new Date(2026, 11, 3, 19, 0), stripeAccount: 'acct_laden', stripeGebuehrCent: 86 },
  ];
  const a = berichtAbrechnungMitUebertrag(orders, new Date(2026, 11, 1), 0, ATAS);
  assert.equal(a.nDirekt, 1);
  assert.equal(a.provBasis, 60);
  assert.equal(a.provision, 6);
  // Im alten Teil steht nur die Bar-Bestellung; offen = Provision + ihre Servicegebuehr
  assert.equal(a.offen, 6.99);
  assert.equal(a.offenPerSepa, true);
  assert.equal(a.svcDirekt, 0.99);
});

test('Provision: Wochenbericht rechnet die Woche, Stichtag an der juengsten Bestellung', () => {
  const woche = (monat, tag) => [{ payment: 'bar', total: 50.99, serviceFee: 0.99, createdAt: new Date(2026, monat, tag, 18, 0) }];
  const okt = berichtAbrechnungMitUebertrag(woche(9, 20), false, 0, ATAS);
  assert.equal(okt.provision, undefined);
  assert.equal(okt.grund, 0);               // Grundgebuehr stand nie im Wochenbericht
  const nov = berichtAbrechnungMitUebertrag(woche(10, 20), false, 0, ATAS);
  assert.equal(nov.provision, 5);
  assert.equal(rund(nov.fluevate), 5.99);
  // ohne Bestellungen zaehlt der heutige Tag, und es faellt nichts an
  const leer = berichtAbrechnungMitUebertrag([], false, 0, ATAS, { jetzt: new Date(2026, 11, 7) });
  assert.equal(leer.provision, 0);
  assert.equal(leer.fluevate, 0);
});

test('Provision: fehlende oder krumme Werte fuehren nie zu einer negativen Basis', () => {
  const p = provisionFuer([{ total: 0.5, serviceFee: 0.99 }, { serviceFee: 0.99 }, { total: 10 }, { total: 10.005, serviceFee: 0 }], 0.99);
  assert.equal(p.basis, rund(0 + 0 + (10 - 0.99) + (10.01 - 0.99)));
  assert.ok(p.betrag >= 0);
});
