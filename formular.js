// ═══ BESTELLFORMULAR: Pflichtfelder am Feld prüfen, Zahlart als Kacheln ═══
// 1. Pflichtangaben (Vorname, Nachname, Telefon, E-Mail, bei Lieferung Straße und
//    Hausnummer) werden vor dem Absenden geprüft. Statt eines alert() steht die Meldung
//    direkt unter dem Feld, das Feld ist markiert (aria-invalid), und die Seite springt
//    zum ersten fehlerhaften Feld. Tippt der Gast, verschwindet die Meldung.
// 2. Zahlart: Das Auswahlfeld #c-zahlung bleibt das „Wahrheitsfeld“, das alle bisherigen
//    Stellen lesen und setzen (applyZahlungsarten, processOrder, togglePaymentLogos). Es
//    wird nur versteckt; daneben stehen gut tippbare Kacheln (echte Radio-Felder, mit
//    Tastatur bedienbar), Online-Zahlung zuerst. Die Kacheln spiegeln genau die Optionen,
//    die das Auswahlfeld gerade anbietet (nicht versteckt, nicht gesperrt). Bleibt nur
//    eine übrig (nur Barzahlung), verschwinden die Kacheln und der vorhandene Hinweis
//    #zahlung-hinweis steht da wie bisher. Vorausgewählt bleibt, was die Seite heute
//    wählt, außer der Gast hat eine Zahlart gemerkt (merken.js) und noch nichts angetippt.
// 3. Straße mit Hausnummer im Straßenfeld (Autofill des Browsers füllt oft beides in
//    eine Zeile): ist das Hausnummer-Feld leer, wird die Nummer dorthin verschoben.
//
// Reine Funktionen (pruefen, strasseTeilen, kachelText, reihenfolge) für Browser und
// node --test (test/formular.test.js).
//
// Anschlussstellen (Marker OPT:FORMULAR):
//   index.html  Felder mit name/autocomplete/inputmode/enterkeyhint und *, der Kasten
//               #zahlart-kacheln unter #c-zahlung, Formular.abgleichen() in
//               togglePaymentLogos, Formular.pruefenUndZeigen(art) am Anfang von
//               processOrder (die alten alert-Prüfungen bleiben dahinter als Rückfall),
//               Formular.starten({…}) im Block OPT:ANSCHLUSS (mit werbung: 'c-werbung', OPT:WERBUNG).
//   Pages       formular.js steht auf der Erlaubt-Liste.
(function (wurzel) {
  'use strict';

  const TEXTE = {
    vorname: 'Bitte gib deinen Vornamen ein.',
    nachname: 'Bitte gib deinen Nachnamen ein.',
    telefon: 'Bitte gib eine Telefonnummer ein, unter der wir dich erreichen.',
    email: 'Bitte gib eine gültige E-Mail-Adresse ein (für die Bestellbestätigung).',
    emailWerbung: 'Bitte gib eine gültige E-Mail-Adresse ein (für die Bestellbestätigung und die Angebote per E-Mail).',
    strasse: 'Bitte gib die Straße ein.',
    hausnummer: 'Bitte gib die Hausnummer ein.',
  };
  const ONLINE = ['stripe', 'paypal'];

  function t(x) { return typeof x === 'string' ? x.trim() : ''; }

  /**
   * Pflichtangaben prüfen.
   * @param {{vorname, nachname, telefon, email, strasse, hausnummer, werbung}} w  Feldwerte
   *   (werbung: true, wenn „Angebote per E-Mail“ gesetzt ist – dann nennt die Meldung beides)
   * @param {'lieferung'|'abholung'} art
   * @returns {{ feld: string, text: string }[]}  in Reihenfolge des Formulars
   */
  function pruefen(w, art) {
    const v = w || {};
    const fehler = [];
    if (!t(v.vorname)) fehler.push({ feld: 'vorname', text: TEXTE.vorname });
    if (!t(v.nachname)) fehler.push({ feld: 'nachname', text: TEXTE.nachname });
    if ((t(v.telefon).match(/\d/g) || []).length < 6) fehler.push({ feld: 'telefon', text: TEXTE.telefon });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t(v.email))) fehler.push({ feld: 'email', text: v.werbung === true ? TEXTE.emailWerbung : TEXTE.email });
    if (art === 'lieferung') {
      if (!t(v.strasse)) fehler.push({ feld: 'strasse', text: TEXTE.strasse });
      if (!t(v.hausnummer)) fehler.push({ feld: 'hausnummer', text: TEXTE.hausnummer });
    }
    return fehler;
  }

  /** "Kamener Str. 178a" → { strasse: "Kamener Str.", hausnummer: "178a" }, sonst null */
  function strasseTeilen(text) {
    const m = /^(.*\S)\s+(\d{1,4}\s?[a-zA-Z]?(?:\s?[-/]\s?\d{1,4}\s?[a-zA-Z]?)?)$/.exec(t(text));
    if (!m || !/[a-zA-ZäöüÄÖÜß]/.test(m[1])) return null;
    return { strasse: m[1], hausnummer: m[2].replace(/\s+/g, '') };
  }

  /** Beschriftung einer Kachel */
  function kachelText(wert, optionText) {
    if (wert === 'stripe') return { titel: 'Online bezahlen', unter: 'Karte, Apple Pay, Google Pay' };
    if (wert === 'paypal') return { titel: 'PayPal', unter: 'Mit deinem PayPal-Konto' };
    if (wert === 'bar') return { titel: 'Bar bei Übergabe', unter: 'Zahlung bei Lieferung oder Abholung' };
    return { titel: t(optionText).replace(/^[^\p{L}\p{N}]+/u, '') || wert, unter: '' };
  }

  /** Online-Zahlarten zuerst, sonst Reihenfolge des Auswahlfelds */
  function reihenfolge(werte) {
    const liste = Array.isArray(werte) ? werte.slice() : [];
    return liste.filter(w => ONLINE.includes(w)).concat(liste.filter(w => !ONLINE.includes(w)));
  }

  const api = { TEXTE, pruefen, strasseTeilen, kachelText, reihenfolge, abgleichen() {}, pruefenUndZeigen() { return true; } };

  /**
   * @param {object} o
   *   felder      { vorname: 'c-vorname', … } IDs der Pflichtfelder
   *   zahlung     ID des Auswahlfelds (Wahrheitsfeld), z. B. 'c-zahlung'
   *   kacheln     ID des Kastens für die Kacheln
   *   werbung     ID des Häkchens „Angebote per E-Mail“ (optional, werbung.js)
   *   bevorzugt() gemerkte Zahlart oder ''
   *   angetippt() wird gerufen, wenn der Gast selbst eine Zahlart wählt
   */
  api.starten = function starten(o) {
    if (typeof document === 'undefined' || !o) return;
    const $ = id => id && document.getElementById(id);
    let selbstGewaehlt = false;

    function meldungsOrt(el) {
      // Vor- und Nachname stehen nebeneinander: Meldung unter die ganze Zeile
      const zeile = el.parentElement;
      return zeile && getComputedStyle(zeile).display === 'flex' && zeile.children.length > 1 ? zeile : el;
    }
    function weg(el) {
      el.removeAttribute('aria-invalid');
      el.classList.remove('feld-fehler');
      const m = document.getElementById(el.id + '-fehler');
      if (m) m.remove();
      const beschr = (el.getAttribute('aria-describedby') || '').split(' ').filter(x => x && x !== el.id + '-fehler');
      if (beschr.length) el.setAttribute('aria-describedby', beschr.join(' ')); else el.removeAttribute('aria-describedby');
    }
    function zeigen(fehler) {
      Object.keys(o.felder).forEach(k => { const el = $(o.felder[k]); if (el) weg(el); });
      let erstes = null;
      fehler.forEach(f => {
        const el = $(o.felder[f.feld]);
        if (!el) return;
        el.setAttribute('aria-invalid', 'true');
        el.classList.add('feld-fehler');
        const m = document.createElement('p');
        m.className = 'feld-meldung';
        m.id = el.id + '-fehler';
        m.textContent = f.text;
        const ort = meldungsOrt(el);
        // mehrere Meldungen unter derselben Zeile untereinander
        let nach = ort;
        while (nach.nextElementSibling && nach.nextElementSibling.classList.contains('feld-meldung')) nach = nach.nextElementSibling;
        nach.insertAdjacentElement('afterend', m);
        el.setAttribute('aria-describedby', ((el.getAttribute('aria-describedby') || '') + ' ' + m.id).trim());
        if (!erstes) erstes = el;
      });
      if (erstes) {
        erstes.scrollIntoView({ block: 'center', behavior: 'smooth' });
        erstes.focus({ preventScroll: true });
      }
    }
    api.pruefenUndZeigen = function (art) {
      try {
        const w = {};
        Object.keys(o.felder).forEach(k => { const el = $(o.felder[k]); w[k] = el ? el.value : ''; });
        const wb = $(o.werbung);   // OPT:WERBUNG – Häkchen „Angebote per E-Mail“
        w.werbung = Boolean(wb && wb.checked);
        const fehler = pruefen(w, art);
        zeigen(fehler);
        return fehler.length === 0;
      } catch (e) { return true; }   // im Zweifel prüfen die alten Zeilen dahinter
    };

    // ── Zahlart-Kacheln ──
    function angeboten(sel) {
      return Array.prototype.filter.call(sel.options, x => !x.disabled && !x.hidden);
    }
    api.abgleichen = function () {
      const sel = $(o.zahlung), box = $(o.kacheln);
      if (!sel || !box) return;
      const opts = angeboten(sel);
      const werte = reihenfolge(opts.map(x => x.value));
      if (werte.length < 2) {          // nur eine Zahlart: bisheriger Hinweis statt Kacheln
        box.hidden = true;
        sel.classList.add('zahlart-wahrheit');
        return;
      }
      // gemerkte Zahlart, solange der Gast nichts selbst angetippt hat
      const b = typeof o.bevorzugt === 'function' ? o.bevorzugt() : '';
      if (b && !selbstGewaehlt && werte.includes(b) && sel.value !== b) {
        sel.value = b;
        sel.dispatchEvent(new Event('change'));
      }
      sel.classList.add('zahlart-wahrheit');
      if (box.dataset.werte !== werte.join(',')) {
        box.dataset.werte = werte.join(',');
        box.innerHTML = '';
        werte.forEach(w => {
          const opt = opts.find(x => x.value === w);
          const k = kachelText(w, opt ? opt.textContent : w);
          const label = document.createElement('label');
          label.className = 'zahlart-kachel';
          const r = document.createElement('input');
          r.type = 'radio'; r.name = 'zahlart'; r.value = w;
          const text = document.createElement('span');
          text.className = 'zahlart-text';
          const ti = document.createElement('strong'); ti.textContent = k.titel;
          text.appendChild(ti);
          if (k.unter) { const u = document.createElement('small'); u.textContent = k.unter; text.appendChild(u); }
          label.appendChild(r); label.appendChild(text);
          r.addEventListener('change', function () {
            if (!r.checked) return;
            selbstGewaehlt = true;
            if (typeof o.angetippt === 'function') o.angetippt(w);
            sel.value = w;
            sel.dispatchEvent(new Event('change'));   // onchange="togglePaymentLogos()" wie bisher
          });
          box.appendChild(label);
        });
      }
      box.querySelectorAll('input[name="zahlart"]').forEach(r => {
        r.checked = r.value === sel.value;
        r.closest('.zahlart-kachel').classList.toggle('gewaehlt', r.checked);
      });
      box.hidden = false;
    };

    document.addEventListener('DOMContentLoaded', function () {
      Object.keys(o.felder).forEach(k => {
        const el = $(o.felder[k]);
        if (el) el.addEventListener('input', function () { if (el.getAttribute('aria-invalid')) weg(el); });
      });
      const st = $(o.felder.strasse), hn = $(o.felder.hausnummer);
      if (st && hn) st.addEventListener('change', function () {
        if (hn.value.trim()) return;
        const g = strasseTeilen(st.value);
        if (g) { st.value = g.strasse; hn.value = g.hausnummer; if (hn.getAttribute('aria-invalid')) weg(hn); }
      });
      api.abgleichen();
    });
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.Formular = api;
})(typeof window !== 'undefined' ? window : this);
