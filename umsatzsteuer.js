// ─── Umsatzsteuer je Bestellung (Rechenkern) ─────────────────────
// Übernommen aus OdisBowlAhaus/umsatzsteuer.js (live) und erweitert um Milchgetränke,
// Gratis-Getränke, feste Menüs, Pfand und den Ausweis der Gebühren-Anteile. Ohne
// Datenbank, ohne Netz, ohne Mail. Tests: test/ust.test.js.
//
// Alle Regeln stehen hier an EINER Stelle (Regelwerk vom 26.11.2026):
//
//   1. Speisen 7 %, Getränke 19 %. Maßgeblich sind die Sätze am Bestelltag
//      (Europe/Berlin), siehe STEUERSAETZE. Welche Position was ist, steht in der
//      Kartentabelle des Ladens (karten/<schluessel>.json, Format in LIESMICH.md).
//   2. Milchgetränke (Ayran, Cherry Ayran, Milchkaffee, Latte, Kakao …) 7 %: Jede
//      Online-Bestellung, Abholung wie Lieferung, ist außer Haus.
//   3. Liefergebühr, Servicegebühr und ein Rabatt auf die ganze Bestellung folgen als
//      Nebenleistung dem Verhältnis der Brutto-Warenwerte der Bestellung: nur Speisen
//      → ganz 7 %, nur Getränke → ganz 19 %, gemischt → anteilig.
//   4. Menü mit enthaltenem Getränk: Positionspreis im Verhältnis der
//      Einzelverkaufspreise geteilt (Getränk : Gericht samt übriger Aufpreise).
//      a) Baukasten-Menü (Ahaus/Oelde): "Bowl (Menü)" mit Extra "Getränk: <Name>",
//         Gericht = Positionspreis − Menü-Aufpreis, Getränk = Kartenpreis.
//      b) Festes Menü (z. B. Kinder-Menü Ararat): beide Einzelpreise stehen in der
//         Kartentabelle; Annahmen sind dort gekennzeichnet.
//   5. Gratis-Getränk (Preis 0, Name "<Getränk> (GRATIS)"): Teil des bezahlten Pakets.
//      GRATIS_MODUS 'einzelpreis' (Standard): Es geht mit seinem Einzelverkaufspreis
//      laut Karte in den Aufteilungsschlüssel ein,
//        Getränkeanteil = (bezahlte Getränke + Gratiswert) / (Warenwert + Gratiswert).
//      GRATIS_MODUS 'null': zählt mit 0. Der zu versteuernde Betrag bleibt order.total.
//   6. Pfand folgt seinem Getränk (als Extra am Getränk: dessen Satz). Als eigene
//      Position: 19 %, außer die Bestellung enthält nur Milchgetränke (dann 7 %).
//   7. Nicht zuordenbare Position: als Speise (7 %), steht in `unklar` (mit Bestellnummer
//      in den Summen). Ein Extra mit Preis, das die Kartentabelle nicht kennt, folgt
//      seiner Position und steht ebenfalls in `unklar`.
//   8. Alle Preise brutto. Netto = Brutto / (1 + Satz), je Bestellung und Satz
//      kaufmännisch auf Cent. Brutto 7 % + Brutto 19 % = order.total exakt (ein
//      Rundungscent geht an den größeren Anteil). Weicht total von Positionen +
//      Gebühren − Rabatt ab, steht der Unterschied in `abweichung` (und wird wie eine
//      Gebühr verteilt) – nichts wird versteckt.
//
// Die Felder heißen wie vom Steuerberater gewünscht brutto7 … ust19; genau genommen
// ist "7" der Anteil zum Speisen-Satz und "19" der zum Getränke-Satz (siehe `saetze`).
'use strict';

// ── Regel 1: Steuersätze mit Stichtag (Berliner Kalendertag, einschließlich) ──
const STEUERSAETZE = [
  // Seit 01.01.2026 Speisen in der Gastronomie dauerhaft 7 %, Getränke 19 %.
  // Vorher (bis 31.12.2025) galten für Speisen außer Haus ebenfalls 7 %.
  { gueltigAb: '2026-01-01', speisen: 7, getraenke: 19 },
];

// ── Regel 5: Schalter für Gratis-Getränke ──
const GRATIS_MODI = ['einzelpreis', 'null'];
const GRATIS_MODUS = 'einzelpreis';

const VERSION = 2;

// ─── kleine Helfer ───────────────────────────────────────────────
// Euro → Cent ohne Gleitkomma-Rauschen (2.9*100 = 290.00000000000003)
function cent(eur) {
  const n = Number(eur);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Number((n * 100).toFixed(6)));
}
// Kaufmännisch runden (ab ,5 weg von null); Epsilon fängt 274,49999999 ab
function rund(x) {
  return Math.sign(x) * Math.floor(Math.abs(x) + 0.5 + 1e-9);
}
const euro = c => c / 100;

function berlinTag(datum) {
  const d = datum instanceof Date ? datum : new Date(datum);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });   // YYYY-MM-DD
}

function saetzeAm(datum) {
  const tag = berlinTag(datum || new Date()) || berlinTag(new Date());
  let gilt = STEUERSAETZE[0];
  for (const s of STEUERSAETZE) if (s.gueltigAb <= tag) gilt = s;
  return { speisen: gilt.speisen, getraenke: gilt.getraenke };
}

// Namen vergleichbar machen: Unicode einheitlich, Leerraum zusammengefasst,
// Groß/klein egal, Gedankenstriche vereinheitlicht, Allergen-/Zusatzstoff-Kürzel
// am Ende weg – mit Leerzeichen ("Salami 1,2,3", "Döner A,G") oder angeklebt
// ("Salami1,2,3", "MargheritaA,G", "Tonno6,G", "CapreseA"). "Seele 1" bleibt "Seele 1"
// (Leerzeichen, keine Liste), Großbuchstaben nach einem Leerzeichen ("XL") ebenso.
function norm(name) {
  return String(name == null ? '' : name)
    .normalize('NFC')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s[A-Z0-9]{1,2}(,\s?[A-Z0-9]{1,2})+$/, '')
    .replace(/([A-Za-zÄÖÜäöüß)])\d{1,2}(,\d{1,2})*$/, '$1')
    .replace(/([a-zäöüß)])[A-Z0-9]{1,2}(,[A-Z0-9]{1,2})*(?=\s\(|$)/, '$1')   // auch vor " (Zusatz)"
    .trim()
    .toLowerCase();
}

// Preis zu einem Datum: Zahl, oder Liste [[ab, preis], …] aufsteigend.
// ab = 'JJJJ-MM-TT' (Berliner Tag) oder ein ISO-Zeitpunkt mit Zone.
function preisAm(preis, datum) {
  if (typeof preis === 'number') return preis;
  if (!Array.isArray(preis) || !preis.length) return null;
  const d = datum ? new Date(datum) : new Date();
  const tag = berlinTag(d);
  let gilt = preis[0][1];
  for (const [ab, p] of preis) {
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(ab) ? tag >= ab : d.getTime() >= new Date(ab).getTime();
    if (ok) gilt = p;
  }
  return gilt;
}

// ─── Kartentabelle ───────────────────────────────────────────────
// Aus karten/<schluessel>.json ein Nachschlageverzeichnis bauen (Format: LIESMICH.md).
function karteBauen(t) {
  const artikel = new Map();   // norm(name) -> { name, art, preis, menue }
  const add = (name, eintrag) => {
    const key = norm(name);
    if (artikel.has(key) && artikel.get(key).art !== eintrag.art) {
      throw new Error(`Kartentabelle: "${name}" doppelt (${artikel.get(key).art} und ${eintrag.art})`);
    }
    artikel.set(key, { name, key, ...eintrag });
  };
  for (const n of t.speisen || []) add(n, { art: 'speise' });
  for (const [n, p] of Object.entries(t.getraenke || {})) add(n, { art: 'getraenk', preis: p });
  for (const [n, p] of Object.entries(t.milchgetraenke || {})) add(n, { art: 'milch', preis: p });
  for (const n of t.pfand || []) add(n, { art: 'pfand' });
  for (const [n, m] of Object.entries(t.menues || {})) add(n, { art: 'menue', menue: m });
  // Einzelpreise von Gerichten für Menüs nach Muster (z. B. Mittagsmenü "Pizza 22 cm: 47 Toscana")
  const speisePreise = new Map(Object.entries(t.speisePreise || {}).map(([n, p]) => [norm(n), p]));
  const aliase = new Map(Object.entries(t.aliase || {}).map(([a, z]) => [norm(a), norm(z)]));
  const rx = (l) => (l || []).map(s => new RegExp(s, 'i'));
  const ex = t.extras || {};
  return {
    schluessel: t.schluessel, laden: t.laden, tabelle: t,
    artikel, aliase,
    nummern: new Set((t.artikelnummern || []).map(n => String(n).toLowerCase())),
    gratis: t.gratis && t.gratis.muster ? new RegExp(t.gratis.muster, 'i') : null,
    menueMuster: (t.menueMuster || []).map(m => ({ ...m, rx: new RegExp(m.muster, 'i') })),
    speisePreise,
    baukasten: t.menueBaukasten ? {
      name: new RegExp(t.menueBaukasten.name, 'i'),
      getraenk: new RegExp(t.menueBaukasten.getraenkExtra, 'i'),
    } : null,
    extras: {
      folgen: new Set((ex.folgenPosition || []).map(norm)),
      folgenMuster: rx(ex.folgenPositionMuster),
      pfandMuster: rx(ex.pfandMuster),
      getraenkMuster: rx(ex.getraenkMuster),   // Extra ist selbst ein Getränk (19 %), z. B. "Cola dazu"
    },
  };
}

// Positionsname → Kartenartikel. Erst exakt, dann ohne führende Artikelnummer
// ("12 Pizza Salami", "Nr. 12 …", "G1 Coca-Cola"), dann über Aliase, zuletzt der
// längste Kartenname, mit dem der Name beginnt (danach Leerzeichen oder Klammer):
// "Bowl (Menü)" → Bowl, "Açaí-Bowl Classic" → Açaí-Bowl. Feste Menüs nur exakt.
function finde(karte, name) {
  if (!karte || !karte.artikel || !karte.artikel.size) return null;
  const kandidaten = [];
  const n = norm(name);
  if (!n) return null;
  kandidaten.push(n);
  const ohneNr = n.replace(/^(nr\.?\s*)?\d{1,3}[a-z]?[.:)]?\s+/, '');
  if (ohneNr !== n) kandidaten.push(ohneNr);
  const erstes = n.split(' ')[0];
  if (n.includes(' ') && karte.nummern.has(erstes)) kandidaten.push(n.slice(erstes.length + 1));
  for (const k of [...kandidaten]) if (karte.aliase.has(k)) kandidaten.push(karte.aliase.get(k));
  for (const k of kandidaten) if (karte.artikel.has(k)) return karte.artikel.get(k);
  let best = null;
  for (const k of kandidaten) {
    for (const a of karte.artikel.values()) {
      if (a.art === 'menue') continue;   // feste Menüs nur exakt (ihre Einzelpreise gelten nur für genau dieses Menü)
      if (k.startsWith(a.key) && /[ (]/.test(k.charAt(a.key.length))) {
        if (!best || a.key.length > best.key.length) best = a;
      }
    }
  }
  return best;
}

// Extra einordnen: 'folgt' | 'pfand' | 'getraenk' | 'milch' | 'menuegetraenk' | null (unbekannt).
// Ein Extra, das selbst ein Getränk der Karte ist ("Coca Cola Zero 0,33L", "Cola"), ist ein Getränk.
function extraArt(karte, name) {
  const s = String(name || '').trim();
  if (karte.baukasten && karte.baukasten.getraenk.test(s)) return 'menuegetraenk';
  if (karte.extras.pfandMuster.some(r => r.test(s))) return 'pfand';
  if (karte.extras.getraenkMuster.some(r => r.test(s))) return 'getraenk';
  const a = s ? finde(karte, s) : null;
  if (a && (a.art === 'getraenk' || a.art === 'milch')) return a.art;
  if (karte.extras.folgen.has(norm(s)) || karte.extras.folgenMuster.some(r => r.test(s))) return 'folgt';
  return null;
}

// Gratis-Artikel? → Name ohne den Zusatz, sonst null. Das Muster darf eine Gruppe haben,
// dann ist sie der Name ("^Gratis-Getränk:\s*(.+)$"), sonst wird der Treffer entfernt
// ("\s*\(GRATIS\)\s*$").
function gratisName(karte, name) {
  if (!karte.gratis) return null;
  const s = String(name || '');
  const m = s.match(karte.gratis);
  if (!m) return null;
  return (m[1] !== undefined ? m[1] : s.replace(karte.gratis, '')).trim();
}

// Menü nach Muster (menueMuster) → { m, gericht } oder null
function menueNachMuster(karte, name) {
  for (const m of karte.menueMuster || []) {
    const t = String(name || '').match(m.rx);
    if (t) return { m, gericht: t[1] !== undefined ? t[1].trim() : null };
  }
  return null;
}

// Einzelpreis eines Gerichts aus speisePreise (Zahl oder { variante: preis })
function speisePreisVon(karte, name, variante, datum) {
  if (!name) return null;
  const n = norm(name);
  const v = karte.speisePreise.get(n) ?? karte.speisePreise.get(n.replace(/^(nr\.?\s*)?\d{1,3}[a-z]?[.:)]?\s+/, ''));
  if (v == null) return null;
  const p = (typeof v === 'object' && !Array.isArray(v)) ? v[variante] : v;
  return preisAm(p, datum);
}

// ─── Regel 1–7: eine Position ────────────────────────────────────
// Ergebnis in Cent (Gleitkomma erlaubt, gerundet wird erst je Bestellung):
// { zeile, s (Speisen), m (Milchgetränke), g (Getränke 19), p (Pfand, Satz offen),
//   f7, f19 (Gratiswert), gratis[], menue, unklar[] }
function positionAufteilen(pos, karte, datum, modus = GRATIS_MODUS) {
  const p = pos || {};
  const q = Number(p.qty);
  const menge = Number.isFinite(q) && q >= 0 ? q : 1;
  const zeile = cent(p.price) * menge;
  const name = String(p.name || '').trim() || '(ohne Namen)';
  const r = { zeile, s: 0, m: 0, g: 0, p: 0, f7: 0, f19: 0, gratis: [], gratisSpeise: [], menue: null, unklar: [] };
  const extras = Array.isArray(p.extraDetails) ? p.extraDetails : [];

  // Regel 5: Gratis-Getränk
  const gName = gratisName(karte, name);
  if (gName !== null && zeile === 0) {
    const a = finde(karte, gName);
    if (a && a.art === 'speise') {   // Gratis-Speise (z. B. Pizzabrötchen ab 25 €): 0 €, ändert den Schlüssel nicht
      r.gratisSpeise.push({ name: a.name, menge });
      return r;
    }
    const preis = a && (a.art === 'getraenk' || a.art === 'milch') ? preisAm(a.preis, datum) : null;
    if (preis == null) {
      r.unklar.push({ name, grund: 'Gratis-Getränk ohne Einzelpreis in der Speisekarte, mit 0 € gerechnet' });
      return r;
    }
    const wert = cent(preis) * menge;
    r.gratis.push({ name: a.name, preis, menge, satz: a.art === 'milch' ? 7 : 19 });
    if (modus === 'einzelpreis') { if (a.art === 'milch') r.f7 += wert; else r.f19 += wert; }
    return r;
  }
  if (zeile === 0) return r;

  const muster = menueNachMuster(karte, name);
  const treffer = muster ? { art: 'menue', name, menue: muster.m } : finde(karte, gName !== null ? gName : name);
  // Extras mit Preis, die nicht der Position folgen, werden herausgelöst
  let rest = zeile;
  const extraTeile = { g: 0, m: 0, pfand: 0 };
  for (const e of extras) {
    const ec = cent(e && e.price) * menge;
    if (!ec) continue;
    const art = extraArt(karte, e && e.name);
    if (art === 'getraenk') { extraTeile.g += ec; rest -= ec; }
    else if (art === 'milch') { extraTeile.m += ec; rest -= ec; }
    else if (art === 'pfand') { extraTeile.pfand += ec; rest -= ec; }
    else if (art === null) r.unklar.push({ name: `${name} / Extra "${e.name}"`, grund: 'Extra nicht in der Speisekarte gefunden, wie der Artikel gerechnet' });
    // 'folgt' und 'menuegetraenk' bleiben in rest
  }
  r.g += extraTeile.g; r.m += extraTeile.m;

  const zuKlasse = (art, betrag) => {
    if (art === 'getraenk') r.g += betrag;
    else if (art === 'milch') r.m += betrag;
    else if (art === 'pfand') r.p += betrag;
    else r.s += betrag;
  };
  // Pfand am Getränk folgt dem Getränk; an allem anderen wird es wie eigenes Pfand behandelt
  const pfandAbgeben = (art) => {
    if (!extraTeile.pfand) return;
    if (art === 'getraenk' || art === 'milch') zuKlasse(art, extraTeile.pfand);
    else r.p += extraTeile.pfand;
  };

  if (!treffer) {
    r.s += rest; pfandAbgeben('speise');
    r.unklar.push({ name, grund: 'nicht in der Speisekarte gefunden, als Speise gerechnet' });
    return r;
  }

  // Regel 4a: Baukasten-Menü ("Bowl (Menü)" + "Getränk: X")
  const getrExtra = karte.baukasten ? extras.find(e => e && karte.baukasten.getraenk.test(String(e.name || ''))) : null;
  if (karte.baukasten && treffer.art === 'speise' && (karte.baukasten.name.test(name) || getrExtra)) {
    const getrName = getrExtra ? String(getrExtra.name).match(karte.baukasten.getraenk)[1].trim() : '';
    const getr = getrName ? finde(karte, getrName) : null;
    const gPreis = getr && (getr.art === 'getraenk' || getr.art === 'milch') ? preisAm(getr.preis, datum) : null;
    if (!(gPreis > 0)) {
      r.s += rest; pfandAbgeben('speise');
      r.unklar.push({ name, grund: getrName ? `Menü-Getränk "${getrName}" ohne Einzelpreis in der Speisekarte, ganz als Speise gerechnet` : 'Menü ohne erkennbares Getränk, ganz als Speise gerechnet' });
      return r;
    }
    const aufpreis = cent(getrExtra.price);
    const gericht = cent(p.price) - aufpreis - (extraTeile.g + extraTeile.pfand) / (menge || 1);
    if (gericht <= 0) {
      r.s += rest; pfandAbgeben('speise');
      r.unklar.push({ name, grund: 'Menüpreis nicht plausibel, ganz als Speise gerechnet' });
      return r;
    }
    const ge = cent(gPreis);
    const getrAnteil = rest * ge / (ge + gericht);
    r.s += rest - getrAnteil; zuKlasse(getr.art, getrAnteil); pfandAbgeben('speise');
    r.menue = { name, getraenk: getr.name, getraenkPreis: gPreis, gerichtPreis: euro(gericht), anteilGetraenk: euro(getrAnteil) };
    return r;
  }

  // Regel 4b: festes Menü aus der Kartentabelle (exakter Name in menues oder Muster in menueMuster)
  if (treffer.art === 'menue') {
    const m = treffer.menue;
    const datumPreis = x => preisAm(x, datum);
    // Getränk: fest aus der Tabelle oder (getraenkAusExtra) das gewählte Getränk unter den Extras
    let getrName = m.getraenk || null, getrArt = m.getraenkArt === 'milch' ? 'milch' : 'getraenk';
    let gPreis = m.getraenkPreis != null ? datumPreis(m.getraenkPreis) : null;
    if (m.getraenkAusExtra) {
      const ge2 = extras.map(e => finde(karte, e && e.name)).find(a => a && (a.art === 'getraenk' || a.art === 'milch'));
      if (ge2) { getrName = ge2.name; getrArt = ge2.art; if (m.getraenkPreis == null) gPreis = datumPreis(ge2.preis); }
    }
    const ge = cent(gPreis);
    // Gericht: fest, oder aus speisePreise (gewähltes Gericht + Größe), dazu Beilagen
    const speise = m.speisePreisAus
      ? speisePreisVon(karte, muster && muster.gericht, m.speisePreisAus.variante, datum)
      : datumPreis(m.speisePreis);
    const beilagen = (m.beilagen || []).reduce((x, b) => x + cent(datumPreis(b.preis)), 0);
    const extrasProStueck = (cent(p.price) * menge - rest) / (menge || 1);   // herausgelöste Extras
    const aufpreise = cent(p.price) - extrasProStueck - cent(preisAm(m.menuePreis, datum) ?? p.price);
    const gericht = (speise == null ? NaN : cent(speise)) + beilagen + Math.max(0, aufpreise);
    if (!(ge > 0) || !(gericht > 0)) {
      r.s += rest; pfandAbgeben('speise');
      r.unklar.push({ name, grund: speise == null ? 'Menü: Einzelpreis des Gerichts fehlt, ganz als Speise gerechnet' : 'Menü ohne Einzelpreis des Getränks, ganz als Speise gerechnet' });
      return r;
    }
    const getrAnteil = rest * ge / (ge + gericht);
    r.s += rest - getrAnteil; zuKlasse(getrArt, getrAnteil); pfandAbgeben('speise');
    r.menue = { name, getraenk: getrName, getraenkPreis: euro(ge), gerichtPreis: euro(gericht), anteilGetraenk: euro(getrAnteil), annahme: m.annahme || null };
    return r;
  }

  zuKlasse(treffer.art, rest);
  pfandAbgeben(treffer.art);
  return r;
}

// ─── eine Bestellung ─────────────────────────────────────────────
function aufteilen(order, karte, { gratisModus = GRATIS_MODUS } = {}) {
  const o = order || {};
  const modus = GRATIS_MODI.includes(gratisModus) ? gratisModus : GRATIS_MODUS;
  const datum = o.createdAt || new Date();
  const saetze = saetzeAm(datum);
  const unklar = [], gratis = [], menues = [], gratisSpeise = [];
  let W = 0, s = 0, m = 0, g = 0, pf = 0, f7 = 0, f19 = 0;
  for (const pos of Array.isArray(o.items) ? o.items : []) {
    const r = positionAufteilen(pos, karte, datum, modus);
    W += r.zeile; s += r.s; m += r.m; g += r.g; pf += r.p; f7 += r.f7; f19 += r.f19;
    unklar.push(...r.unklar); gratis.push(...r.gratis); gratisSpeise.push(...r.gratisSpeise);
    if (r.menue) menues.push(r.menue);
  }
  // Regel 6: Pfand als eigene Position folgt den Getränken der Bestellung
  if (pf) {
    const nurMilch = (m > 0 || f7 > 0) && g === 0 && f19 === 0 && !gratis.some(x => x.satz === 19);
    if (nurMilch) m += pf; else g += pf;
  }

  const L = cent(o.deliveryFee), S = cent(o.serviceFee), R = cent(o.discount);
  const rechnerisch = W + L + S - R;
  const totalDa = o.total !== null && o.total !== undefined && o.total !== '' && Number.isFinite(Number(o.total));
  const total = totalDa ? cent(o.total) : rechnerisch;
  const D = total - rechnerisch;

  // Regel 3 + 5: Aufteilungsschlüssel aus den Warenwerten (+ Gratiswert)
  const N = W + f7 + f19;
  let a19 = 0, aM = 0, aS = 1;
  if (N > 0) {
    a19 = Math.min(1, Math.max(0, (g + f19) / N));
    aM = Math.min(1, Math.max(0, (m + f7) / N));
    aS = Math.max(0, 1 - a19 - aM);
  } else if (total !== 0) {
    unklar.push({ name: '(keine Warenpositionen)', grund: 'Betrag ohne Waren, als Speise gerechnet' });
  }

  // Regel 8: je Satz runden, Rundungsrest an den größeren Anteil
  let b19 = rund(total * a19);
  let b7 = rund(total * (1 - a19));
  const rest = total - b7 - b19;
  if (rest) { if (Math.abs(b19) > Math.abs(b7)) b19 += rest; else b7 += rest; }
  const n7 = rund(b7 * 100 / (100 + saetze.speisen));
  const n19 = rund(b19 * 100 / (100 + saetze.getraenke));

  // Gruppen: Gebühren, Rabatt und Abweichung nach demselben Schlüssel; die Waren sind
  // der Rest, damit jede Spalte exakt auf brutto7 bzw. brutto19 aufgeht.
  const teil = x => { const t19 = rund(x * a19); return [x - t19, t19]; };
  const [l7, l19] = teil(L), [sv7, sv19] = teil(S), [r7, r19] = teil(R), [d7, d19] = teil(D);
  const waren19 = b19 - l19 - sv19 + r19 - d19;
  const waren7 = b7 - l7 - sv7 + r7 - d7;
  const milch7 = (aS + aM) > 0 ? rund(waren7 * aM / (aS + aM)) : 0;
  const speisen7 = waren7 - milch7;

  return {
    version: VERSION,
    orderNum: o.orderNum,
    saetze,
    brutto7: euro(b7), netto7: euro(n7), ust7: euro(b7 - n7),
    brutto19: euro(b19), netto19: euro(n19), ust19: euro(b19 - n19),
    gruppen: {
      speisen7: euro(speisen7), milch7: euro(milch7), getraenke19: euro(waren19),
      liefer7: euro(l7), liefer19: euro(l19), service7: euro(sv7), service19: euro(sv19),
      rabatt7: euro(r7), rabatt19: euro(r19), abweichung7: euro(d7), abweichung19: euro(d19),
    },
    anteil19: a19,
    warenwert: euro(W),
    gratisModus: modus,
    gratisWert: euro(f7 + f19),            // in den Schlüssel eingegangen (0 bei Modus 'null')
    gratis,                                // erkannte Gratis-Getränke mit Kartenpreis
    gratisSpeise,                          // Gratis-Speisen (0 €, ohne Einfluss auf den Schlüssel)
    menues,
    unklar,
    abweichung: euro(D),                   // total − (Positionen + Gebühren − Rabatt)
    totalFehlt: !totalDa,
  };
}

// Summen über viele Bestellungen – aus den bereits gerundeten Einzelwerten
function summieren(ergebnisse) {
  const f = ['brutto7', 'netto7', 'ust7', 'brutto19', 'netto19', 'ust19'];
  const gf = ['speisen7', 'milch7', 'getraenke19', 'liefer7', 'liefer19', 'service7', 'service19', 'rabatt7', 'rabatt19', 'abweichung7', 'abweichung19'];
  const c = Object.fromEntries(f.map(k => [k, 0]));
  const gc = Object.fromEntries(gf.map(k => [k, 0]));
  const satz = {};
  const add = (pz, b, n, u) => {
    if (!satz[pz]) satz[pz] = { brutto: 0, netto: 0, ust: 0 };
    satz[pz].brutto += b; satz[pz].netto += n; satz[pz].ust += u;
  };
  const unklar = [], abweichungen = [], menues = [];
  let anzahl = 0, gratisWert = 0, gratisAnzahl = 0, gratisKartenwert = 0, gratisSpeisen = 0;
  for (const r of ergebnisse || []) {
    if (!r) continue;
    anzahl++;
    for (const k of f) c[k] += cent(r[k]);
    for (const k of gf) gc[k] += cent(r.gruppen[k]);
    add(r.saetze.speisen, cent(r.brutto7), cent(r.netto7), cent(r.ust7));
    add(r.saetze.getraenke, cent(r.brutto19), cent(r.netto19), cent(r.ust19));
    gratisWert += cent(r.gratisWert);
    for (const x of r.gratis) { gratisAnzahl += x.menge; gratisKartenwert += cent(x.preis) * x.menge; }
    for (const x of r.gratisSpeise || []) gratisSpeisen += x.menge;
    for (const x of r.menues) menues.push({ orderNum: r.orderNum, ...x });
    for (const u of r.unklar) unklar.push({ orderNum: r.orderNum, ...u });
    if (cent(r.abweichung) !== 0 || r.totalFehlt) abweichungen.push({ orderNum: r.orderNum, betrag: r.abweichung, totalFehlt: !!r.totalFehlt });
  }
  const nachSatz = Object.keys(satz).map(Number).sort((a, b) => a - b)
    .map(p => ({ satz: p, brutto: euro(satz[p].brutto), netto: euro(satz[p].netto), ust: euro(satz[p].ust) }));
  return {
    anzahl,
    ...Object.fromEntries(f.map(k => [k, euro(c[k])])),
    brutto: euro(c.brutto7 + c.brutto19),
    netto: euro(c.netto7 + c.netto19),
    ust: euro(c.ust7 + c.ust19),
    gruppen: Object.fromEntries(gf.map(k => [k, euro(gc[k])])),
    nachSatz,
    gratisWert: euro(gratisWert), gratisAnzahl, gratisKartenwert: euro(gratisKartenwert), gratisSpeisen,
    menues,
    unklar,
    unklarBestellungen: [...new Set(unklar.map(u => u.orderNum))],
    abweichungen,
  };
}

// Alle Bestellungen eines Berichts auswerten, nach Bestellzeit sortiert
function auswerten(orders, karte, opt = {}) {
  const sortiert = [...(orders || [])].sort((a, b) =>
    (new Date(a.createdAt) - new Date(b.createdAt)) || ((a.orderNum || 0) - (b.orderNum || 0)));
  const eintraege = sortiert.map(order => ({ order, ust: aufteilen(order, karte, opt) }));
  return { eintraege, summe: summieren(eintraege.map(e => e.ust)), gratisModus: opt.gratisModus || GRATIS_MODUS };
}

// ─── Ausgabe-Helfer ──────────────────────────────────────────────
const zahl = n => (Number(n) || 0).toFixed(2).replace('.', ',');
const eur = n => zahl(n) + ' €';
const ZAHLART = { bar: 'Bar', stripe: 'Online (Stripe)', karte: 'EC-Karte', paypal: 'PayPal' };
const STATUS = { pending: 'neu', confirmed: 'bestätigt', preparing: 'in Zubereitung', ready: 'fertig',
  delivered: 'abgeschlossen', cancelled: 'storniert', awaiting_payment: 'wartet auf Zahlung' };
const ZAHLSTATUS = { paid: 'bezahlt', unpaid: 'offen', pending: 'ausstehend', refunded: 'erstattet' };
const zahlartText = o => ZAHLART[o.payment] || o.payment || '';
const artText = o => (o.mode === 'lieferung' ? 'Lieferung' : 'Abholung');
const datumText = d => new Date(d).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' });
const zeitText = d => new Date(d).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });

function satzBeschriftung(eintraege) {
  const paare = new Set((eintraege || []).map(e => `${e.ust.saetze.speisen}/${e.ust.saetze.getraenke}`));
  if (paare.size > 1) return { s: 'Speisen', g: 'Getränke' };
  const s = paare.size ? eintraege[0].ust.saetze : saetzeAm(new Date());
  return { s: `${s.speisen} %`, g: `${s.getraenke} %` };
}

function hinweisText(ust) {
  const t = [];
  if (ust.unklar.length) t.push('nicht eindeutig zugeordnet: ' + ust.unklar.map(u => `${u.name} (${u.grund})`).join(', '));
  if (ust.gratis.length) t.push('Gratis-Getränk: ' + ust.gratis.map(g => `${g.menge > 1 ? g.menge + ' × ' : ''}${g.name} (Kartenpreis ${eur(g.preis)})`).join(', '));
  if (ust.menues.length) t.push('Menü geteilt: ' + ust.menues.map(m => `${m.name} (Getränkeanteil ${m.getraenk} ${eur(m.anteilGetraenk)})`).join(', '));
  if (ust.totalFehlt) t.push('Gesamtbetrag fehlt, aus Positionen gerechnet');
  else if (cent(ust.abweichung) !== 0) t.push(`Gesamtbetrag weicht um ${ust.abweichung > 0 ? '+' : ''}${eur(ust.abweichung)} von Positionen + Gebühren - Rabatt ab`);
  return t.join('; ');
}

// CSV für den Steuerberater: UTF-8 mit BOM, Semikolon, Dezimalkomma, eine Zeile je
// Bestellung, Summenzeile. Spalten 1–12 wie in Ahaus (abgleich.py liest Spalte 6).
function csvUmsaetze(auswertung) {
  const { eintraege, summe } = auswertung;
  const zelle = v => {
    const s = String(v == null ? '' : v);
    return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const b = satzBeschriftung(eintraege);
  const kopf = ['Nr.', 'Datum', 'Uhrzeit', 'Art', 'Zahlart', 'Brutto gesamt',
    `Brutto ${b.s}`, `Netto ${b.s}`, `USt ${b.s}`, `Brutto ${b.g}`, `Netto ${b.g}`, `USt ${b.g}`,
    `Speisen (${b.s})`, `Milchgetränke (${b.s})`, `Getränke (${b.g})`,
    'Liefergebühr', `Liefergebühr-Anteil ${b.s}`, `Liefergebühr-Anteil ${b.g}`,
    'Servicegebühr', `Servicegebühr-Anteil ${b.s}`, `Servicegebühr-Anteil ${b.g}`,
    'Rabatt', 'Gratis-Getränke (Einzelpreis im Schlüssel)', 'Status', 'Zahlstatus', 'Hinweis'];
  const zeilen = [kopf];
  let liefer = 0, service = 0, rabatt = 0, brutto = 0;
  for (const { order: o, ust: u } of eintraege) {
    const gr = u.gruppen;
    liefer += cent(o.deliveryFee); service += cent(o.serviceFee); rabatt += cent(o.discount);
    brutto += cent(u.brutto7) + cent(u.brutto19);
    zeilen.push([o.orderNum, datumText(o.createdAt), zeitText(o.createdAt), artText(o), zahlartText(o),
      zahl(euro(cent(u.brutto7) + cent(u.brutto19))),
      zahl(u.brutto7), zahl(u.netto7), zahl(u.ust7), zahl(u.brutto19), zahl(u.netto19), zahl(u.ust19),
      zahl(gr.speisen7), zahl(gr.milch7), zahl(gr.getraenke19),
      zahl(o.deliveryFee), zahl(gr.liefer7), zahl(gr.liefer19),
      zahl(o.serviceFee), zahl(gr.service7), zahl(gr.service19),
      zahl(o.discount), zahl(u.gratisWert),
      STATUS[o.status] || o.status || '', ZAHLSTATUS[o.paymentStatus] || o.paymentStatus || '', hinweisText(u)]);
  }
  const g = summe.gruppen;
  zeilen.push([`Summe (${summe.anzahl} Bestellungen)`, '', '', '', '', zahl(euro(brutto)),
    zahl(summe.brutto7), zahl(summe.netto7), zahl(summe.ust7), zahl(summe.brutto19), zahl(summe.netto19), zahl(summe.ust19),
    zahl(g.speisen7), zahl(g.milch7), zahl(g.getraenke19),
    zahl(euro(liefer)), zahl(g.liefer7), zahl(g.liefer19),
    zahl(euro(service)), zahl(g.service7), zahl(g.service19),
    zahl(euro(rabatt)), zahl(summe.gratisWert), '', '',
    summe.unklarBestellungen.length ? `${summe.unklarBestellungen.length} Bestellung(en) nicht eindeutig zugeordnet` : '']);
  return '﻿' + zeilen.map(z => z.map(zelle).join(';')).join('\r\n') + '\r\n';
}

module.exports = {
  STEUERSAETZE, GRATIS_MODI, GRATIS_MODUS, VERSION,
  cent, rund, euro, norm, preisAm, berlinTag, saetzeAm,
  karteBauen, finde, extraArt, gratisName, menueNachMuster, speisePreisVon, positionAufteilen, aufteilen, summieren, auswerten,
  zahl, eur, zahlartText, artText, datumText, zeitText, satzBeschriftung, hinweisText, csvUmsaetze,
  STATUS, ZAHLSTATUS,
};
