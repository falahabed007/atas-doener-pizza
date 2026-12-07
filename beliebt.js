// ═══ „BELIEBT“: meistbestellte Gerichte oben in der Karte ═══
// Der Server (beliebt-server.js, GET /api/beliebt) zählt die Positionen echter Web- und
// Kassen-Bestellungen der letzten 60 Tage (ohne storniert, ohne unbezahlte Online-
// Zahlung), führt jeden Bestellnamen auf den Kartenartikel zurück und liefert nur die
// NAMEN der bis zu 12 meistbestellten, nach Menge sortiert. Stückzahlen bleiben intern.
// Getränke und Zusatzartikel (Kategorien wie getraenke, dips, extras) zählen nicht,
// Extras eines Gerichts stehen ohnehin nur in extraDetails. Mittagsmenüs (nur Mo.–Fr.
// mittags und nur zur Abholung), Grillhähnchen (nur samstags ab 13 Uhr), die Steak-Bowl
// (nur freitags und samstags) und Gratis-Artikel zählen nicht. Unter 30 gezählten
// Positionen im Zeitraum: leere Liste.
//
// Zurückführen der Namen (so bildet die Seite sie, siehe openPizza/openQuickAdd und
// nachbestellen.js): "<Nr> <Name>" aus der Karte, z. B. "75 Margherita"; die Größe steht
// als erstes Extra ("30 cm"), die Fleischsorte ebenso ("Hähnchen"), nicht im Namen.
// Gerichte ohne Nummer (Kids-Box, Mittagsmenü, Getränke) mit dem Namen der Karte,
// Zusatzartikel aus „Dazu noch etwas?“ mit eigenem Namen ("202 Pizzabrötchen mit Käse"
// = Kartenartikel 101 über den Namen). Darum: zuerst ganzer Name, dann die
// Nummer, dann der Name ohne Größe/Zusatz in Klammern. Was sich nicht zuordnen lässt,
// zählt nicht.
//
// Die Seite zeigt vor der ersten Kategorie bis zu 6 dieser Gerichte, die es auf der Karte
// gibt und die nicht ausverkauft sind, mit Name und Preis wie auf der Karte („ab …“).
// Tippen löst den Klick des Original-Eintrags aus (dasselbe Fenster, keine eigene
// Warenkorb-Logik). Leere oder fehlgeschlagene Antwort: kein Abschnitt, kein Platzhalter.
//
// Reine Funktionen (schluessel, kartenIndex, zurueckfuehren, zaehlen, auswahl) für
// Browser, Server und node --test (test/beliebt.test.js).
//
// Anschlussstellen (Marker OPT:BELIEBT):
//   index.html  <section id="beliebt" hidden> vor dem Kartenblock (OPT:VOR-KARTE),
//               <script src="beliebt.js"> und Beliebt.starten({…}) im Block OPT:ANSCHLUSS.
//   server.js   require('./beliebt-server')(app, { Order, menuDatei }).
//   Pages       beliebt.js steht auf der Erlaubt-Liste, beliebt-server.js nicht.
(function (wurzel) {
  'use strict';

  const MAX_LISTE = 12;
  const MAX_ANZEIGE = 6;
  const MINDEST_POSITIONEN = 30;
  // ATAS: dazu Mittagsmenüs (Kategorie mittagsangebote, Namen „Menü 1: …“) und Grillhähnchen
  // (Kategorie grillhaehnchen, nur samstags ab 13 Uhr) sowie die Steak-Bowl (nur Fr./Sa.)
  const OHNE_KATEGORIEN = /getr(ä|ae)nk|drink|^dips?$|^extras?$|zusatz|^saucen?$|sossen?|soßen?|mittagsangebot|grillh(ä|ae)hnchen/i;
  const OHNE_NAMEN = /^mittagsmen(ü|ue)(?![a-zäöüß])|^mittagsangebot|^men(ü|ue) \d+:|^(7 )?atas-bowl box steak$|\(gratis\)$/i;

  function text(x) { return typeof x === 'string' ? x.normalize('NFC').trim() : ''; }

  /** Vergleichsschlüssel: klein, Leerraum zusammengefasst, Nummer ohne führende Nullen */
  function schluessel(name) {
    return text(name).toLowerCase().replace(/\s+/g, ' ').replace(/^0+(\d)/, '$1');
  }

  /**
   * Index der Karte aus Menue/menu.json ({ kategorien: [{ id, items: [{ num, name }] }] }).
   * @returns {{ voll: Map, nr: Map, name: Map }}  Werte: { name: "<Nr> <Name>", zaehlt: bool }
   */
  function kartenIndex(menu, ohne = OHNE_KATEGORIEN) {
    const voll = new Map(), nr = new Map(), name = new Map();
    (menu && Array.isArray(menu.kategorien) ? menu.kategorien : []).forEach(k => {
      const zaehlt = !ohne.test(String(k && k.id || '')) && !ohne.test(String(k && (k.titel || k.name) || ''));
      (Array.isArray(k.items) ? k.items : []).forEach(it => {
        const n = text(it && it.name);
        if (!n) return;
        const num = text(it.num);
        const eintrag = { name: num ? `${num} ${n}` : n, zaehlt };
        if (!voll.has(schluessel(eintrag.name))) voll.set(schluessel(eintrag.name), eintrag);
        if (num && !nr.has(schluessel(num))) nr.set(schluessel(num), eintrag);
        if (!name.has(schluessel(n))) name.set(schluessel(n), eintrag);
      });
    });
    return { voll, nr, name };
  }

  /** Bestellname → Kartenartikel { name, zaehlt } oder null */
  function zurueckfuehren(bestellName, index) {
    const n = text(bestellName);
    if (!n || OHNE_NAMEN.test(n)) return null;
    const k = schluessel(n);
    if (index.voll.has(k)) return index.voll.get(k);
    const m = /^(\d+[a-z]?)\s+(.+)$/i.exec(n);
    if (m && index.nr.has(schluessel(m[1]))) return index.nr.get(schluessel(m[1]));
    const ohneNr = m ? m[2] : n;
    // Größe oder Zusatz am Namen: "Margherita (28 cm)", "Margherita 28 cm", "Margherita – groß"
    const kurz = ohneNr.replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+\d+\s*cm$/i, '').replace(/\s+[–-]\s+.*$/, '');
    if (index.name.has(schluessel(ohneNr))) return index.name.get(schluessel(ohneNr));
    if (index.name.has(schluessel(kurz))) return index.name.get(schluessel(kurz));
    return null;
  }

  /**
   * Zählt die Positionen der Bestellungen je Kartenartikel.
   * @param {Array} bestellungen  [{ items: [{ name, qty }] }]
   * @returns {{ artikel: string[], positionen: number }}  artikel: Namen nach Menge, ohne Zahlen
   */
  function zaehlen(bestellungen, index, { max = MAX_LISTE, mindest = MINDEST_POSITIONEN } = {}) {
    const menge = new Map();
    let positionen = 0;
    (Array.isArray(bestellungen) ? bestellungen : []).forEach(o => {
      (o && Array.isArray(o.items) ? o.items : []).forEach(i => {
        const a = zurueckfuehren(i && i.name, index);
        if (!a || !a.zaehlt) return;
        const q = Math.floor(Number(i.qty));
        const n = Number.isFinite(q) && q >= 1 ? Math.min(q, 99) : 1;
        positionen += n;
        menge.set(a.name, (menge.get(a.name) || 0) + n);
      });
    });
    if (positionen < mindest) return { artikel: [], positionen };
    const artikel = [...menge.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de'))
      .slice(0, max).map(e => e[0]);
    return { artikel, positionen };
  }

  /**
   * Welche der gelieferten Namen die Seite zeigt.
   * @param {string[]} namen     aus /api/beliebt
   * @param {{ schluessel: string, ausverkauft: boolean }[]} karte  Einträge der Seite
   * @returns {number[]}  Indizes in karte, höchstens max
   */
  function auswahl(namen, karte, max = MAX_ANZEIGE) {
    const jeName = new Map();
    (Array.isArray(karte) ? karte : []).forEach((e, i) => { if (e && !jeName.has(e.schluessel)) jeName.set(e.schluessel, i); });
    const treffer = [];
    (Array.isArray(namen) ? namen : []).forEach(n => {
      const i = jeName.get(schluessel(n));
      if (i === undefined || karte[i].ausverkauft || treffer.includes(i)) return;
      if (treffer.length < max) treffer.push(i);
    });
    return treffer;
  }

  const api = { MAX_LISTE, MAX_ANZEIGE, MINDEST_POSITIONEN, schluessel, kartenIndex, zurueckfuehren, zaehlen, auswahl };

  // ─── Browser ───────────────────────────────────────────────
  // ATAS: An den Gerichtsnamen können Allergen-Kennzeichen als <sup> hängen (AM in index.html, derzeit leer).
  // Wie openPizza/openQuickAdd (ohneAllergene in index.html) ohne sie lesen, sonst passt kein Name.
  function ohneAllergene(h3) {
    if (!h3) return '';
    const k = h3.cloneNode(true);
    k.querySelectorAll('sup').forEach(s => s.remove());
    return k.textContent.trim();
  }

  /**
   * @param {{ backend: string, abschnitt: string }} o  abschnitt: ID der <section>
   */
  api.starten = function starten(o) {
    if (typeof document === 'undefined' || !o || !o.backend) return;
    const holen = pfad => fetch(o.backend + pfad, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const daten = Promise.all([holen('/api/beliebt'), holen('/api/availability')]);
    const bereit = new Promise(r => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', r) : r()));

    Promise.all([daten, bereit]).then(function (x) {
      const antwort = x[0][0], verfuegbar = x[0][1];
      const namen = antwort && Array.isArray(antwort.artikel) ? antwort.artikel : [];
      const box = document.getElementById(o.abschnitt);
      if (!box || !namen.length) return;
      const gesperrt = verfuegbar && Array.isArray(verfuegbar.disabled) ? verfuegbar.disabled : [];
      // Karte lesen wie die Öffner: Nummer aus data-item-num (nach buildCard), Name aus h3
      const els = Array.prototype.filter.call(document.querySelectorAll('.product-item'), el => !el.classList.contains('mittag-item'));
      const karte = els.map(el => {
        const h3 = el.querySelector('h3');
        const n = ohneAllergene(h3);
        const num = el.dataset.itemNum || '';
        return {
          schluessel: schluessel((num ? num + ' ' : '') + n),
          ausverkauft: !n || el.getAttribute('data-sold-out') === '1' || el.style.display === 'none'
            || gesperrt.some(d => d && n.indexOf(d) === 0),
        };
      });
      const wahl = auswahl(namen, karte);
      if (!wahl.length) return;
      // Kategorie je Eintrag (kurzer Name aus der Kategorie-Leiste, sonst die Überschrift),
      // damit „101 … mit Käse“ als Pizzabrötchen erkennbar ist
      const kategorie = new Map();
      let aktuell = '';
      document.querySelectorAll('h2.category-title, .product-item').forEach(function (e) {
        if (e.matches('h2.category-title')) {
          const link = e.id && document.querySelector('.cat-nav-link[href="#' + e.id + '"]');
          aktuell = (link ? link.textContent : e.textContent).trim().replace(/^[^\p{L}\p{N}]+/u, '');   // ohne Symbol vorn („🍕 Pizza“)
        } else kategorie.set(e, aktuell);
      });

      const titel = document.createElement('h2');
      titel.className = 'beliebt-titel';
      titel.id = o.abschnitt + '-titel';
      titel.textContent = 'Beliebt';
      const reihe = document.createElement('ul');
      reihe.className = 'beliebt-reihe';
      wahl.forEach(i => {
        const el = els[i];
        const h3 = el.querySelector('h3');
        const nr = el.dataset.itemNum || '';
        const name = ohneAllergene(h3);
        const preis = (el.querySelector('.price') || {}).textContent || '';
        const desc = el.querySelector('.product-info p');
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'beliebt-karte';
        b.setAttribute('aria-label', `${name}, ${preis.trim()}, auswählen`);
        b.innerHTML = '<span class="beliebt-kat"></span><span class="beliebt-kopf"><span class="beliebt-nr"></span><span class="beliebt-name"></span></span>'
          + '<span class="beliebt-desc"></span><span class="beliebt-fuss"><span class="beliebt-preis"></span>'
          + '<span class="beliebt-plus" aria-hidden="true">+</span></span>';
        b.querySelector('.beliebt-kat').textContent = kategorie.get(el) || '';
        b.querySelector('.beliebt-nr').textContent = nr ? nr.padStart(2, '0') : '';
        b.querySelector('.beliebt-name').textContent = name;
        b.querySelector('.beliebt-desc').textContent = desc ? desc.textContent.trim() : '';
        b.querySelector('.beliebt-preis').textContent = preis.trim();
        // dasselbe wie ein Tipp auf den Eintrag in der Karte (auch dessen Sperren bei „ausverkauft“/„geschlossen“)
        b.addEventListener('click', function () { el.click(); });
        li.appendChild(b);
        reihe.appendChild(li);
      });
      box.innerHTML = '';
      box.appendChild(titel);
      box.appendChild(reihe);
      box.setAttribute('aria-labelledby', titel.id);
      box.hidden = false;
    }).catch(function () { /* kein Abschnitt */ });
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.Beliebt = api;
})(typeof window !== 'undefined' ? window : this);
