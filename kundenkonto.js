// ─── Bestellung einem Kundenkonto zuordnen ───────────────────────
// Ist der Gast im Kundenkonto angemeldet, schickt die Bestellseite (index.html)
// sein Anmelde-Token (localStorage "customerToken") als "Authorization: Bearer …"
// mit. Beide Bestellwege (bar: POST /api/orders, online: POST
// /api/create-stripe-checkout) lesen daraus die Kunden-ID und speichern sie als
// userId an der Bestellung. Nur darüber findet GET /api/account/orders sie für
// den Verlauf im Kundenkonto und POST /api/account/reorder/:id für "Erneut bestellen".
//
// Fehlt das Token, ist es abgelaufen, kaputt oder gar kein Kunden-Token (etwa das
// Admin-Token der Kasse, gleiches JWT_SECRET), wird die Bestellung trotzdem
// angenommen, nur ohne Zuordnung. Diese Funktion wirft nie.
//
// Eigene Datei ohne Datenbank, damit sie sich ohne Server testen lässt
// (test/kundenkonto.test.js).

const OBJECT_ID = /^[0-9a-f]{24}$/i;

/**
 * @param {string|undefined} kopf    Inhalt des Authorization-Headers
 * @param {(token: string) => any} pruefen  z. B. t => jwt.verify(t, JWT_SECRET); wirft bei ungültigem Token
 * @returns {string|null} Kunden-ID oder null (Gastbestellung)
 */
function kundenIdAusKopf(kopf, pruefen) {
  if (typeof kopf !== 'string' || !kopf.startsWith('Bearer ')) return null;
  const token = kopf.slice(7).trim();
  if (!token) return null;
  let inhalt;
  try { inhalt = pruefen(token); } catch { return null; }
  if (!inhalt || typeof inhalt !== 'object') return null;
  if (inhalt.role) return null;   // Admin-Token (role: 'admin') ist kein Kunde
  const id = inhalt.id;
  return typeof id === 'string' && OBJECT_ID.test(id) ? id : null;
}

module.exports = { kundenIdAusKopf };
