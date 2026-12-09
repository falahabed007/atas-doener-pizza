// ═══ „ZURÜCK“ SCHLIESST DAS OBERSTE FENSTER, DIE SEITE BLEIBT OFFEN ═══ (ATAS Beckum)
// Warenkorb, Kasse, Auswahlfenster, Rechtstexte und Kategorien-Menü sind nur eingeblendete
// Ebenen in index.html. Ohne eigenen Verlaufseintrag führte „Zurück“ (Handy-Taste, Wischgeste)
// aus der ganzen Seite heraus. Jetzt gilt:
//   - Geht eine Ebene auf, legt die Seite einen Verlaufseintrag an
//     (history.pushState({ dreamTiefe: n }, ''), die Adresse bleibt gleich).
//   - „Zurück“ (popstate) schließt die oberste offene Ebene über ihre vorhandene
//     Schließen-Funktion. Die Seite bleibt offen.
//   - Schließt der Gast selbst (X, Tipp daneben, Escape, nach „In den Warenkorb“), nimmt die
//     Seite ihren Eintrag wieder weg (history.back(), das dadurch ausgelöste popstate wird
//     übersprungen). Verzögert per setTimeout(0) und nur, wenn history.state noch der eigene
//     Eintrag ist: Ein Kategorie-Link im Handy-Menü schließt das Menü und springt im selben
//     Tipp zum Anker – dieser Sprung darf nicht rückgängig gemacht werden.
//   - Handy (≤ 850 px): Warenkorb → Kasse passiert in einem Schritt (Warenkorb zu, Kasse auf).
//     Der Warenkorb-Eintrag bleibt dann ruhend liegen, die Kasse bekommt einen zweiten.
//     Kasse → „Zurück“ → Warenkorb wieder auf → „Zurück“ → Karte. Am PC (Warenkorb steht fest
//     am Rand): Kasse → „Zurück“ → Karte.
//   - Geht beim Schließen der Kasse das Bestätigungsfenster (#dankeModal) auf, bleibt ein
//     Eintrag als Halt stehen: Das erste „Zurück“ schließt dann nichts (dankeSchliessen wird
//     nie ausgelöst, der Warenkorb bleibt), erst das nächste verlässt die Seite. Schließt der
//     Gast das Fenster selbst, verschwindet der Halt wieder.
//   - Übrig gebliebene Einträge (Rückkehr von Stripe per Browser-Zurück mit frisch geladener
//     Seite, „Vorwärts“ nach „Zurück“, Menü-Link) haben keine offene Ebene mehr: Sie werden
//     still übersprungen. Ist nichts offen, verhält sich „Zurück“ wie bisher.
// Öffnen und Schließen erkennt ein MutationObserver auf style/class der Ebenen; die Öffnen-
// und Schließen-Funktionen in index.html bleiben, wie sie sind. Die Suche und das
// Bestätigungsfenster selbst sind keine Ebenen. Nichts gespeichert, kein Service Worker.
//
// Reiner Kern (erstelleSteuerung) mit übergebenem Verlauf und Ebenen für Browser und
// node --test (test/zurueck.test.js).
//
// Anschlussstellen (Marker OPT:ZURUECK):
//   index.html  <script src="zurueck.js"> und Zurueck.starten() im Block OPT:ANSCHLUSS.
//   .github/workflows/deploy.yml  zurueck.js steht auf der Erlaubt-Liste für GitHub Pages.
(function (wurzel) {
  'use strict';

  // Ebenen der Bestellseite, oberste zuerst. schliessen/wiederOeffnen: Namen der Funktionen
  // in index.html (erst beim Aufruf nachgeschlagen, auch wenn sie später umwickelt werden).
  // offen: 'sichtbar' = berechnetes display ist nicht 'none'; 'klasse:<name>' = Klasse gesetzt.
  const EBENEN = [
    { id: 'legalOv',         schliessen: 'closeLegal' },
    { id: 'pizzaPopup',      schliessen: 'closePizzaPopup' },
    { id: 'pastaPopup',      schliessen: 'closePastaPopup' },
    { id: 'saladPopup',      schliessen: 'closeSaladPopup' },
    { id: 'quickPopup',      schliessen: 'closeQuickPopup' },
    { id: 'fleischPopup',    schliessen: 'closeFleischPopup' },
    { id: 'pbPopup',         schliessen: 'closePbPopup' },
    { id: 'dipPopup',        schliessen: 'closeDipPopup' },
    { id: 'famPizzaPopup',   schliessen: 'closeFamPopup' },
    { id: 'upsellModal',     schliessen: 'closeUpsellModal' },
    { id: 'checkoutModal',   schliessen: 'closeCheckoutModal' },
    { id: 'mobileCartPanel', schliessen: 'closeMobileCartOverlay',
      wiederOeffnen: { funktion: 'openMobileCartOverlay', maxBreite: 850 } },
    { id: 'mobileMenuPanel', schliessen: 'toggleMobileMenu', offen: 'klasse:open' },
  ];
  // Fenster, die beim Schließen einer Ebene einen Halt-Eintrag stehen lassen
  const HALTEN = ['dankeModal'];

  function tiefeAus(state) {
    return state && typeof state.dreamTiefe === 'number' && state.dreamTiefe > 0 ? state.dreamTiefe : 0;
  }

  /**
   * Zustandsautomat ohne Browser.
   * @param {object} o
   * @param {{ pushState(s, t), back(), go(n), state }} o.verlauf   wie window.history
   * @param {Array<{ id, istOffen(): boolean, schliessen(), wiederOeffnen?(): boolean }>} o.ebenen  oberste zuerst
   * @param {Array<{ id, istOffen(): boolean }>} [o.halten]
   * @param {(fn) => void} [o.spaeter]   Standard setTimeout(fn, 0)
   */
  function erstelleSteuerung(o) {
    const verlauf = o.verlauf;
    const ebenen = o.ebenen || [];
    const halten = o.halten || [];
    const spaeter = o.spaeter || function (fn) { setTimeout(fn, 0); };
    const nachId = {};
    ebenen.forEach(function (e) { nachId[e.id] = e; });
    const haltNachId = {};
    halten.forEach(function (h) { haltNachId[h.id] = h; });

    // Eigene Einträge, unterster zuerst. art: 'offen' | 'ruhend' (Warenkorb unter der Kasse) | 'halt'
    let stapel = [];
    let tiefe = tiefeAus(verlauf.state);   // Tiefe des aktuellen Verlaufseintrags
    let ueberspringen = 0;                 // popstate-Ereignisse aus eigenem back()/go()
    let ausstehend = null;                 // { erwartet, n }: noch wegzunehmende Einträge
    let auftragNr = 0;

    function offen(e) { try { return Boolean(e.istOffen()); } catch (err) { return false; } }
    function haltOffen(id) { const h = haltNachId[id]; return Boolean(h && offen(h)); }
    function hatEintrag(id) { return stapel.some(function (s) { return s.id === id && s.art !== 'halt'; }); }
    function oben() { return stapel[stapel.length - 1] || null; }

    function eintragAnlegen(id) {
      tiefe += 1;
      verlauf.pushState({ dreamTiefe: tiefe }, '');
      stapel.push({ id: id, tiefe: tiefe, art: 'offen' });
    }

    function wegnehmenPlanen(n) {
      if (n <= 0) return;
      if (ausstehend) ausstehend.n += n;
      else ausstehend = { erwartet: tiefe, n: n };
      const nr = ++auftragNr;
      spaeter(function () {
        if (nr !== auftragNr || !ausstehend) return;
        const a = ausstehend;
        ausstehend = null;
        // Nur wenn noch der eigene Eintrag oben steht (Menü-Link: der Ankersprung bleibt)
        if (tiefeAus(verlauf.state) !== a.erwartet) return;
        ueberspringen += 1;
        tiefe = a.erwartet - a.n;
        if (a.n === 1) verlauf.back(); else verlauf.go(-a.n);
      });
    }

    /** Nach jeder Änderung an den Ebenen (MutationObserver) */
    function abgleichen() {
      const offenIds = ebenen.filter(offen).map(function (e) { return e.id; });
      const istAuf = function (id) { return offenIds.indexOf(id) >= 0; };
      // Neu aufgegangen (Liste oberste zuerst → unterste zuerst anlegen)
      const neu = offenIds.filter(function (id) { return !hatEintrag(id); }).reverse();
      // Ruhender Eintrag wieder offen (Warenkorb nach „Zurück“ aus der Kasse)
      stapel.forEach(function (s) { if (s.art === 'ruhend' && istAuf(s.id)) s.art = 'offen'; });

      // Zugegangen: Wechsel in einem Schritt → ruhend (mit wiederOeffnen), sonst erledigt
      stapel.forEach(function (s) {
        if (s.art !== 'offen' || istAuf(s.id)) return;
        const e = nachId[s.id];
        if (neu.length && e && e.wiederOeffnen) s.art = 'ruhend';
        else s.art = 'zu';
      });
      // Oben liegende erledigte Einträge abtragen: zu, ruhend ohne offene Ebene darüber, Halt ohne Fenster
      const abgetragen = [];
      while (stapel.length) {
        const s = oben();
        const weg = s.art === 'zu' || (s.art === 'ruhend' && !neu.length) || (s.art === 'halt' && !haltOffen(s.id));
        if (!weg) break;
        abgetragen.push(stapel.pop());
      }
      // Weiter unten Geschlossenes (unter einer offenen Ebene): Eintrag bleibt tot liegen,
      // „Zurück“ überspringt ihn später.
      stapel = stapel.filter(function (s) { return s.art !== 'zu'; });

      // Neue Ebenen übernehmen zuerst die gerade frei gewordenen Einträge (Wechsel in einem Schritt)
      const frei = abgetragen.map(function (s) { return s.tiefe; }).sort(function (a, b) { return a - b; });
      neu.forEach(function (id) {
        if (frei.length) {
          stapel.push({ id: id, tiefe: frei.shift(), art: 'offen' });
        } else if (ausstehend && tiefeAus(verlauf.state) === ausstehend.erwartet) {
          // Geplantes Wegnehmen noch nicht gelaufen: den untersten davon übernehmen,
          // nur die darüber werden noch weggenommen
          const t = ausstehend.erwartet - ausstehend.n + 1;
          ausstehend.n -= 1;
          if (ausstehend.n === 0) { ausstehend = null; auftragNr++; }
          stapel.push({ id: id, tiefe: t, art: 'offen' });
        } else {
          eintragAnlegen(id);
        }
      });
      if (!frei.length) return;
      // Bestätigungsfenster offen: untersten frei gewordenen Eintrag als Halt behalten
      const halt = halten.filter(function (h) { return offen(h); })[0];
      if (halt && !stapel.length) {
        stapel.push({ id: halt.id, tiefe: frei.shift(), art: 'halt' });
      }
      wegnehmenPlanen(frei.length);
    }

    /** popstate: Zurück (oder Vorwärts) im Browser */
    function beimZurueck(state) {
      const d = tiefeAus(state);
      ausstehend = null; auftragNr++;
      if (ueberspringen > 0) {
        ueberspringen -= 1;
        tiefe = d;
        totUeberspringen(d);
        return;
      }
      tiefe = d;
      // Alles über dem Ziel schließen, oberste zuerst
      const zu = [];
      while (stapel.length && oben().tiefe > d) zu.push(stapel.pop());
      zu.forEach(function (s) {
        if (s.art !== 'offen') return;
        const e = nachId[s.id];
        if (e && offen(e)) { try { e.schliessen(); } catch (err) { /* Seite bleibt bedienbar */ } }
      });
      const s = oben();
      if (s && s.tiefe === d && s.art === 'ruhend') {
        const e = nachId[s.id];
        let auf = false;
        try { auf = Boolean(e && e.wiederOeffnen && e.wiederOeffnen()); } catch (err) { auf = false; }
        if (auf) s.art = 'offen'; else stapel.pop();
      }
      totUeberspringen(d);
    }

    // Eintrag ohne offene Ebene (übrig nach Stripe, „Vorwärts“): still einen weiter zurück
    function totUeberspringen(d) {
      if (d <= 0) return;
      if (stapel.some(function (s) { return s.tiefe === d; })) return;
      ueberspringen += 1;
      verlauf.back();
    }

    return {
      abgleichen: abgleichen,
      beimZurueck: beimZurueck,
      /** Für Tests und Fehlersuche */
      zustand: function () {
        return { tiefe: tiefe, ueberspringen: ueberspringen,
                 stapel: stapel.map(function (s) { return { id: s.id, tiefe: s.tiefe, art: s.art }; }) };
      },
    };
  }

  const api = { EBENEN: EBENEN, HALTEN: HALTEN, tiefeAus: tiefeAus, erstelleSteuerung: erstelleSteuerung, steuerung: null };

  /** Browser-Anschluss. @param {{ ebenen?, halten? }} [o]  Standard: EBENEN / HALTEN dieser Seite */
  api.starten = function starten(o) {
    if (typeof document === 'undefined' || typeof window === 'undefined' || !window.history ||
        typeof window.history.pushState !== 'function' || typeof MutationObserver === 'undefined') return;
    if (api.steuerung) return;
    o = o || {};
    function sichtbar(el) {
      if (!el) return false;
      if (el.style.display === 'none') return false;
      try { return window.getComputedStyle(el).display !== 'none'; } catch (err) { return el.style.display !== ''; }
    }
    function funktion(name) { return typeof window[name] === 'function' ? window[name] : null; }

    const ebenen = [];
    (o.ebenen || EBENEN).forEach(function (def) {
      const el = document.getElementById(def.id);
      if (!el) return;
      const klasse = def.offen && def.offen.indexOf('klasse:') === 0 ? def.offen.slice(7) : '';
      const e = {
        id: def.id, el: el,
        istOffen: klasse ? function () { return el.classList.contains(klasse); } : function () { return sichtbar(el); },
        schliessen: function () { const f = funktion(def.schliessen); if (f) f(); },
      };
      if (def.wiederOeffnen) {
        e.wiederOeffnen = function () {
          const w = def.wiederOeffnen;
          if (w.maxBreite && window.innerWidth > w.maxBreite) return false;
          const f = funktion(w.funktion);
          if (!f) return false;
          f();
          return e.istOffen();
        };
      }
      ebenen.push(e);
    });
    const halten = [];
    (o.halten || HALTEN).forEach(function (id) {
      const el = document.getElementById(id);
      if (el) halten.push({ id: id, el: el, istOffen: function () { return sichtbar(el); } });
    });

    const st = erstelleSteuerung({ verlauf: window.history, ebenen: ebenen, halten: halten });
    api.steuerung = st;
    const beobachter = new MutationObserver(function () { st.abgleichen(); });
    ebenen.concat(halten).forEach(function (e) {
      beobachter.observe(e.el, { attributes: true, attributeFilter: ['style', 'class'] });
    });
    window.addEventListener('popstate', function (ev) { st.beimZurueck(ev.state); });
    window.addEventListener('pageshow', function () { st.abgleichen(); });
    st.abgleichen();
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.Zurueck = api;
})(typeof window !== 'undefined' ? window : this);
