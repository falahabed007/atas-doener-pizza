// Die Bestellseite lädt kein Stripe.js. Das Skript (js.stripe.com) stand bis 07.12.2026 in
// index.html, wurde aber nie benutzt: Die Online-Zahlung leitet nur auf die Checkout-Adresse
// weiter, die der Server bei Stripe anlegt (/api/create-stripe-checkout → data.url). Stripe.js
// setzte schon beim Laden der Seite Cookies (__stripe_mid, __stripe_sid). Nicht wieder einbauen.
const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const path   = require('node:path');

const wurzel = path.join(__dirname, '..');
const SEITEN = ['index.html', 'account.html', 'impressum.html', 'datenschutz.html']
  .filter(s => fs.existsSync(path.join(wurzel, s)));

test('keine Seite lädt Stripe.js', () => {
  for (const s of SEITEN) {
    const html = fs.readFileSync(path.join(wurzel, s), 'utf8');
    assert.doesNotMatch(html, /js\.stripe\.com/, s);
    assert.doesNotMatch(html, /<script[^>]+src=["'][^"']*stripe[^"']*["']/i, s);
  }
});

test('Online-Zahlung braucht Stripe.js nicht: kein Stripe(…)-Aufruf, Weiterleitung auf data.url', () => {
  const index = fs.readFileSync(path.join(wurzel, 'index.html'), 'utf8');
  assert.doesNotMatch(index, /\bStripe\(|window\.Stripe|redirectToCheckout/);   // „Stripe (siehe …)“ in Rechtstexten ist kein Aufruf
  assert.match(index, /redirectToOnlinePayment\('\/api\/create-stripe-checkout'/);
  assert.match(index, /window\.location\.href = data\.url;/);
});
