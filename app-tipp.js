// ═══ SEITE ALS SYMBOL AUF DEM HANDY: kurzer Tipp nach der Bestellung ═══
// Nach einer abgeschickten Bestellung steht im Bestätigungsfenster ein kurzer Tipp, wie
// man die Seite auf den Startbildschirm legt (iPhone: Teilen → „Zum Home-Bildschirm“,
// Android: Menü → „App installieren“ / „Zum Startbildschirm hinzufügen“). Läuft die Seite
// schon als App (display-mode: standalone, iPhone: navigator.standalone), kommt kein Tipp.
// Kein Service Worker, nichts gespeichert. Das Manifest (manifest.webmanifest, start_url
// /?von=app) und die Symbole in img/app/ schreiben seo-einsetzen.js und app-symbole.py.
//
// Reine Funktionen (plattform, tippText) für Browser und node --test (test/app-tipp.test.js).
//
// Anschlussstellen (Marker OPT:APP):
//   index.html  <p id="app-tipp" hidden> im Bestätigungsfenster (#dankeModal),
//               AppTipp.zeigen() in starteWarten, AppTipp.verbergen() bei abgelehnter
//               Bestellung, AppTipp.starten({ ziel }) im Block OPT:ANSCHLUSS.
//   Pages       app-tipp.js und manifest.webmanifest stehen auf der Erlaubt-Liste.
(function (wurzel) {
  'use strict';

  /** 'ios' | 'android' | 'andere' aus User-Agent (und Touchpunkten für iPads mit Mac-Kennung) */
  function plattform(ua, touchpunkte) {
    const u = String(ua || '');
    if (/iPhone|iPad|iPod/.test(u) || (/Macintosh/.test(u) && Number(touchpunkte) > 1)) return 'ios';
    if (/Android/.test(u)) return 'android';
    return 'andere';
  }

  /** Text des Tipps: [{ t: Text, b: fett? }] – ohne HTML, damit nichts eingeschleust wird */
  function tippText(p) {
    if (p === 'ios') {
      return [{ t: 'Tipp: ' , b: true }, { t: 'Leg uns als Symbol auf deinen Startbildschirm. Tippe dazu in Safari auf „Teilen“ und dann auf „Zum Home-Bildschirm“.' }];
    }
    if (p === 'android') {
      return [{ t: 'Tipp: ', b: true }, { t: 'Leg uns als Symbol auf deinen Startbildschirm. Tippe dazu im Browser auf das Menü (⋮) und dann auf „App installieren“ oder „Zum Startbildschirm hinzufügen“.' }];
    }
    return [{ t: 'Tipp: ', b: true }, { t: 'Auf dem Handy kannst du uns als Symbol auf den Startbildschirm legen. iPhone: Teilen → „Zum Home-Bildschirm“. Android: Menü → „App installieren“.' }];
  }

  const api = { plattform, tippText, zeigen() {}, verbergen() {} };

  /** @param {{ ziel: string }} o  ID des Absatzes im Bestätigungsfenster */
  api.starten = function starten(o) {
    if (typeof document === 'undefined' || !o) return;
    function alsApp() {
      try {
        return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
      } catch (e) { return false; }
    }
    api.zeigen = function () {
      const el = document.getElementById(o.ziel);
      if (!el) return;
      if (alsApp()) { el.hidden = true; return; }
      el.textContent = '';
      tippText(plattform(navigator.userAgent, navigator.maxTouchPoints)).forEach(function (teil) {
        const s = document.createElement(teil.b ? 'strong' : 'span');
        s.textContent = teil.t;
        el.appendChild(s);
      });
      el.hidden = false;
    };
    api.verbergen = function () {
      const el = document.getElementById(o.ziel);
      if (el) el.hidden = true;
    };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else wurzel.AppTipp = api;
})(typeof window !== 'undefined' ? window : this);
