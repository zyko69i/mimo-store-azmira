// Ventes et corrections de stock envoyées par Bordy → appareil de l'admin (boîte aux lettres).
//  POST   /api/bordy/sales      (Bearer BORDY_CALLBACK_TOKEN) : dépôt d'une vente ou d'une correction
//  GET    /api/bordy/sales      (Bearer ou session admin)     : entrées en attente
//  DELETE /api/bordy/sales?key= (Bearer)                       : annule une entrée en attente
//  POST   /api/bordy/sales/ack  (session admin)                : l'app confirme → entrées effacées
// Une vente est identifiée par sa clé (ex. sale:leboncoin:380434075) : la renvoyer met à jour
// la même vente (statut du colis, suivi…), sans doublon.
import { createHash, timingSafeEqual } from 'node:crypto';
import { json, readJson, clean, rateLimited } from './_lib/http.js';
import { getSession } from './auth.js';
import { locked, readSalesBox, writeSalesBox, RETENTION_MS } from './_lib/importInbox.js';

const SALE_STATUSES = ['a_envoyer', 'envoye', 'livre', 'paye'];
const PLATFORMS = ['vinted', 'leboncoin', 'ebay', 'facebook', 'vitrine', 'main_propre'];
const KEY_RE = /^[A-Za-z0-9_.:\-/]{1,160}$/;
const MAX_LIST = 500;

function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a || '')).digest();
  const hb = createHash('sha256').update(String(b || '')).digest();
  return timingSafeEqual(ha, hb);
}
function bearerOk(request) {
  const token = (process.env.BORDY_CALLBACK_TOKEN || '').trim();
  if (!token) return false;
  const m = (request.headers.get('authorization') || '').match(/^Bearer\s+(\S+)$/i);
  return !!m && safeEqual(m[1], token);
}
const key = (v) => { const s = clean(v, 160); return KEY_RE.test(s) ? s : ''; };
const num = (v) => { const n = typeof v === 'string' ? +v.replace(',', '.').replace(/[^\d.]/g, '') : +v; return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0; };
const keys = (arr) => [...new Set((Array.isArray(arr) ? arr : []).slice(0, MAX_LIST).map(key).filter(Boolean))];

function parseEntry(b, now) {
  const type = clean(b?.type, 20).toLowerCase();
  if (type === 'sale') {
    const itemKey = key(b.itemKey);
    if (!itemKey) throw new Error('itemKey requis (id, MS-0001, SKU ou vinted:123).');
    const platform = clean(b.platform, 20).toLowerCase();
    if (!PLATFORMS.includes(platform)) throw new Error('Plateforme inconnue.');
    const status = clean(b.status || 'a_envoyer', 20).toLowerCase();
    if (!SALE_STATUSES.includes(status)) throw new Error('Statut de colis inconnu (a_envoyer, envoye, livre, paye).');
    const date = clean(b.date, 40);
    if (date && Number.isNaN(Date.parse(date))) throw new Error('Date invalide.');
    const tx = clean(b.transactionId, 80).replace(/[^A-Za-z0-9_-]/g, '');
    const k = key(b.key) || `sale:${platform}:${tx || itemKey}`;
    return {
      key: k, type, version: now, receivedAt: now, itemKey, platform, status,
      price: num(b.price), shippingCost: num(b.shippingCost), fees: num(b.fees), buyer: clean(b.buyer, 80),
      date: date || now, transactionId: tx, tracking: clean(b.tracking, 80), note: clean(b.note, 300),
      handover: !!b.handover, title: clean(b.title, 120), brand: clean(b.brand, 60), size: clean(b.size, 30),
      altKeys: keys(b.altKeys).slice(0, 10),
    };
  }
  if (type === 'correction') {
    const sold = keys(b.sold), unsold = keys(b.unsold);
    const restoreOthers = !!b.restoreOthers;
    if (!sold.length && !unsold.length && !restoreOthers) throw new Error('Correction vide (sold, unsold ou restoreOthers).');
    return { key: key(b.key) || `correction:${now}`, type, version: now, receivedAt: now, sold, unsold, restoreOthers, note: clean(b.note, 300) };
  }
  throw new Error('type attendu : sale ou correction.');
}

export async function POST(request) {
  if (!bearerOk(request)) return json(401, { error: 'Jeton invalide.' });
  if (rateLimited(request, 60)) return json(429, { error: 'Trop d’envois, patiente une minute.' });
  try {
    const body = await readJson(request, 500_000);
    const list = Array.isArray(body.entries) ? body.entries : [body];
    if (!list.length || list.length > 50) return json(400, { error: '1 à 50 entrées par envoi.' });
    const now = new Date().toISOString();
    const received = [], errors = [];
    const parsed = [];
    list.forEach((b, i) => { try { parsed.push(parseEntry(b, now)); } catch (e) { errors.push({ index: i, error: e.message }); } });
    if (parsed.length) {
      await locked(async () => {
        const box = await readSalesBox();
        for (const e of parsed) { const replaced = !!box.entries[e.key]; box.entries[e.key] = e; received.push({ key: e.key, type: e.type, version: e.version, replaced }); }
        prune(box);
        await writeSalesBox(box);
      });
    }
    console.log(`[ventes] reçu ${received.length} entrée(s), ${errors.length} refus`);
    return json(received.length ? 200 : 400, { ok: received.length > 0, received, errors });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Enregistrement impossible.' });
  }
}

function prune(box) {
  const limit = Date.now() - RETENTION_MS;
  for (const [k, v] of Object.entries(box.entries)) if (!(Date.parse(v?.receivedAt || '') >= limit)) delete box.entries[k];
}

export async function GET(request) {
  if (!bearerOk(request)) {
    const user = await getSession(request).catch(() => null);
    if (!user) return json(401, { error: 'Connexion requise.' });
    if (user.role !== 'admin') return json(403, { error: 'Réservé à l’administrateur.' });
  }
  try {
    const box = await readSalesBox();
    const entries = Object.values(box.entries).sort((a, b) => String(a.receivedAt).localeCompare(String(b.receivedAt)));
    return json(200, { entries });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Ventes indisponibles.' });
  }
}

export async function DELETE(request) {
  if (!bearerOk(request)) return json(401, { error: 'Jeton invalide.' });
  try {
    const k = key(new URL(request.url).searchParams.get('key'));
    if (!k) return json(400, { error: 'key requis.' });
    const removed = await locked(async () => {
      const box = await readSalesBox();
      if (!box.entries[k]) return false;
      delete box.entries[k]; await writeSalesBox(box); return true;
    });
    return json(200, { ok: true, key: k, removed });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Suppression impossible.' });
  }
}

export async function POST_ACK(request) {
  try {
    const body = await readJson(request, 200_000);
    const entries = (Array.isArray(body.entries) ? body.entries : []).slice(0, MAX_LIST).map((e) => ({ key: key(e?.key), version: clean(e?.version, 40) })).filter((e) => e.key && e.version);
    const removed = entries.length ? await locked(async () => {
      const box = await readSalesBox();
      let n = 0;
      for (const { key: k, version } of entries) if (box.entries[k] && box.entries[k].version === version) { delete box.entries[k]; n++; }
      if (n) await writeSalesBox(box);
      return n;
    }) : 0;
    return json(200, { ok: true, removed });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Confirmation impossible.' });
  }
}
