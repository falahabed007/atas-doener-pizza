// ─── „Beliebt“: Server-Teil (nur Server, wird nicht ausgeliefert) ─────────────
// GET /api/beliebt → { artikel: ["01 Margherita", …] }: die Namen der bis zu 12
// meistbestellten Kartenartikel der letzten 60 Tage, nach Menge sortiert, OHNE Zahlen.
// Gezählt werden echte Web- und Kassen-Bestellungen (ohne storniert, ohne
// awaiting_payment); Getränke, Zusatzartikel, Mittagsmenüs und Gratisartikel nicht.
// Unter 30 gezählten Positionen: leere Liste. Das Ergebnis hält eine Stunde im
// Speicher (nach einem Fehler fünf Minuten, dann leer). Regeln und Namens-Zuordnung:
// beliebt.js.
//
// Anschluss in server.js (Marker OPT:BELIEBT), nach Order:
//   require('./beliebt-server')(app, { Order, menuDatei: path.join(__dirname, 'Menue', 'menu.json') });
const fs = require('fs');
const B = require('./beliebt');

const TAGE = 60;
const HALTEN_MS = 60 * 60 * 1000;
const NACH_FEHLER_MS = 5 * 60 * 1000;

async function berechnen({ Order, menuDatei, jetzt = new Date() }) {
  const index = B.kartenIndex(JSON.parse(fs.readFileSync(menuDatei, 'utf8')));
  const seit = new Date(jetzt.getTime() - TAGE * 24 * 60 * 60 * 1000);
  const bestellungen = await Order.find({ createdAt: { $gte: seit }, status: { $nin: ['cancelled', 'awaiting_payment'] } })
    .select('items.name items.qty').lean();
  return B.zaehlen(bestellungen, index).artikel;
}

module.exports = function beliebtEinbauen(app, { Order, menuDatei }) {
  let gemerkt = { bis: 0, artikel: [] };
  app.get('/api/beliebt', async (req, res) => {
    const jetzt = Date.now();
    if (jetzt >= gemerkt.bis) {
      try {
        gemerkt = { bis: jetzt + HALTEN_MS, artikel: await berechnen({ Order, menuDatei }) };
      } catch (e) {
        console.error('Beliebt:', e.message);
        gemerkt = { bis: jetzt + NACH_FEHLER_MS, artikel: [] };
      }
    }
    res.set('Cache-Control', 'public, max-age=600');
    res.json({ artikel: gemerkt.artikel });
  });
};

module.exports.berechnen = berechnen;
