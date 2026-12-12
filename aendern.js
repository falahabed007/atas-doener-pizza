// ═══ „ÄNDERN“ IM WARENKORB (Abed, 12.12.2026) ═══
// Ein Gericht im Warenkorb lässt sich nachträglich ändern: Der Knopf „Ändern“ an der Zeile öffnet
// dasselbe Auswahlfenster wie beim Hinzufügen, schon ausgefüllt (Größe, Extras, Dips, Auswahl,
// Anmerkung). „Änderung speichern“ ersetzt die Zeile, die Menge bleibt. Wird die Zeile dabei gleich
// einer anderen, werden beide zusammengelegt.
// So funktioniert es, ohne index.html umzubauen:
//   - Die Öffner der Karte (openPizza(this), openPasta(this), …) werden umhüllt: Die Seite merkt
//     sich, welche Karte welches Fenster geöffnet hat.
//   - speiseInWarenkorb() wird umhüllt: Vor dem Hinzufügen wird die Auswahl im Fenster abgelesen
//     und zur Zeile gemerkt – in einem eigenen Speicher (localStorage, Schlüssel nach Zeilen-id),
//     NICHT an der Zeile selbst. Was zum Server geht, bleibt damit genau wie vorher.
//   - Nach renderWarenkorb()/renderMobileCartOverlay() bekommt jede Zeile mit gemerkter Auswahl
//     den Knopf. Keinen Knopf: Gratis-Zeilen, „Dazu noch etwas?“, Baukasten, „Erneut bestellen“
//     und Zeilen von vor dem Einbau (dafür ist nichts gemerkt).
//   - Gratis-Regeln (addFreePizzaIfNeeded / addFreeDrinkIfNeeded) laufen nach dem Ändern erneut.
(function () {
  'use strict';
  if (window.warenkorbAendern) return;   // doppelt eingebunden: nur einmal laufen
  const SPEICHER = 'fluevate-aendern-v1';
  // Hinzufügen-Knopf der Fenster (Familienpizza: confirmFamSelection ruft speiseInWarenkorb)
  const HINZU = '[onclick*="speiseInWarenkorb"], [onclick*="confirmFamSelection"]';
  let offen = null;      // { karte, fn } – zuletzt über die Karte geöffnetes Fenster
  let sitzung = null;    // laufende Änderung: { item, fenster, knopfText, warKorbOffen, beobachter }
  let merk = lesen();    // { [zeilen-id]: { k: Kartenschlüssel, f: Öffner, w: Auswahl } }

  function lesen() { try { return JSON.parse(localStorage.getItem(SPEICHER) || '{}') || {}; } catch (e) { return {}; } }
  function schreiben() { try { localStorage.setItem(SPEICHER, JSON.stringify(merk)); } catch (e) {} }
  function korb() { try { return Array.isArray(warenkorb) ? warenkorb : []; } catch (e) { return []; } }
  function sichtbar(el) { return !!el && el.style.display === 'flex'; }
  function istGesperrt(i) { return !i || i.isFree || i.upsell || i.promoDrink; }

  // ── Karte ─────────────────────────────────────────────────────────────
  function karteVon(el) { return (el && el.closest && el.closest('.product-item')) || el; }
  function schluessel(karte) {
    const h = karte && karte.querySelector && karte.querySelector('h3');
    return h ? (karte.dataset.itemNum || '') + '|' + h.innerText.trim() : null;
  }
  function karteSuchen(k) {
    for (const c of document.querySelectorAll('.product-item')) if (schluessel(c) === k) return c;
    return null;
  }
  function ziel(karte, fn) {
    const s = '[onclick*="' + fn + '("]';
    return karte.matches(s) ? karte : (karte.querySelector(s) || karte);
  }

  // ── Fenster: Auswahl ablesen und wieder einsetzen ─────────────────────
  // Das offene Fenster ist das sichtbare (display:flex) Element um den Hinzufügen-Knopf.
  function offenesFenster() {
    for (const b of document.querySelectorAll(HINZU)) {
      for (let e = b.parentElement; e && e !== document.body; e = e.parentElement) if (sichtbar(e)) return e;
    }
    return null;
  }
  function textOhnePreis(t) { return String(t || '').replace(/\+.*€/, '').replace(/\(.*\)/, '').replace(/\s+/g, ' ').trim(); }
  // Gruppe + Wert + Beschriftung: Werte wie "0", "1" kommen in mehreren Gruppen vor (ATAS: Soßen und „ohne …“).
  function boxName(b) {
    const l = b.closest('label');
    const text = textOhnePreis(l ? l.innerText : (b.nextElementSibling ? b.nextElementSibling.innerText : ''));
    return [b.name || '', b.value !== 'on' ? b.value : '', text].join('|');
  }
  function knopfName(b) { return b.id || textOhnePreis(b.innerText); }

  function ablesen(f) {
    const w = { s: [], a: [], b: [], z: {}, t: [] };
    f.querySelectorAll('select').forEach((s, i) => w.s.push([i, s.value]));
    f.querySelectorAll('.active[onclick]').forEach(b => w.a.push(knopfName(b)));
    f.querySelectorAll('input[type=checkbox]:checked, input[type=radio]:checked').forEach(b => w.b.push(boxName(b)));
    f.querySelectorAll('[id*="qty"]').forEach(z => {
      const n = parseInt(z.innerText, 10);
      if (z.id && !isNaN(n) && n > 0) w.z[z.id] = n;
    });
    f.querySelectorAll('textarea, input[type=text]').forEach((t, i) => { if (t.value.trim()) w.t.push([i, t.value]); });
    return w;
  }

  function einsetzen(f, w) {
    // Reihenfolge zählt: Auswahllisten und Größe bauen die Extras neu auf, erst danach anhaken.
    const sel = f.querySelectorAll('select');
    (w.s || []).forEach(([i, v]) => {
      const s = sel[i];
      if (s && s.value !== v && [...s.options].some(o => o.value === v)) { s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    (w.a || []).forEach(name => {
      const b = [...f.querySelectorAll('[onclick]')].find(x => knopfName(x) === name);
      if (b && !b.classList.contains('active')) b.click();
    });
    const soll = new Set(w.b || []);
    f.querySelectorAll('input[type=checkbox], input[type=radio]').forEach(b => {
      const an = soll.has(boxName(b));
      if (b.type === 'radio' ? (an && !b.checked) : (an !== b.checked)) b.click();
    });
    Object.entries(w.z || {}).forEach(([id, n]) => {
      const z = document.getElementById(id);
      if (!z || !f.contains(z)) return;
      const plus = [...z.parentElement.querySelectorAll('[onclick]')].find(x => /,\s*1\s*\)/.test(x.getAttribute('onclick')));
      for (let k = parseInt(z.innerText, 10) || 0; plus && k < n && k < 50; k++) plus.click();
    });
    const txt = f.querySelectorAll('textarea, input[type=text]');
    (w.t || []).forEach(([i, v]) => { const t = txt[i]; if (t) { t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); } });
  }

  // ── Änderung: Sitzung ─────────────────────────────────────────────────
  function knopfBeschriften(f) {
    const b = f.querySelector(HINZU);
    if (!b) return null;
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeValue.trim() && !/€/.test(n.nodeValue)) {
        const alt = n.nodeValue;
        n.nodeValue = alt.replace(alt.trim(), 'Änderung speichern');
        return () => { n.nodeValue = alt; };
      }
    }
    return null;
  }

  function sitzungEnde() {
    if (!sitzung) return;
    const s = sitzung; sitzung = null;
    if (s.beobachter) s.beobachter.disconnect();
    if (s.knopfText) s.knopfText();
  }

  function korbOffen() { return sichtbar(document.getElementById('mobileCartPanel')); }

  window.warenkorbAendern = function (index) {
    const item = korb()[index];
    const m = item && merk[item.id];
    const karte = m && karteSuchen(m.k);
    if (!karte || istGesperrt(item) || typeof window[m.f] !== 'function') return;
    sitzungEnde();
    const warKorbOffen = korbOffen();
    if (warKorbOffen && typeof closeMobileCartOverlay === 'function') closeMobileCartOverlay();
    window[m.f](ziel(karte, m.f));
    const f = offenesFenster();
    if (!f) {   // Fenster blieb zu (z. B. Mittagsmenü nach 14:30, Hinweis kommt von der Seite): Warenkorb wieder auf
      if (warKorbOffen && typeof openMobileCartOverlay === 'function') openMobileCartOverlay();
      return;
    }
    einsetzen(f, m.w);
    sitzung = { item, fenster: f, warKorbOffen, knopfText: knopfBeschriften(f) };
    sitzung.beobachter = new MutationObserver(() => { if (!sichtbar(f)) sitzungEnde(); });
    sitzung.beobachter.observe(f, { attributes: true, attributeFilter: ['style', 'class'] });
  };

  // ── Hüllen ────────────────────────────────────────────────────────────
  function oeffnerHuellen() {
    const namen = new Set();
    document.querySelectorAll('[onclick*="(this)"]').forEach(el => {
      const m = /^\s*(open\w+)\(this\)/.exec(el.getAttribute('onclick'));
      if (m) namen.add(m[1]);
    });
    namen.forEach(fn => {
      const orig = window[fn];
      if (typeof orig !== 'function' || orig.__aendern) return;
      const huelle = function (el) {
        sitzungEnde();
        offen = { karte: karteVon(el), fn };
        return orig.apply(this, arguments);
      };
      huelle.__aendern = true;
      window[fn] = huelle;
    });
  }

  function speichernHuellen() {
    const orig = window.speiseInWarenkorb;
    if (typeof orig !== 'function' || orig.__aendern) return;
    const huelle = function () {
      const f = offenesFenster();
      const w = f ? ablesen(f) : null;
      const k = offen && schluessel(offen.karte);
      const vorher = new Map(korb().map(i => [i, i.qty || 1]));
      const s = sitzung && sitzung.fenster === f && korb().includes(sitzung.item) ? sitzung : null;
      const r = orig.apply(this, arguments);
      // Welche Zeile ist dazugekommen oder gewachsen?
      const neu = korb().find(i => !istGesperrt(i) && (!vorher.has(i) || (i.qty || 1) > vorher.get(i)));
      if (neu && s) {
        const alt = s.item, mengeAlt = vorher.get(alt) || 1;
        if (neu === alt) {
          neu.qty = mengeAlt;                                       // nichts verändert gespeichert
        } else {
          const pos = korb().indexOf(alt);
          korb().splice(pos, 1);
          delete merk[alt.id];
          if (vorher.has(neu)) neu.qty = (neu.qty || 1) + mengeAlt - 1;   // gleich einer anderen Zeile: zusammenlegen
          else { neu.qty = mengeAlt; korb().splice(korb().indexOf(neu), 1); korb().splice(Math.min(pos, korb().length), 0, neu); }
        }
        if (typeof neu.basePreis === 'number') neu.preis = neu.basePreis * neu.qty;
        if (typeof addFreePizzaIfNeeded === 'function') addFreePizzaIfNeeded();
        if (typeof addFreeDrinkIfNeeded === 'function') addFreeDrinkIfNeeded();
      }
      if (neu && k && w && offen) merk[neu.id] = { k, f: offen.fn, w };
      const warKorbOffen = s && s.warKorbOffen;
      sitzungEnde();
      schreiben();
      if (s) {
        if (typeof renderWarenkorb === 'function') renderWarenkorb();
        if (warKorbOffen && typeof openMobileCartOverlay === 'function') openMobileCartOverlay();
      } else alleKnoepfe();   // die Seite hat schon gezeichnet, bevor die Wahl gemerkt war
      return r;
    };
    huelle.__aendern = true;
    window.speiseInWarenkorb = huelle;
  }

  // ── Knopf an den Zeilen ───────────────────────────────────────────────
  const KNOPF_CSS = '.aendern-knopf{background:none;border:0;padding:2px 0;margin:2px 0 0;font:inherit;font-size:12px;' +
    'font-weight:600;color:inherit;opacity:.75;text-decoration:underline;cursor:pointer;display:inline-block}' +
    '.aendern-knopf:hover{opacity:1}';

  function knoepfe(container, muster) {
    if (!container) return;
    const ids = new Set(korb().map(i => String(i.id)));
    let geloescht = false;
    Object.keys(merk).forEach(id => { if (!ids.has(id)) { delete merk[id]; geloescht = true; } });
    if (geloescht) schreiben();
    korb().forEach((item, index) => {
      const m = merk[item.id];
      if (istGesperrt(item) || !m || !karteSuchen(m.k)) return;
      const ctl = container.querySelector('[onclick^="' + muster + '(' + index + ',"], [onclick^="' + muster + '(' + index + ')"]');
      if (!ctl) return;
      let zeile = ctl;
      while (zeile.parentElement && zeile.parentElement !== container) zeile = zeile.parentElement;
      if (zeile.querySelector('.aendern-knopf')) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'aendern-knopf';
      b.textContent = '✎ Ändern';
      b.setAttribute('aria-label', 'Ändern: ' + item.name);
      b.addEventListener('click', ev => { ev.stopPropagation(); window.warenkorbAendern(index); });
      // Zeile als Reihe (Text links, Menge rechts): Knopf unter Name und Preis, sonst ans Ende der Zeile
      const st = getComputedStyle(zeile);
      const ort = st.display.includes('flex') && st.flexDirection.startsWith('row') && zeile.firstElementChild && !zeile.firstElementChild.contains(ctl)
        ? zeile.firstElementChild : zeile;
      if (ort !== zeile) b.style.display = 'block';
      ort.appendChild(b);
    });
  }

  function alleKnoepfe() {
    knoepfe(document.getElementById('cart-items'), 'artikelQtyChange');
    knoepfe(document.getElementById('mobileCartItems'), 'artikelQtyChangeMobile');
  }

  function renderHuellen(name, containerId, muster) {
    const orig = window[name];
    if (typeof orig !== 'function' || orig.__aendern) return;
    const huelle = function () {
      const r = orig.apply(this, arguments);
      knoepfe(document.getElementById(containerId), muster);
      return r;
    };
    huelle.__aendern = true;
    window[name] = huelle;
  }

  function start() {
    const st = document.createElement('style');
    st.textContent = KNOPF_CSS;
    document.head.appendChild(st);
    oeffnerHuellen();
    speichernHuellen();
    renderHuellen('renderWarenkorb', 'cart-items', 'artikelQtyChange');
    renderHuellen('renderMobileCartOverlay', 'mobileCartItems', 'artikelQtyChangeMobile');
    alleKnoepfe();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
