// „Zurück“ schließt das oberste Fenster, die Seite bleibt offen (zurueck.js) und wo es angeschlossen ist.
// Der Kern läuft gegen einen nachgestellten Browser-Verlauf. Läuft ohne Browser: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const Z = require('../zurueck');

const wurzel = path.join(__dirname, '..');
const lies = f => fs.readFileSync(path.join(wurzel, f), 'utf8');

/**
 * Nachgestellter Browser: Verlauf wie window.history (popstate kommt später, wie im Browser),
 * Ebenen als Schalter, MutationObserver = abgleichen() nach jedem Schritt, setTimeout(0) als Warteschlange.
 * start: vorhandene Verlaufseinträge (z. B. Rückkehr von Stripe), Seite steht auf dem letzten.
 */
function welt({ breite = 390, start = [null], popBeiAnker = true } = {}) {
  const eintraege = start.map(s => ({ state: s, hash: '' }));
  let pos = eintraege.length - 1;
  let verlassen = false;
  const sprung = [];        // ausstehende Traversals (wie history.back()/go())
  const timer = [];
  const auf = {};           // id → offen?
  const aufrufe = [];       // Schließen-Funktionen, die liefen
  const verlauf = {
    get state() { return eintraege[pos].state; },
    pushState(s) { eintraege.splice(pos + 1); eintraege.push({ state: s, hash: eintraege[pos].hash }); pos++; },
    back() { sprung.push(-1); },
    go(n) { sprung.push(n); },
  };
  const ebene = (id, mehr = {}) => ({
    id, istOffen: () => Boolean(auf[id]),
    schliessen: () => { aufrufe.push(id); auf[id] = false; }, ...mehr,
  });
  const ebenen = [
    ebene('legalOv'), ebene('pizzaPopup'), ebene('upsellModal'), ebene('checkoutModal'),
    ebene('mobileCartPanel', { wiederOeffnen: () => { if (breite > 850) return false; auf.mobileCartPanel = true; return true; } }),
    ebene('mobileMenuPanel'),
  ];
  const halten = [{ id: 'dankeModal', istOffen: () => Boolean(auf.dankeModal) }];
  const st = Z.erstelleSteuerung({ verlauf, ebenen, halten, spaeter: fn => timer.push(fn) });

  let runden = 0;
  function ruhen() {
    st.abgleichen();                                    // Beobachter nach dem Schritt
    for (;;) {
      assert.ok(++runden < 200, 'Endlosschleife');
      if (timer.length) { timer.shift()(); continue; }
      if (!sprung.length) break;
      const n = sprung.shift();
      const ziel = pos + n;
      if (ziel < 0) { verlassen = true; sprung.length = 0; break; }
      if (ziel >= eintraege.length) continue;
      pos = ziel;
      st.beimZurueck(eintraege[pos].state);            // popstate
      st.abgleichen();                                  // Beobachter nach dem Schließen
    }
    runden = 0;
  }
  return {
    st, auf, aufrufe,
    /** Ein Schritt des Gastes (alles darin passiert im selben Klick) */
    tun(aenderung) { Object.assign(auf, aenderung); ruhen(); },
    zurueck() { verlauf.back(); ruhen(); },
    vor() { verlauf.go(1); ruhen(); },
    /** Klick auf <a href="#…" onclick="toggleMobileMenu()">: erst onclick (+ Beobachter), dann Ankersprung */
    menueLink(hash) {
      auf.mobileMenuPanel = false;
      st.abgleichen();
      eintraege.splice(pos + 1); eintraege.push({ state: null, hash }); pos++;
      if (popBeiAnker) { st.beimZurueck(null); st.abgleichen(); }
      ruhen();
    },
    get pos() { return pos; }, get verlassen() { return verlassen; },
    get hash() { return eintraege[pos].hash; }, get state() { return eintraege[pos].state; },
    get anzahl() { return eintraege.length; },
  };
}

test('Fenster auf → Eintrag mit dreamTiefe, Zurück schließt es, die Seite bleibt; nichts offen → Zurück wie bisher', () => {
  const w = welt();
  w.tun({ pizzaPopup: true });
  assert.deepEqual(w.state, { dreamTiefe: 1 });
  assert.equal(w.pos, 1);
  w.zurueck();
  assert.equal(w.auf.pizzaPopup, false);
  assert.deepEqual(w.aufrufe, ['pizzaPopup']);
  assert.equal(w.pos, 0);
  assert.equal(w.verlassen, false);
  w.zurueck();
  assert.equal(w.verlassen, true);
});

test('Per X geschlossen → eigener Eintrag wird wieder weggenommen, kein toter Eintrag', () => {
  const w = welt();
  w.tun({ pizzaPopup: true });
  w.tun({ pizzaPopup: false });            // X oder Tipp daneben
  assert.equal(w.pos, 0);
  assert.deepEqual(w.st.zustand().stapel, []);
  assert.equal(w.st.zustand().ueberspringen, 0, 'eigenes popstate übersprungen');
  assert.deepEqual(w.aufrufe, []);
  w.zurueck();
  assert.equal(w.verlassen, true);
});

test('Handy: Warenkorb → Kasse (ein Schritt) → Zurück → Warenkorb → Zurück → Karte → Zurück verlässt', () => {
  const w = welt({ breite: 390 });
  w.tun({ mobileCartPanel: true });
  w.tun({ mobileCartPanel: false, checkoutModal: true });   // closeMobileCartOverlay(); openUpsellModal();
  assert.deepEqual(w.st.zustand().stapel, [
    { id: 'mobileCartPanel', tiefe: 1, art: 'ruhend' }, { id: 'checkoutModal', tiefe: 2, art: 'offen' }]);
  assert.equal(w.pos, 2);
  w.zurueck();
  assert.equal(w.auf.checkoutModal, false);
  assert.equal(w.auf.mobileCartPanel, true);
  assert.equal(w.pos, 1);
  w.zurueck();
  assert.equal(w.auf.mobileCartPanel, false);
  assert.equal(w.pos, 0);
  assert.equal(w.verlassen, false);
  w.zurueck();
  assert.equal(w.verlassen, true);
});

test('Handy: Kasse aus dem Warenkorb per X zu → beide Einträge weg, Warenkorb geht nicht wieder auf', () => {
  const w = welt({ breite: 390 });
  w.tun({ mobileCartPanel: true });
  w.tun({ mobileCartPanel: false, checkoutModal: true });
  w.tun({ checkoutModal: false });
  assert.equal(w.pos, 0);
  assert.equal(w.auf.mobileCartPanel, false);
  w.zurueck();
  assert.equal(w.verlassen, true);
});

test('PC: Kasse → Zurück → Karte; Wechsel Warenkorb → Kasse bei breitem Fenster öffnet den Warenkorb nicht wieder', () => {
  const w = welt({ breite: 1280 });
  w.tun({ checkoutModal: true });
  w.zurueck();
  assert.equal(w.auf.checkoutModal, false);
  assert.equal(w.pos, 0);
  assert.equal(w.verlassen, false);

  const v = welt({ breite: 1280 });
  v.tun({ mobileCartPanel: true });
  v.tun({ mobileCartPanel: false, checkoutModal: true });
  v.zurueck();
  assert.equal(v.auf.checkoutModal, false);
  assert.equal(v.auf.mobileCartPanel, false);
  assert.equal(v.pos, 0, 'ruhender Eintrag still übersprungen');
  assert.equal(v.verlassen, false);
});

test('Wechsel ohne Wiederöffnen (z. B. „Dazu noch etwas?“ → Kasse) übernimmt den Eintrag', () => {
  const w = welt();
  w.tun({ upsellModal: true });
  w.tun({ upsellModal: false, checkoutModal: true });
  assert.equal(w.pos, 1);
  assert.deepEqual(w.st.zustand().stapel, [{ id: 'checkoutModal', tiefe: 1, art: 'offen' }]);
  w.zurueck();
  assert.equal(w.auf.checkoutModal, false);
  assert.equal(w.pos, 0);
});

test('Fenster per Code zu und gleich danach ein neues auf (vor dem Wegnehmen): Eintrag wird weiterverwendet', () => {
  const w = welt();
  w.tun({ pizzaPopup: true });
  w.auf.pizzaPopup = false; w.st.abgleichen();            // „In den Warenkorb“ schließt das Fenster
  w.tun({ mobileCartPanel: true });                         // nächster Schritt, Wegnehmen noch nicht gelaufen
  assert.equal(w.pos, 1);
  assert.deepEqual(w.st.zustand().stapel, [{ id: 'mobileCartPanel', tiefe: 1, art: 'offen' }]);
  w.zurueck();
  assert.equal(w.auf.mobileCartPanel, false);
  assert.equal(w.pos, 0);
  assert.equal(w.verlassen, false);
});

for (const popBeiAnker of [true, false]) {
  test(`Handy-Menü: Kategorie-Link schließt das Menü, der Ankersprung bleibt (popstate beim Anker: ${popBeiAnker})`, () => {
    const w = welt({ popBeiAnker });
    w.tun({ mobileMenuPanel: true });
    assert.equal(w.pos, 1);
    w.menueLink('#pizza-tomate-kaese');
    assert.equal(w.hash, '#pizza-tomate-kaese', 'kein history.back() über den Sprung');
    assert.equal(w.pos, 2);
    assert.equal(w.verlassen, false);
    // danach geht alles normal weiter
    w.tun({ mobileCartPanel: true });
    w.zurueck();
    assert.equal(w.auf.mobileCartPanel, false);
    assert.equal(w.hash, '#pizza-tomate-kaese');
    w.zurueck();                            // toter Menü-Eintrag wird still übersprungen
    assert.equal(w.pos, 0);
    assert.equal(w.verlassen, false);
    w.zurueck();
    assert.equal(w.verlassen, true);
  });
}

test('Zwei Ebenen übereinander (Kasse + AGB): Zurück schließt nur die AGB', () => {
  const w = welt();
  w.tun({ checkoutModal: true });
  w.tun({ legalOv: true });
  assert.equal(w.pos, 2);
  w.zurueck();
  assert.equal(w.auf.legalOv, false);
  assert.equal(w.auf.checkoutModal, true);
  assert.deepEqual(w.aufrufe, ['legalOv']);
  w.zurueck();
  assert.equal(w.auf.checkoutModal, false);
  assert.equal(w.pos, 0);
  // AGB per X zu: Kasse bleibt mit ihrem Eintrag
  const v = welt();
  v.tun({ checkoutModal: true });
  v.tun({ legalOv: true });
  v.tun({ legalOv: false });
  assert.equal(v.pos, 1);
  assert.deepEqual(v.st.zustand().stapel, [{ id: 'checkoutModal', tiefe: 1, art: 'offen' }]);
});

test('Bestätigungsfenster: wird nie über Zurück geschlossen, erstes Zurück hält die Seite', () => {
  const w = welt({ breite: 390 });
  w.tun({ mobileCartPanel: true });
  w.tun({ mobileCartPanel: false, checkoutModal: true });
  w.tun({ checkoutModal: false, dankeModal: true });        // closeCheckoutModal(); starteWarten(…)
  assert.deepEqual(w.st.zustand().stapel, [{ id: 'dankeModal', tiefe: 1, art: 'halt' }]);
  assert.equal(w.pos, 1);
  w.zurueck();
  assert.equal(w.auf.dankeModal, true);
  assert.equal(w.auf.mobileCartPanel, false, 'Warenkorb geht nicht wieder auf');
  assert.ok(!w.aufrufe.includes('dankeModal'));
  assert.equal(w.verlassen, false);
  w.zurueck();
  assert.equal(w.verlassen, true);
  assert.equal(w.auf.dankeModal, true);

  // Gast schließt das Bestätigungsfenster selbst → Halt verschwindet, Zurück wie bisher
  const v = welt();
  v.tun({ checkoutModal: true });
  v.tun({ checkoutModal: false, dankeModal: true });
  v.tun({ dankeModal: false });
  assert.equal(v.pos, 0);
  v.zurueck();
  assert.equal(v.verlassen, true);
});

test('„Vorwärts“ nach „Zurück“ öffnet nichts, der Eintrag wird still übersprungen', () => {
  const w = welt();
  w.tun({ pizzaPopup: true });
  w.zurueck();
  w.vor();
  assert.equal(w.auf.pizzaPopup, false);
  assert.equal(w.pos, 0);
  assert.equal(w.verlassen, false);
});

test('Rückkehr von Stripe per Browser-Zurück (Seite neu geladen, alte Einträge übrig): kein Fehler, keine Schleife', () => {
  const w = welt({ start: [null, { dreamTiefe: 1 }, { dreamTiefe: 2 }] });
  assert.equal(w.st.zustand().tiefe, 2);
  w.zurueck();
  assert.equal(w.pos, 0);
  assert.equal(w.verlassen, false);
  w.zurueck();
  assert.equal(w.verlassen, true);
  // Mit neu geöffneter Ebene auf dem alten Eintrag
  const v = welt({ start: [null, { dreamTiefe: 1 }, { dreamTiefe: 2 }] });
  v.tun({ checkoutModal: true });
  assert.deepEqual(v.state, { dreamTiefe: 3 });
  v.zurueck();                              // Kasse zu, die alten Einträge darunter gleich mit übersprungen
  assert.equal(v.auf.checkoutModal, false);
  assert.equal(v.pos, 0);
  assert.equal(v.verlassen, false);
  v.zurueck();
  assert.equal(v.verlassen, true);
});

test('Ebenenliste passt zu index.html: IDs und Schließen-Funktionen gibt es, Danke-Fenster und Suche sind keine Ebenen', () => {
  const index = lies('index.html');
  const ids = Z.EBENEN.map(e => e.id);
  assert.deepEqual(ids, ['legalOv', 'pizzaPopup', 'pastaPopup', 'saladPopup', 'quickPopup', 'fleischPopup', 'pbPopup',
    'dipPopup', 'famPizzaPopup', 'upsellModal', 'checkoutModal', 'mobileCartPanel', 'mobileMenuPanel']);
  for (const e of Z.EBENEN) {
    assert.match(index, new RegExp(`id="${e.id}"`), e.id);
    assert.match(index, new RegExp(`\\nfunction ${e.schliessen}\\(\\)`), e.schliessen);
  }
  assert.match(index, /\nfunction openMobileCartOverlay\(\)/);
  assert.equal(Z.EBENEN.find(e => e.id === 'mobileCartPanel').wiederOeffnen.maxBreite, 850);
  assert.match(index, /\.mobile-menu-panel\.open \{/);
  assert.equal(Z.EBENEN.find(e => e.id === 'mobileMenuPanel').offen, 'klasse:open');
  assert.ok(!ids.includes('dankeModal') && !ids.includes('searchBarWrap'));
  assert.deepEqual(Z.HALTEN, ['dankeModal']);
  // Wechsel Warenkorb → Kasse passiert in einem Schritt (dafür der ruhende Eintrag)
  assert.match(index, /closeMobileCartOverlay\(\);\n\s*openUpsellModal\(\);/);
});

test('Anschluss: Skript nach merken.js im Block OPT:ANSCHLUSS, Start, Pages-Liste; Stripe-Aufräumen unverändert', () => {
  const index = lies('index.html');
  const anschluss = index.indexOf('<!-- OPT:ANSCHLUSS');
  const merken = index.indexOf('<script src="merken.js"></script>');
  const tag = index.indexOf('<script src="zurueck.js"></script>');
  assert.ok(anschluss > 0 && merken > anschluss && tag > merken, 'Reihenfolge');
  assert.equal(index.split('<script src="zurueck.js"></script>').length, 2);
  assert.match(index, /<!-- OPT:ZURUECK[^\n]*-->\n<script src="zurueck\.js"><\/script>\n<script>\n  if \(window\.Zurueck\) Zurueck\.starten\(\);\n<\/script>/);
  // Ebenen stehen vor dem Start im Dokument (Start ohne DOMContentLoaded)
  for (const e of Z.EBENEN) assert.ok(index.indexOf(`id="${e.id}"`) < tag, e.id);
  assert.ok(index.indexOf('id="dankeModal"') < tag);
  assert.equal((index.match(/history\.replaceState\(/g) || []).length, 2);
  assert.doesNotMatch(index.replace(/<script src="zurueck\.js">[\s\S]*?Zurueck\.starten\(\);/, ''), /pushState|popstate/);
  // GitHub Pages veröffentlicht nur die Erlaubt-Liste im Workflow
  assert.match(lies('.github/workflows/deploy.yml'), /for f in [^;]*\szurueck\.js[\s;]/);
  const quelle = lies('zurueck.js');
  assert.match(quelle, /OPT:ZURUECK/);
  assert.doesNotMatch(quelle, /localStorage|sessionStorage|serviceWorker|innerHTML|replaceState/);
});
