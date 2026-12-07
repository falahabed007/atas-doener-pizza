// ═══ „WIE LETZTES MAL“: Bestellung und Adresse auf Wunsch auf dem Gerät merken ═══
// Im Bestellformular steht das Häkchen „Für nächstes Mal merken“ (standardmäßig aus).
// Nur wenn der Gast es setzt, speichert die Seite NACH einer wirklich abgeschlossenen
// Bestellung im localStorage dieses Geräts: die Positionen (Name, Größe/Extras als Namen,
// Menge, Anmerkung, keine Preise), die Bestellart, den Zeitpunkt und die Formulardaten
// (Vorname, Nachname, Telefon, E-Mail, Straße, Hausnummer, Liefergebiet, Zahlart).
//   - Barzahlung: sobald /api/orders die Bestellung angenommen hat.
//   - Online-Zahlung: vor der Weiterleitung liegt der Eintrag nur im sessionStorage
//     dieses Tabs (stirbt mit dem Tab); erst wenn die Statusabfrage nach der Rückkehr
//     paymentStatus "paid" meldet, wandert er in den localStorage. Abgebrochen oder
//     abgelehnt: gelöscht.
// Häkchen raus oder „Gemerkte Daten löschen“: sofort gelöscht. Älter als 180 Tage:
// beim Laden gelöscht. Gibt es einen Eintrag, ist das Häkchen beim nächsten Mal gesetzt.
//
// Über der Karte erscheint dann die Leiste „Wie letztes Mal? 2× Margherita (28 cm), …“
// mit „In den Warenkorb“ und ✕ (Wegklicken gilt nur für diesen Seitenaufruf). Ist der
// Gast im Kundenkonto angemeldet, kann die Leiste auch seine jüngste Bestellung aus
// /api/account/orders zeigen (ohne Gerätespeicher); es gilt die jüngere der beiden.
// Der Knopf nutzt denselben Weg wie „Erneut bestellen“ (Nachbestellen.inWarenkorb in
// index.html: Preise aus der heutigen Karte, Weggefallenes wird gemeldet).
// Vorbelegen beim Öffnen des Formulars: nur leere Felder, nie Getipptes überschreiben;
// das Kundenkonto füllt vorher (Profil geht vor).
//
// Reine Funktionen (bereinigen, zuAlt, eintragBauen, kurztext, anzeigeName,
// alsBestellPositionen, ausKontoBestellung) für Browser und node --test (test/merken.test.js).
//
// Anschlussstellen (Marker OPT:MERKEN):
//   index.html  <div id="wie-letztes-mal"> über dem Kartenblock (OPT:VOR-KARTE), das
//               Häkchen #c-merken mit #c-merken-loeschen im Formular, Merken.starten({…})
//               im Block OPT:ANSCHLUSS, Merken.nachBestellung() nach Erfolg der
//               Barbestellung, Merken.vorDerZahlung(token) vor der Weiterleitung zu
//               Stripe, Merken.zahlungsstand(d, token) in warteTick,
//               Merken.zahlungAbgebrochen() bei ?payment=cancelled,
//               Nachbestellen.inWarenkorb im Skript ERNEUT BESTELLEN.
//   Pages       merken.js steht auf der Erlaubt-Liste.
(function (wurzel) {
  'use strict';

  const MAX_ALTER_TAGE = 180;
  const TAG = 24 * 60 * 60 * 1000;
  const FELDER = ['vorname', 'nachname', 'telefon', 'email', 'strasse', 'hausnummer', 'ort', 'zahlung'];
  const ARTEN = ['lieferung', 'abholung'];

  function text(x, max) { return typeof x === 'string' ? x.trim().slice(0, max || 120) : ''; }
  function menge(q) {
    const n = Math.floor(Number(q));
    return Number.isFinite(n) && n >= 1 ? Math.min(n, 99) : 1;
  }

  /** Ist der Eintrag älter als 180 Tage (oder ohne Zeitpunkt)? */
  function zuAlt(eintrag, jetzt) {
    const ts = eintrag && Number(eintrag.ts);
    if (!Number.isFinite(ts) || ts <= 0) return true;
    return Number(jetzt) - ts > MAX_ALTER_TAGE * TAG;
  }

  function positionBereinigen(p) {
    if (!p || typeof p !== 'object') return null;
    const name = text(p.name, 160);
    if (!name || /\(GRATIS\)$/.test(name)) return null;
    const extras = (Array.isArray(p.extras) ? p.extras : []).map(e => text(e, 80)).filter(Boolean).slice(0, 30);
    return { name, extras, qty: menge(p.qty), note: text(p.note, 150) };
  }

  /**
   * Gespeicherten Eintrag prüfen: nur bekannte Felder, Längen begrenzt, keine Preise.
   * @returns {object|null} bereinigter Eintrag oder null (kaputt, leer, zu alt)
   */
  function bereinigen(roh, jetzt) {
    if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return null;
    if (zuAlt(roh, jetzt)) return null;
    const positionen = (Array.isArray(roh.positionen) ? roh.positionen : []).map(positionBereinigen).filter(Boolean).slice(0, 50);
    if (!positionen.length) return null;
    const f = roh.formular && typeof roh.formular === 'object' ? roh.formular : {};
    const formular = {};
    FELDER.forEach(k => { formular[k] = text(f[k], k === 'email' ? 160 : 120); });
    return { v: 1, ts: Number(roh.ts), art: ARTEN.includes(roh.art) ? roh.art : '', positionen, formular };
  }

  /** Eintrag aus Warenkorb und Formular bauen (ohne Preise, ohne Gratisartikel) */
  function eintragBauen({ warenkorb, art, formular, jetzt }) {
    const positionen = (Array.isArray(warenkorb) ? warenkorb : []).filter(i => i && !i.isFree).map(i => ({
      name: i.name,
      extras: (Array.isArray(i.extraDetails) ? i.extraDetails : []).map(e => e && e.name),
      qty: i.qty, note: i.note,
    }));
    return bereinigen({ ts: jetzt, art, positionen, formular }, jetzt);
  }

  /** "01 Margherita" → "Margherita"; Größe aus dem ersten Extra ("28 cm") in Klammern */
  function anzeigeName(p) {
    const name = text(p && p.name, 160).replace(/^\d+[a-z]?\s+/i, '');
    const groesse = p && Array.isArray(p.extras) && /^\d+\s*cm$/i.test(text(p.extras[0])) ? text(p.extras[0]) : '';
    return groesse ? `${name} (${groesse})` : name;
  }

  /** "2× Margherita (28 cm), 1× Coca Cola 0,33L … und 2 weitere" */
  function kurztext(positionen, max = 3) {
    const liste = Array.isArray(positionen) ? positionen.filter(p => p && p.name) : [];
    const teile = liste.slice(0, max).map(p => `${menge(p.qty)}× ${anzeigeName(p)}`);
    const rest = liste.length - teile.length;
    return rest > 0 ? `${teile.join(', ')} … und ${rest} weitere` : teile.join(', ');
  }

  /** Positionen im Format von „Erneut bestellen“ (items einer Bestellung) */
  function alsBestellPositionen(positionen) {
    return (Array.isArray(positionen) ? positionen : []).map(p => ({
      name: p.name, qty: menge(p.qty), note: p.note || '',
      extraDetails: (p.extras || []).map(n => ({ name: n })),
    }));
  }

  /** Jüngste brauchbare Bestellung aus /api/account/orders als Eintrag (ohne Formulardaten) */
  function ausKontoBestellung(bestellungen, jetzt) {
    const liste = (Array.isArray(bestellungen) ? bestellungen : [])
      .filter(o => o && !['cancelled', 'awaiting_payment'].includes(o.status))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    for (const o of liste) {
      const e = bereinigen({
        ts: Date.parse(o.createdAt), art: o.mode, formular: {},
        positionen: (o.items || []).map(i => ({ name: i.name, qty: i.qty, note: i.note,
          extras: (i.extraDetails || []).map(x => x && x.name) })),
      }, jetzt);
      if (e) return e;
    }
    return null;
  }

  // ─── Browser ───────────────────────────────────────────────
  const api = { MAX_ALTER_TAGE, FELDER, zuAlt, bereinigen, eintragBauen, anzeigeName, kurztext,
                alsBestellPositionen, ausKontoBestellung };

  /**
   * @param {object} o
   *   schluessel   localStorage-Schlüssel, z. B. 'atasGemerkt'
   *   backend      Adresse des Servers (für /api/account/orders)
   *   korb()       aktueller Warenkorb (Array)
   *   art()        'lieferung' | 'abholung'
   *   felder       { vorname: 'c-vorname', … } IDs der Formularfelder
   *   haken, loeschen, leiste   IDs von Häkchen, Lösch-Link, Leiste
   *   inWarenkorb(items, art)  Weg von „Erneut bestellen“
   *   zahlartGesetzt()         nach dem Vorbelegen der Zahlart (Anzeige nachziehen)
   */
  api.starten = function starten(o) {
    if (typeof window === 'undefined' || !o || !o.schluessel) return;
    const OFFEN = o.schluessel + 'Offen';
    const $ = id => document.getElementById(id);
    let geaendert = {};          // vom Gast angefasste Felder (nie überschreiben)
    let hakenAngefasst = false;
    let kontoEintrag = null;
    let weggeklickt = false;

    function lesen() {
      let roh = null;
      try { roh = JSON.parse(localStorage.getItem(o.schluessel) || 'null'); } catch (e) { roh = null; }
      const e = bereinigen(roh, Date.now());
      if (!e && roh !== null) { try { localStorage.removeItem(o.schluessel); } catch (x) {} }
      return e;
    }
    function vergessen() {
      try { localStorage.removeItem(o.schluessel); } catch (x) {}
      try { sessionStorage.removeItem(OFFEN); } catch (x) {}
    }
    function formularLesen() {
      const f = {};
      FELDER.forEach(k => { const el = o.felder[k] && $(o.felder[k]); f[k] = el ? el.value : ''; });
      return f;
    }
    function hakenGesetzt() { const h = $(o.haken); return Boolean(h && h.checked); }

    function leisteZeigen() {
      const box = $(o.leiste);
      if (!box) return;
      const geraet = lesen();
      const e = [geraet, kontoEintrag].filter(Boolean).sort((a, b) => b.ts - a.ts)[0] || null;
      if (!e || weggeklickt) { box.hidden = true; box.innerHTML = ''; return; }
      box.innerHTML = '';
      const t = document.createElement('p');
      t.className = 'wlm-text';
      const b = document.createElement('strong');
      b.textContent = 'Wie letztes Mal?';
      const s = document.createElement('span');
      s.textContent = ' ' + kurztext(e.positionen);
      t.appendChild(b); t.appendChild(s);
      const k = document.createElement('button');
      k.type = 'button'; k.className = 'wlm-knopf'; k.textContent = 'In den Warenkorb';
      k.addEventListener('click', function () {
        weggeklickt = true; box.hidden = true;
        if (typeof o.inWarenkorb === 'function') o.inWarenkorb(alsBestellPositionen(e.positionen), e.art || null);
      });
      const z = document.createElement('button');
      z.type = 'button'; z.className = 'wlm-zu'; z.setAttribute('aria-label', 'Hinweis ausblenden'); z.textContent = '✕';
      z.addEventListener('click', function () { weggeklickt = true; box.hidden = true; });
      box.appendChild(t); box.appendChild(k); box.appendChild(z);
      box.hidden = false;
    }

    function loeschenZeigen() {
      const l = $(o.loeschen);
      if (l) l.hidden = !lesen();
    }

    // Formular: Häkchen, Löschen, angefasste Felder
    document.addEventListener('DOMContentLoaded', function () {
      const h = $(o.haken), l = $(o.loeschen);
      if (h) h.addEventListener('change', function () {
        hakenAngefasst = true;
        if (!h.checked) { vergessen(); leisteZeigen(); loeschenZeigen(); }
      });
      if (l) l.addEventListener('click', function () {
        vergessen();
        if (h) h.checked = false;
        hakenAngefasst = true;
        leisteZeigen(); loeschenZeigen();
        l.hidden = true;
        const m = document.createElement('span');
        m.className = 'merken-weg'; m.setAttribute('role', 'status'); m.textContent = 'Gelöscht.';
        l.insertAdjacentElement('afterend', m);
        setTimeout(function () { m.remove(); }, 2500);
      });
      FELDER.forEach(k => {
        const el = o.felder[k] && $(o.felder[k]);
        if (!el) return;
        ['input', 'change'].forEach(t => el.addEventListener(t, function (ev) { if (ev.isTrusted) geaendert[k] = true; }));
      });
      leisteZeigen();
      loeschenZeigen();
      kontoLaden();
    });

    async function kontoLaden() {
      let token = null;
      try { token = localStorage.getItem('customerToken'); } catch (e) { token = null; }
      if (!token || !o.backend) return;
      try {
        const r = await fetch(o.backend + '/api/account/orders', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
        if (!r.ok) return;
        kontoEintrag = ausKontoBestellung(await r.json(), Date.now());
        if (kontoEintrag) leisteZeigen();
      } catch (e) { /* ohne Konto-Bestellung */ }
    }

    /** Beim Öffnen des Formulars: Häkchen und leere Felder aus dem Gerätespeicher */
    api.formularGeoeffnet = function () {
      const e = lesen();
      const h = $(o.haken);
      if (h && !hakenAngefasst) h.checked = Boolean(e);
      loeschenZeigen();
      if (!e) return;
      FELDER.forEach(k => {
        const el = o.felder[k] && $(o.felder[k]);
        const wert = e.formular[k];
        if (!el || !wert || geaendert[k]) return;
        if (el.tagName === 'SELECT') {
          const opt = Array.prototype.find.call(el.options, x => x.value === wert && !x.disabled && !x.hidden);
          if (opt && el.value !== wert) { el.value = wert; el.dispatchEvent(new Event('change', { bubbles: true })); }
          if (k === 'zahlung' && opt && typeof o.zahlartGesetzt === 'function') o.zahlartGesetzt(wert);
        } else if (!el.value) {
          el.value = wert;
        }
      });
    };

    /** Gemerkte Zahlart (für das Abgleichen, wenn der Server später antwortet) */
    api.gemerkteZahlart = function () {
      if (geaendert.zahlung) return '';
      const e = lesen();
      return e ? e.formular.zahlung : '';
    };
    api.zahlartAngefasst = function () { geaendert.zahlung = true; };

    function bauen() {
      return eintragBauen({ warenkorb: o.korb(), art: o.art(), formular: formularLesen(), jetzt: Date.now() });
    }

    /** Barzahlung angenommen: jetzt merken (oder vergessen, wenn das Häkchen aus ist) */
    api.nachBestellung = function () {
      try {
        if (!hakenGesetzt()) { vergessen(); return; }
        const e = bauen();
        if (e) localStorage.setItem(o.schluessel, JSON.stringify(e));
      } catch (x) { /* Speicher gesperrt: dann eben nicht */ }
    };

    /** Vor der Weiterleitung zur Online-Zahlung: nur im Tab vormerken */
    api.vorDerZahlung = function (token) {
      try {
        sessionStorage.removeItem(OFFEN);
        if (!hakenGesetzt()) { localStorage.removeItem(o.schluessel); return; }
        const e = bauen();
        if (e && token) sessionStorage.setItem(OFFEN, JSON.stringify({ t: String(token), eintrag: e }));
      } catch (x) {}
    };

    /** Statusabfrage nach der Rückkehr: erst bei bestätigter Zahlung merken */
    api.zahlungsstand = function (d, token) {
      try {
        const g = JSON.parse(sessionStorage.getItem(OFFEN) || 'null');
        if (!g || !d) return;
        if (token && g.t !== String(token)) return;
        if (d.status === 'cancelled') { sessionStorage.removeItem(OFFEN); return; }
        if (d.paymentStatus !== 'paid') return;
        const e = bereinigen(g.eintrag, Date.now());
        if (e) localStorage.setItem(o.schluessel, JSON.stringify(e));
        sessionStorage.removeItem(OFFEN);
      } catch (x) {}
    };

    api.zahlungAbgebrochen = function () { try { sessionStorage.removeItem(OFFEN); } catch (x) {} };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.Merken = api;
})(typeof window !== 'undefined' ? window : this);
