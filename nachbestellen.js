// ═══ ERNEUT BESTELLEN: alte Bestellung → Warenkorb ═══
// Das Kundenkonto (account.html) legt bei "Erneut bestellen" die Positionen der
// alten Bestellung in localStorage "reorderItems" (und die Bestellart in
// "reorderMode") und springt auf die Startseite. index.html liest beides einmal,
// löscht es sofort und baut daraus mit dieser Datei die Warenkorb-Positionen.
//
// Regeln:
// - Preise kommen NIE aus der alten Bestellung, sondern aus der Karte, wie sie
//   jetzt auf der Seite steht (die Seite reicht sie als "karte" herein, siehe
//   karteLesen in index.html). Auswahl (Größe, Fleisch, Beilage, Soße, Extras)
//   wird gegen das geprüft, was das Fenster des Gerichts heute anbietet.
// - Was es nicht mehr gibt, was ausverkauft ist oder sich nicht mehr genauso
//   zusammenstellen lässt, fällt weg und landet in "fehlt".
// - Zeitgebundenes (Mittagsmenü Mo–Fr 11:30–14:30 nur Abholung, Steak nur Fr/Sa,
//   Rind/Kalb nicht Fr/Sa, Grillhähnchen Sa ab 13 Uhr) fällt außerhalb seiner Zeit
//   weg und landet in "zeit" mit dem Grund.
// - Gratis-Artikel einer Aktion fallen still weg; addFreePizzaIfNeeded rechnet neu.
// - Getränke heißen im Warenkorb nur nach der Sorte ("Cola"), die gibt es aber in
//   0,33 l und 1 l. Passen mehrere Karteneinträge zu verschiedenen Preisen, wird
//   der genommen, dessen heutiger Preis dem alten entspricht (nur zur Auswahl,
//   berechnet wird der Kartenpreis); sonst fällt die Position weg.
//
// Reine Funktionen ohne DOM: läuft im Browser (window.Nachbestellen) und unter
// node --test (test/nachbestellen.test.js).
(function (wurzel) {
  'use strict';

  function rund(x) { return Math.round(x * 100) / 100; }
  function text(x) { return typeof x === 'string' ? x.trim() : ''; }
  function zahl(x) { return typeof x === 'number' && Number.isFinite(x) && x > 0; }

  function menge(q) {
    const n = Math.floor(Number(q));
    return Number.isFinite(n) && n >= 1 ? Math.min(n, 99) : 1;
  }

  function extrasNamen(pos) {
    return (Array.isArray(pos.extraDetails) ? pos.extraDetails : [])
      .map(e => text(e && e.name)).filter(Boolean);
  }

  // Schlüssel wie in speiseInWarenkorb: gleicher Name, gleiche Extras, gleiche Anmerkung = eine Zeile
  function schluessel(i) {
    return i.name + '|' + (i.extraDetails || []).map(e => e.name).join(',') + '|' + (i.note || '');
  }

  // Auswahl gegen die Gruppen des Fensters prüfen, in deren Reihenfolge (so sammelt
  // quickAuswahlSammeln / fleischAuswahlSammeln). Radio: höchstens eine Option,
  // Pflicht: mindestens eine. Liefert [{name, price}] mit heutigem Aufpreis oder null.
  function auswahlPruefen(extras, gruppen) {
    const details = [];
    let i = 0;
    for (const g of (Array.isArray(gruppen) ? gruppen : [])) {
      const labels = (g.optionen || []).map(o => o.label);
      const gewaehlt = [];
      while (i < extras.length && labels.includes(extras[i]) && !gewaehlt.includes(extras[i])
             && (g.typ !== 'radio' || gewaehlt.length < 1)) {
        const opt = g.optionen[labels.indexOf(extras[i])];
        details.push({ name: extras[i], price: zahl(opt.aufpreis) ? opt.aufpreis : 0 });
        gewaehlt.push(extras[i]);
        i++;
      }
      if (g.pflicht && !gewaehlt.length) return null;
    }
    return i === extras.length ? details : null;
  }

  // Ein Karteneintrag + Auswahl der alten Position → { grund, details } | { zeit } | null
  function bepreisen(e, extras, jetzt) {
    if (!e || e.ausverkauft) return null;

    if (e.art === 'pizza') {
      // erstes Extra ist die Größe ("30 cm"), Aufschlag 0: Preise je Größe sind absolut
      const m = /^(\d+)\s*cm$/.exec(extras[0] || '');
      if (!m) return null;
      const groesse = Number(m[1]);
      const grund = e.preise ? e.preise[groesse] : null;
      if (!zahl(grund)) return null;
      const details = [{ name: extras[0], price: 0 }];
      for (const z of extras.slice(1)) {
        const p = e.extraPreis ? e.extraPreis(z, groesse) : null;
        if (typeof p !== 'number' || !(p >= 0)) return null;
        details.push({ name: z, price: p });
      }
      return { grund, details };
    }

    if (e.art === 'fleisch') {
      // erstes Extra ist die Fleischsorte (Hähnchen/Rind/Steak) mit eigenem Preis
      const sorte = extras[0];
      if (!sorte || !e.preise || !zahl(e.preise[sorte])) return null;
      if (sorte === 'Steak' && !jetzt.steak) return { zeit: 'steak' };
      if (sorte === 'Rind' && !jetzt.rind) return { zeit: 'rind' };
      const rest = auswahlPruefen(extras.slice(1), e.gruppen);
      if (!rest) return null;
      return { grund: e.preise[sorte], details: [{ name: sorte, price: 0 }].concat(rest) };
    }

    if (e.art === 'quick') {
      if (e.zeit === 'mittag' && !(jetzt.mittag && jetzt.abholung)) return { zeit: 'mittag' };
      if (e.zeit === 'steak' && !jetzt.steak) return { zeit: 'steak' };
      if (e.zeit === 'grill' && !jetzt.grill) return { zeit: 'grill' };
      if (e.zeit === 'mittag' && !jetzt.rind && extras.some(z => z === 'Rind' || z === 'Kalb')) return { zeit: 'rind' };
      if (!zahl(e.preis)) return null;
      // Pfand hängt das Fenster selbst als letzte Zeile an: alte Zeile weg, heutige dran
      const ohnePfand = extras[extras.length - 1] === 'Pfand' ? extras.slice(0, -1) : extras;
      const details = auswahlPruefen(ohnePfand, e.gruppen);
      if (!details) return null;
      if (zahl(e.pfand)) details.push({ name: 'Pfand', price: e.pfand });
      return { grund: e.preis, details };
    }

    if (e.art === 'fest') {
      // Zusatzartikel aus „Dazu noch etwas?“: ohne Auswahl
      if (extras.length || !zahl(e.preis)) return null;
      return { grund: e.preis, details: [] };
    }
    return null;
  }

  /**
   * @param {Array} positionen  items der alten Bestellung (POST /api/account/reorder/:id)
   * @param {object} karte      von der Seite gelesen, siehe karteLesen in index.html:
   *   { idBasis, artikel: { name: [eintrag, …] }, jetzt: { mittag, abholung, steak, rind, grill } }
   * @returns {{ korb: Array, fehlt: string[], zeit: Array<{name: string, grund: string}> }}
   */
  function korbAusBestellung(positionen, karte) {
    const korb = [], fehlt = [], zeit = [];
    const idBasis = Number(karte.idBasis) || 0;
    const jetzt = karte.jetzt || {};
    const artikel = karte.artikel || {};
    (Array.isArray(positionen) ? positionen : []).forEach((pos, i) => {
      if (!pos || typeof pos !== 'object') return;
      const name = text(pos.name);
      if (!name) return;
      if (/\(GRATIS\)$/i.test(name)) return;           // Gratisgabe einer Aktion
      const extras = extrasNamen(pos);

      const eintraege = Object.prototype.hasOwnProperty.call(artikel, name) && Array.isArray(artikel[name])
        ? artikel[name] : [];
      const treffer = [];
      let zeitGrund = null;
      for (const e of eintraege) {
        const p = bepreisen(e, extras, jetzt);
        if (!p) continue;
        if (p.zeit) { zeitGrund = zeitGrund || p.zeit; continue; }
        treffer.push({ e, basePreis: rund(p.grund + p.details.reduce((s, d) => s + d.price, 0)), details: p.details });
      }

      let wahl = null;
      const preise = [...new Set(treffer.map(t => t.basePreis))];
      if (preise.length === 1) wahl = treffer[0];
      else if (preise.length > 1) {
        // mehrdeutig (Getränkesorte in 0,33 l und 1 l): der heutige Preis muss dem alten gleichen
        const alt = rund(Number(pos.price));
        const passend = treffer.filter(t => t.basePreis === alt);
        if (passend.length) wahl = passend[0];
      }
      if (!wahl) {
        if (zeitGrund && !treffer.length) zeit.push({ name, grund: zeitGrund });
        else fehlt.push(name);
        return;
      }

      const qty = menge(pos.qty);
      korb.push({
        id: idBasis + i, name: wahl.e.name || name, preis: rund(wahl.basePreis * qty),
        basePreis: wahl.basePreis, qty, extraDetails: wahl.details,
        note: text(pos.note).slice(0, 150),
      });
    });
    return { korb, fehlt, zeit };
  }

  // Neue Positionen in den bestehenden Warenkorb legen: gleiche Zeilen zusammenfassen
  function zusammenfuehren(bestehend, neu) {
    const korb = (Array.isArray(bestehend) ? bestehend : []).slice();
    for (const n of neu) {
      const k = schluessel(n);
      const da = korb.find(i => i && !i.isFree && !i.upsell && schluessel(i) === k);
      if (da) {
        da.qty = (da.qty || 1) + n.qty;
        da.basePreis = da.basePreis || n.basePreis;
        da.preis = rund(da.basePreis * da.qty);
      } else {
        korb.push(n);
      }
    }
    return korb;
  }

  const api = { korbAusBestellung, zusammenfuehren, auswahlPruefen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.Nachbestellen = api;
})(typeof window !== 'undefined' ? window : this);
