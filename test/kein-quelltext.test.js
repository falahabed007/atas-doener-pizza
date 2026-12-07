// Der Server darf seinen eigenen Ordner nicht ausliefern: Über die api-Adresse
// waren sonst server.js, stammdaten.json, Menue/ und test/ für jeden lesbar.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const quelle = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8')
  .split('\n').filter(z => !z.trim().startsWith('//')).join('\n');

test('server.js liefert keine statischen Dateien aus', () => {
  assert.ok(!/express\.static\s*\(/.test(quelle), 'express.static gefunden');
  assert.ok(!/\.sendFile\s*\(/.test(quelle), 'sendFile gefunden');
});
