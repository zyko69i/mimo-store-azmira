// MiMo Store Azmira — vitrine publique stockée dans Vercel Blob (store privé recommandé).
// GET  /api/shop            → catalogue publié (JSON)
// GET  /api/shop?photo=ID   → photo d'un article publié
// POST /api/shop            → publication. Propriétaire = empreinte MIMO_SHOP_KEY_HASH, pas le premier appel.
import { put, get, del, list } from '@vercel/blob';
import { json, readJson, clean, clientError, authorizeShop, rateLimited } from './_lib/http.js';
import { PHOTO_ID, MAX_PHOTOS, admitPhoto, orphanPathnames, photoIdFromPathname } from './_lib/photos.js';

const ACCESS = process.env.MIMO_BLOB_ACCESS === 'public' ? 'public' : 'private';
const ROOT = 'mimo-shop/';
const configured = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

async function readText(path) {
  const r = await get(ROOT + path, { access: ACCESS, useCache: false });
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  return await new Response(r.stream).text();
}
const write = (path, data, contentType) =>
  put(ROOT + path, data, { access: ACCESS, addRandomSuffix: false, allowOverwrite: true, contentType, cacheControlMaxAge: 60 });

async function listPhotoBlobs() {
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix: ROOT + 'photos/', cursor, limit: 1000 });
    blobs.push(...(page.blobs || []));
    cursor = page.hasMore && page.cursor && page.cursor !== cursor ? page.cursor : undefined;
  } while (cursor);
  return blobs;
}

async function readPhotoIndex() {
  const raw = await readText('photo-index.json');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.ids) ? parsed.ids.filter((id) => PHOTO_ID.test(id)) : [];
  } catch { return []; }
}

async function writePhotoIndex(ids) {
  await write('photo-index.json', JSON.stringify({ ids }), 'application/json');
}

/** Index local, ou inventaire Blob s'il n'existe pas encore (photos publiées avant le plafond). */
async function knownPhotoIds() {
  const indexed = await readPhotoIndex();
  if (indexed.length) return indexed;
  const ids = (await listPhotoBlobs()).map((b) => photoIdFromPathname(b.pathname)).filter(Boolean);
  if (ids.length) await writePhotoIndex(ids);
  return ids;
}

async function removeOrphans(keep) {
  const blobs = await listPhotoBlobs();
  const orphans = orphanPathnames(blobs, keep);
  for (let i = 0; i < orphans.length; i += 100) await del(orphans.slice(i, i + 100));
  const present = new Set(blobs.map((b) => photoIdFromPathname(b.pathname)).filter(Boolean));
  await writePhotoIndex(keep.filter((id) => present.has(id) && !orphans.some((p) => photoIdFromPathname(p) === id)));
}

export async function GET(request) {
  if (!configured()) return json(503, { error: 'La vitrine en ligne n’est pas encore activée (stockage Vercel Blob non connecté).', configured: false });
  const url = new URL(request.url);
  const photo = url.searchParams.get('photo');
  try {
    if (photo) {
      if (!PHOTO_ID.test(photo)) return json(400, { error: 'Photo invalide.' });
      const r = await get(ROOT + 'photos/' + photo + '.jpg', { access: ACCESS });
      if (!r || r.statusCode !== 200 || !r.stream) return json(404, { error: 'Photo introuvable.' });
      return new Response(r.stream, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=300' } });
    }
    const raw = await readText('catalog.json');
    if (!raw) return json(200, { configured: true, published: false, items: [] });
    return new Response(raw, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=30' } });
  } catch (e) {
    return clientError(e, 'Lecture de la vitrine impossible.');
  }
}

export async function POST(request) {
  if (rateLimited(request, 10)) return json(429, { error: 'Trop de publications, patiente une minute.' });
  const denied = authorizeShop(request);
  if (denied) return clientError(denied, 'Publication impossible.');
  if (rateLimited(request, 10, 60_000, 'shop-key')) return json(429, { error: 'Trop de publications, patiente une minute.' });
  if (!configured()) return json(503, { error: 'Connecte un stockage Vercel Blob au projet pour publier la vitrine (Storage → Create → Blob).', configured: false });
  try {
    const body = await readJson(request, 4_000_000);
    const headerKey = String(request.headers.get('x-mimo-key') || '').trim().toLowerCase();
    const bodyKey = clean(body.key, 100).toLowerCase();
    if (bodyKey && headerKey && bodyKey !== headerKey) {
      return json(403, { error: 'Cette clé ne correspond pas à la boutique configurée sur le serveur.' });
    }
    if (body.photo) {
      const id = clean(body.photo.id, 80);
      const data = String(body.photo.data || '');
      if (!PHOTO_ID.test(id) || !data.startsWith('data:image/jpeg;base64,')) return json(400, { error: 'Photo invalide.' });
      const bytes = Buffer.from(data.slice('data:image/jpeg;base64,'.length), 'base64');
      if (!bytes.length) return json(400, { error: 'Photo invalide.' });
      if (bytes.length > 1_500_000) return json(413, { error: 'Photo trop lourde.' });
      const decision = admitPhoto(await knownPhotoIds(), id);
      if (!decision.accepted) return json(409, { error: `La vitrine a atteint ${MAX_PHOTOS} photos. Republie le catalogue : les photos qui n'y figurent plus seront supprimées, puis réessaie.` });
      await write('photos/' + id + '.jpg', bytes, 'image/jpeg');
      await writePhotoIndex(decision.ids);
      return json(200, { ok: true, photo: id });
    }
    const shop = body.shop || {};
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 500).map((a) => ({
      id: clean(a.id, 40), ref: clean(a.ref, 20), title: clean(a.title, 120), brand: clean(a.brand, 60), category: clean(a.category, 60),
      size: clean(a.size, 30), condition: clean(a.condition, 60), color: clean(a.color, 40), description: clean(a.description, 1500),
      price: Math.max(0, Math.round(+a.price * 100) / 100 || 0),
      photos: (Array.isArray(a.photos) ? a.photos : []).slice(0, 5).map((p) => clean(p, 80)).filter((p) => PHOTO_ID.test(p)),
    })).filter((a) => a.id && a.title);
    const catalog = {
      published: true, configured: true, updatedAt: new Date().toISOString(),
      shop: { name: clean(shop.name, 60), city: clean(shop.city, 60), tagline: clean(shop.tagline, 160), whatsapp: clean(shop.whatsapp, 20).replace(/[^\d+]/g, ''), email: clean(shop.email, 120), handover: !!shop.handover, shipping: !!shop.shipping },
      items,
    };
    await write('catalog.json', JSON.stringify(catalog), 'application/json');
    // L'ancien owner.json (premier appel gagnant) n'est plus une preuve de propriété.
    try { await del(ROOT + 'owner.json'); } catch { /* absent, ou déjà retiré */ }
    const keep = [];
    for (const item of items) for (const id of item.photos) if (!keep.includes(id)) keep.push(id);
    try { await removeOrphans(keep); } catch (e) { console.error('nettoyage des photos', e); }
    return json(200, { ok: true, count: items.length, updatedAt: catalog.updatedAt });
  } catch (e) {
    return clientError(e, 'Publication impossible.');
  }
}
