// Bestellformular (formular.js): Pflichtfelder, Straße/Hausnummer, Zahlart-Kacheln, und
// die Felder in index.html und account.html. Läuft ohne Browser: npm test
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');
const F = require('../formular');

const wurzel  = path.join(__dirname, '..');
const index   = fs.readFileSync(path.join(wurzel, 'index.html'), 'utf8');
const konto   = fs.readFileSync(path.join(wurzel, 'account.html'), 'utf8');
const feld = (html, id) => { const m = new RegExp(`<(?:input|select|textarea)[^>]*\\bid="${id}"[^>]*>`).exec(html); assert.ok(m, id); return m[0]; };

const VOLL = { vorname: 'Lea', nachname: 'Test', telefon: '0171 1234567', email: 'lea@example.org', strasse: 'Stromberger Str.', hausnummer: '1' };

test('Pflichtfelder: alles da → keine Meldung, Abholung braucht keine Adresse', () => {
  assert.deepEqual(F.pruefen(VOLL, 'lieferung'), []);
  assert.deepEqual(F.pruefen({ ...VOLL, strasse: '', hausnummer: '' }, 'abholung'), []);
});

test('Pflichtfelder: Meldungen in Reihenfolge des Formulars, je Feld eine', () => {
  const f = F.pruefen({ vorname: ' ', telefon: '12', email: 'lea@', strasse: 'X' }, 'lieferung');
  assert.deepEqual(f.map(x => x.feld), ['vorname', 'nachname', 'telefon', 'email', 'hausnummer']);
  assert.ok(f.every(x => typeof x.text === 'string' && x.text.length > 10));
  assert.deepEqual(F.pruefen({ ...VOLL, email: 'lea.example.org' }, 'abholung').map(x => x.feld), ['email']);
  assert.deepEqual(F.pruefen({ ...VOLL, telefon: '+49 (0)2381 958' }, 'abholung'), []);
  assert.deepEqual(F.pruefen(null, 'abholung').map(x => x.feld), ['vorname', 'nachname', 'telefon', 'email']);
});

test('Straße mit Hausnummer in einer Zeile wird getrennt', () => {
  assert.deepEqual(F.strasseTeilen('Stromberger Str. 135'), { strasse: 'Stromberger Str.', hausnummer: '135' });
  assert.deepEqual(F.strasseTeilen('Am Bahnhof 12 a'), { strasse: 'Am Bahnhof', hausnummer: '12a' });
  assert.deepEqual(F.strasseTeilen('Hauptstraße 3-5'), { strasse: 'Hauptstraße', hausnummer: '3-5' });
  assert.equal(F.strasseTeilen('Stromberger Str.'), null);
  assert.equal(F.strasseTeilen('Straße des 17. Juni'), null);
  assert.equal(F.strasseTeilen('178'), null);
});

test('Kacheln: Online zuerst mit „Karte, Apple Pay, Google Pay“, dann bar', () => {
  assert.deepEqual(F.reihenfolge(['bar', 'stripe']), ['stripe', 'bar']);
  assert.deepEqual(F.reihenfolge(['bar']), ['bar']);
  assert.deepEqual(F.kachelText('stripe'), { titel: 'Online bezahlen', unter: 'Karte, Apple Pay, Google Pay' });
  assert.equal(F.kachelText('bar').titel, 'Bar bei Übergabe');
  assert.equal(F.kachelText('gutschein', '🎟 Gutschein').titel, 'Gutschein');
});

test('index.html: Felder mit name, autocomplete, inputmode, enterkeyhint; Pflicht mit *', () => {
  const soll = {
    'c-vorname': ['name="vorname"', 'autocomplete="given-name"', 'enterkeyhint="next"', 'required', 'placeholder="Vorname *"'],
    'c-nachname': ['name="nachname"', 'autocomplete="family-name"', 'required'],
    'c-telefon': ['name="telefon"', 'autocomplete="tel"', 'inputmode="tel"', 'required'],
    'c-email': ['name="email"', 'autocomplete="email"', 'inputmode="email"', 'required'],
    'c-strasse': ['name="strasse"', 'autocomplete="address-line1"', 'required'],
    'c-hausnummer': ['name="hausnummer"', 'required'],
    'c-stadt': ['name="ort"', 'autocomplete="address-level2"'],
    'c-zahlung': ['name="zahlung"'],
  };
  for (const [id, attrs] of Object.entries(soll)) for (const a of attrs) assert.ok(feld(index, id).includes(a), `${id}: ${a}`);
  assert.match(index, /Felder mit \* brauchen wir für deine Bestellung\./);
});

test('index.html: Zahlart-Kacheln hängen am versteckten Auswahlfeld, Logik bleibt', () => {
  assert.match(index, /<div id="zahlart-kacheln" class="zahlart-kacheln" role="radiogroup"[^>]*hidden><\/div>/);
  // Das Auswahlfeld bleibt mit beiden Optionen und onchange, der Hinweis für „nur bar“ bleibt
  assert.match(feld(index, 'c-zahlung'), /onchange="togglePaymentLogos\(\)"/);
  assert.match(index, /<option value="stripe">/);
  assert.match(index, /<option value="bar">/);
  assert.match(index, /id="zahlung-hinweis"/);
  assert.match(index, /Formular\.abgleichen\(\);[^\n]*OPT:FORMULAR/);
  assert.match(index, /window\.ONLINE_ZAHLUNG_AKTIV = true;/);   // Schalter des Ladens bleibt
  // Prüfung am Feld vor den alten alert-Prüfungen
  const a = index.indexOf('Formular.pruefenUndZeigen(');
  assert.ok(a > 0 && a < index.indexOf('alert("Bitte gib Vor- und Nachnamen ein.")'));
  assert.match(index, /<script src="formular\.js"><\/script>/);
});

test('account.html: Anmelden und Registrieren mit passenden Angaben', () => {
  const soll = {
    'login-email': ['autocomplete="email"', 'inputmode="email"', 'name="email"'],
    'login-password': ['autocomplete="current-password"', 'name="password"'],
    'reg-email': ['autocomplete="email"', 'inputmode="email"'],
    'reg-password': ['autocomplete="new-password"'],
    'reg-first': ['autocomplete="given-name"'], 'reg-last': ['autocomplete="family-name"'],
    'reg-phone': ['autocomplete="tel"', 'inputmode="tel"'],
  };
  for (const [id, attrs] of Object.entries(soll)) for (const a of attrs) assert.ok(feld(konto, id).includes(a), `${id}: ${a}`);
});
