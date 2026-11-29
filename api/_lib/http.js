// Utilitaires communs aux fonctions Vercel (format Web Request / Response).
import { createHash, timingSafeEqual } from 'node:crypto';

export const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

export function fail(status, message) {
  return Object.assign(new Error(message), { status, public: true });
}

/** Réponse client : le message n'est renvoyé que s'il a été rédigé par nous. Le détail brut part dans les logs. */
export function clientError(error, fallback = 'Erreur interne.') {
  const status = Number(error?.status);
  const code = status >= 400 && status < 600 ? status : 500;
  if (code >= 500) console.error(fallback, error?.public ? error.message : error);
  if (error?.public && typeof error.message === 'string') return json(code, { error: error.message });
  return json(code, { error: fallback });
}

export async function readJson(request, max = 2_000_000) {
  const raw = await request.text();
  if (raw.length > max) throw fail(413, 'Requête trop volumineuse.');
  try { return raw ? JSON.parse(raw) : {}; } catch { throw fail(400, 'JSON invalide.'); }
}

export const clean = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const SHOP_KEY_RE = /^[a-f0-9]{48}$/;
const HASH_RE = /^[a-f0-9]{64}$/;

export function hashShopKey(key) {
  return createHash('sha256').update('mimo-shop-v1:' + String(key)).digest('hex');
}

/**
 * La boutique n'appartient qu'à la clé dont l'empreinte est dans MIMO_SHOP_KEY_HASH.
 * Le premier appel ne peut plus s'en déclarer propriétaire.
 * @returns {null | Error}
 */
export function authorizeShop(request, bodyKey) {
  const expected = String(process.env.MIMO_SHOP_KEY_HASH || '').trim().toLowerCase();
  if (!HASH_RE.test(expected)) {
    return fail(503, "La boutique n'est pas verrouillée côté serveur. Ajoute MIMO_SHOP_KEY_HASH (empreinte SHA-256 de la clé de boutique) dans les variables d'environnement Vercel, puis redéploie.");
  }
  const header = String(request?.headers?.get?.('x-mimo-key') || '').trim().toLowerCase();
  const fromBody = String(bodyKey || '').trim().toLowerCase();
  const presented = SHOP_KEY_RE.test(header) ? header : fromBody;
  if (!SHOP_KEY_RE.test(presented)) return fail(401, 'Clé de boutique requise.');
  if (SHOP_KEY_RE.test(header) && SHOP_KEY_RE.test(fromBody) && header !== fromBody) {
    return fail(403, 'Cette clé ne correspond pas à la boutique configurée sur le serveur.');
  }
  const got = Buffer.from(hashShopKey(presented), 'hex');
  const exp = Buffer.from(expected, 'hex');
  if (got.length !== exp.length || !timingSafeEqual(got, exp)) {
    return fail(403, 'Cette clé ne correspond pas à la boutique configurée sur le serveur.');
  }
  return null;
}

// Limite de débit simple, en mémoire (par instance). Ce n'est pas le contrôle d'accès :
// l'empreinte de la clé l'est. Le seau optionnel borne une clé déjà acceptée, quel que soit l'IP.
const hits = new Map();
export function resetRateLimits() { hits.clear(); }
export function rateLimited(request, max = 30, windowMs = 60_000, bucket = '') {
  const ip = String(request?.headers?.get?.('x-forwarded-for') || 'local').split(',')[0].trim() || 'local';
  const id = `${bucket || ip}|${max}|${windowMs}`;
  const now = Date.now();
  if (hits.size > 2000) {
    for (const [k, rec] of hits) if (now - rec.start > windowMs) hits.delete(k);
  }
  const rec = hits.get(id) || { start: now, n: 0 };
  if (now - rec.start > windowMs) { rec.start = now; rec.n = 0; }
  rec.n += 1;
  hits.set(id, rec);
  return rec.n > max;
}
