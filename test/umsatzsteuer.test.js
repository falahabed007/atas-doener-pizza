// Umsatzsteuer im Monatsbericht: Rechenkern (umsatzsteuer.js), Kartentabelle (ust-karte.json)
// und die Seiten im Berichtsdokument (ust-pdf.js). Laeuft ohne Datenbank und ohne .env: npm test
//
// umsatzsteuer.js und ust-pdf.js sind an allen Standorten Byte fuer Byte gleich und kommen aus dem
// Werkzeug berichte-nachbauen/ust; hier nicht von Hand aendern. Nur ust-karte.json gehoert dem Laden.
//
// ATAS: Die Kartenquelle ist Menue/menu.json. Getraenke stehen dort als Sammelzeile
// ("Cola, Coca-Cola Zero, Light, Fanta, ..."), in der Bestellung steht nur die gewaehlte Sorte
// ("Fanta"). Pfand (0,25 €) haengt als Extra "Pfand" am Getraenk, auch an Mittagsmenue 2-5 und
// Kids-Box 3/4 (index.html, mitPfand). Gerichte mit Fleischwahl tragen Preise je Fleisch.
const test        = require('node:test');
const assert      = require('node:assert/strict');
const path        = require('path');
const fs          = require('fs');
const PDFDocument = require('pdfkit');
const Ust         = require('../umsatzsteuer');
const UstPdf      = require('../ust-pdf');

const TABELLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ust-karte.json'), 'utf8'));
const KARTE   = Ust.karteBauen(TABELLE);
const MENU    = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'Menue', 'menu.json'), 'utf8'));
const TAG     = '2026-11-20T17:00:00Z';

const bestellung = (items, extra = {}) => {
  const warenwert = items.reduce((s, i) => s + i.price * (i.qty || 1), 0);
  const o = { orderNum: 1, mode: 'lieferung', payment: 'bar', createdAt: TAG, deliveryFee: 0, serviceFee: 0.99, discount: 0, items, ...extra };
  if (o.total === undefined) o.total = Math.round((warenwert + o.deliveryFee + o.serviceFee - o.discount) * 100) / 100;
  return o;
};
const pos = (name, price, qty = 1, extraDetails = []) => ({ name, price, qty, extraDetails });
const PFAND = { name: 'Pfand', price: 0.25 };
// Getraenk wie im Warenkorb: Kartenpreis + Pfand als Extra
const getraenk = (sorte, qty = 1, preis = 2) => pos(sorte, preis + 0.25, qty, [PFAND]);

test('nur Speisen: alles 7 %', () => {
  const u = Ust.aufteilen(bestellung([pos('75 Margherita', 7, 1, [{ name: '30 cm', price: 0 }]),
    pos('14 Wrap', 8, 1, [{ name: 'Hähnchen', price: 0 }, { name: 'Tzatziki', price: 0 }])], { deliveryFee: 2 }), KARTE);
  assert.equal(u.brutto7, 17.99);
  assert.equal(u.brutto19, 0);
  assert.equal(u.netto7, 16.81);
  assert.equal(u.ust7, 1.18);
  assert.deepEqual(u.unklar, []);
});

test('nur Getraenke (Sorte als Name, Pfand als Extra): alles 19 %, auch Servicegebuehr', () => {
  const u = Ust.aufteilen(bestellung([getraenk('Fanta', 2)], { mode: 'abholung' }), KARTE);
  assert.equal(u.brutto7, 0);
  assert.equal(u.brutto19, 5.49);
  assert.equal(u.netto19, 4.61);
  assert.equal(u.ust19, 0.88);
  assert.equal(u.gruppen.service19, 0.99);
  assert.deepEqual(u.unklar, []);
});

test('Ayran ist ein Milchgetraenk: 7 %, sein Pfand auch', () => {
  const u = Ust.aufteilen(bestellung([getraenk('Ayran'), pos('1 Atas-Tasche', 7, 1, [{ name: 'Hähnchen', price: 0 }])],
    { mode: 'abholung' }), KARTE);
  assert.equal(u.brutto7, 10.24);
  assert.equal(u.brutto19, 0);
  assert.deepEqual(u.unklar, []);
});

test('gemischt: Liefer- und Servicegebuehr anteilig nach Warenwert', () => {
  // Warenwert 9,00 € Speise + 2,25 € Getraenk samt Pfand = 11,25 €; Getraenkeanteil 20 %
  const o = bestellung([pos('14 Wrap', 9, 1, [{ name: 'Rind', price: 0 }]), getraenk('Cola')],
    { deliveryFee: 2.5, serviceFee: 0.99, total: 14.74 });
  const u = Ust.aufteilen(o, KARTE);
  assert.equal(u.anteil19, 0.2);
  assert.equal(u.gruppen.liefer7, 2);
  assert.equal(u.gruppen.liefer19, 0.5);
  assert.equal(u.gruppen.service7, 0.79);
  assert.equal(u.gruppen.service19, 0.2);
  assert.equal(u.brutto19, 2.95);
  assert.equal(u.brutto7, 11.79);
  assert.equal(Ust.cent(u.brutto7) + Ust.cent(u.brutto19), Ust.cent(o.total));
  assert.deepEqual(u.unklar, []);
});

test('Abholung ohne Liefergebuehr, mit Rabatt anteilig', () => {
  const o = bestellung([pos('36 Lahmacun', 9, 1, [{ name: 'Rind', price: 0 }]), getraenk('Sprite')],
    { mode: 'abholung', deliveryFee: 0, serviceFee: 0, discount: 2.25, total: 9 });
  const u = Ust.aufteilen(o, KARTE);
  assert.equal(u.gruppen.liefer7 + u.gruppen.liefer19, 0);
  assert.equal(u.gruppen.rabatt7, 1.8);
  assert.equal(u.gruppen.rabatt19, 0.45);
  assert.equal(Ust.cent(u.brutto7) + Ust.cent(u.brutto19), 900);
  assert.equal(Ust.artText(o), 'Abholung');
});

test('Mittagsmenue 2: festes Menue, gewaehlte Sorte aus dem Extra, Annahme sichtbar', () => {
  const u = Ust.aufteilen(bestellung([pos('Menü 2: Atas-Tasche', 8.75, 1,
    [{ name: 'Hähnchen', price: 0 }, { name: 'Fanta', price: 0 }, PFAND])], { mode: 'abholung', serviceFee: 0 }), KARTE);
  assert.equal(u.menues.length, 1);
  assert.equal(u.menues[0].getraenk, 'Fanta');
  assert.match(u.menues[0].annahme, /Annahme/);
  assert.equal(u.brutto19, 2.14);   // 8,50 × 2,00 / (2,00 + 7,00) = 1,89 + Pfand 0,25
  assert.equal(u.brutto7, 6.61);
  assert.deepEqual(u.unklar, []);
});

test('Kids-Box 2: Capri-Sun ohne Pfand, Menue geteilt', () => {
  const u = Ust.aufteilen(bestellung([pos('Kids-Box 2', 7)], { mode: 'abholung', serviceFee: 0 }), KARTE);
  assert.equal(u.menues.length, 1);
  assert.equal(u.brutto19, 1.24);   // 7,00 × 1,50 / (1,50 + 7,00)
  assert.deepEqual(u.unklar, []);
});

// Wie die Karte in die Bestellung kommt: Artikelnummer vorn, wenn es eine gibt; Getraenke-
// Sammelzeilen werden zur gewaehlten Sorte (index.html, openGetraenkeWahl).
function bestellnamen(kat, it) {
  if (kat.id === 'getraenke') return it.name.split(',').map(s => s.trim()).filter(Boolean);
  const namen = [it.name];
  if (/^\d+[a-z]?$/.test(String(it.num || ''))) namen.push(`${it.num} ${it.name}`);
  return namen;
}
const kartenpreis = it => [it.preis, it.normal, it.mini, it.maxi, it.haehnchen, it.rind, it.steak].find(p => typeof p === 'number');

test('Kartentabelle deckt die Karte (Menue/menu.json)', () => {
  const fehlt = [];
  for (const kat of MENU.kategorien || []) {
    for (const it of kat.items || []) {
      const preis = kartenpreis(it);
      assert.ok(preis > 0, `${kat.id}: ${it.name} ohne Preis`);
      for (const name of bestellnamen(kat, it)) {
        const u = Ust.aufteilen(bestellung([pos(name, preis)]), KARTE);
        if (u.unklar.length) fehlt.push(`${kat.id}: ${name}`);
      }
    }
  }
  assert.deepEqual(fehlt, [], 'Diese Artikel der Karte fehlen in ust-karte.json:\n' + fehlt.join('\n'));
});

test('Getraenke der Karte (0,33 l) stehen mit Kartenpreis in der Tabelle, Ayran mit 7 %', () => {
  const getr = (MENU.kategorien || []).find(k => k.id === 'getraenke');
  let n = 0;
  for (const it of getr.items) {
    if (!/0,33/.test(it.desc || '')) continue;   // 1 l: dieselben Sorten, die Tabelle fuehrt den 0,33-l-Preis
    for (const sorte of bestellnamen(getr, it)) {
      const a = Ust.finde(KARTE, sorte);
      assert.ok(a && (a.art === 'getraenk' || a.art === 'milch'), sorte);
      assert.equal(a.art === 'milch', /Ayran/i.test(sorte), sorte);
      assert.equal(Ust.preisAm(a.preis, TAG), it.preis, sorte);
      n++;
    }
  }
  assert.ok(n >= 12, `nur ${n} Sorten gefunden`);
});

test('Seiten im Berichtsdokument: quer, hinten, danach wieder hoch', async () => {
  const ust = Ust.auswerten([bestellung([pos('75 Margherita', 7)]), bestellung([getraenk('Sprite')], { orderNum: 2 })], KARTE);
  const csv = Ust.csvUmsaetze(ust);
  assert.match(csv, /^﻿Nr\.;Datum;/);
  assert.match(csv, /Summe \(2 Bestellungen\)/);
  const formate = [];
  const pdf = await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });   // wie generatePdf in server.js
    const teile = [];
    doc.on('data', c => teile.push(c));
    doc.on('end', () => resolve(Buffer.concat(teile)));
    doc.on('error', reject);
    doc.on('pageAdded', () => formate.push(doc.page.width > doc.page.height ? 'quer' : 'hoch'));
    doc.text('Monatsbericht');
    UstPdf.zeichnen(doc, ust, { laden: TABELLE.laden, monat: '2026-11' });
    doc.addPage();                                               // falls noch etwas folgt
    doc.end();
  });
  assert.deepEqual(formate, ['quer', 'hoch']);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal((pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length, 3);
});
