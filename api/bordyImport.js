// Import d'articles par Bordy → appareil de l'admin (boîte aux lettres transitoire).
//  POST   /api/bordy/items       (Bearer BORDY_CALLBACK_TOKEN) : dépôt d'articles
//  DELETE /api/bordy/items       (Bearer)                       : annule un dépôt en attente
//  GET    /api/bordy/items/map   (Bearer)                       : correspondance externalKey → id MiMo
//  GET    /api/bordy/items       (session admin)                : l'app récupère les articles en attente
//  GET    /api/bordy/items/photo (session admin)                : photo d'un article en attente
//  POST   /api/bordy/items/ack   (session admin)                : l'app confirme → fiche + photos effacées
import { createHash, timingSafeEqual } from 'node:crypto';
import { json, readJson, clean, rateLimited } from './_lib/http.js';
import { normalizePlatforms, isMarketplace, isStatus } from './_lib/syncStatus.js';
import { locked, readInbox, writeInbox, readMap, writeMap, storePhoto, readPhoto, deletePhotos, isImportPhoto, pruneMap, cleanupImports, RETENTION_MS } from './_lib/importInbox.js';

const MAX_ITEMS = 20;
const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 6_000_000;
const KEY_RE = /^[a-z0-9_-]{1,30}:[A-Za-z0-9_.\-/]{1,120}$/;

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

export function normalizeKey(raw) {
  const s = String(raw ?? '').trim();
  const i = s.indexOf(':');
  if (i < 1) return '';
  const k = s.slice(0, i).toLowerCase() + ':' + s.slice(i + 1);
  return KEY_RE.test(k) ? k : '';
}

function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return '';
}

function blockedHost(host) {
  const h = String(host || '').toLowerCase();
  return !h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^[\d.]+$/.test(h) || h.includes(':');
}

async function photoBytes(raw) {
  const s = typeof raw === 'string' ? raw.trim() : String(raw?.url || raw?.data || '').trim();
  if (!s) return null;
  if (/^https:\/\//i.test(s)) {
    let u;
    try { u = new URL(s); } catch { throw new Error('URL de photo invalide.'); }
    if (blockedHost(u.hostname)) throw new Error('Hôte de photo refusé.');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 20_000);
    try {
      const r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'MiMoStore-Import/1.0', Accept: 'image/*' } });
      if (!r.ok) throw new Error(`Photo injoignable (${r.status}).`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_PHOTO_BYTES) throw new Error('Photo trop lourde (6 Mo max).');
      const type = sniff(buf);
      if (!type) throw new Error('Le lien ne renvoie pas une image JPEG/PNG/WebP.');
      return { buf, type };
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error('Photo : délai dépassé.');
      throw e;
    } finally { clearTimeout(t); }
  }
  const m = s.match(/^data:image\/[a-z+]+;base64,(.+)$/i);
  const b64 = (m ? m[1] : s).replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=_-]+$/.test(b64)) throw new Error('Photo : ni URL https, ni base64.');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > MAX_PHOTO_BYTES) throw new Error('Photo trop lourde (6 Mo max).');
  const type = sniff(buf);
  if (!type) throw new Error('Photo base64 illisible (JPEG/PNG/WebP attendu).');
  return { buf, type };
}

function cleanStatuses(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [p, v] of Object.entries(raw)) {
    const id = String(p).toLowerCase();
    if (!isMarketplace(id) || !v) continue;
    const status = clean(typeof v === 'string' ? v : v.status, 20).toLowerCase() || 'online';
    if (!isStatus(status)) continue;
    let url = clean(v?.url, 500);
    if (url && !/^https:\/\//i.test(url)) url = '';
    out[id] = { status, url, message: clean(v?.message, 300) };
  }
  return out;
}

const num = (v) => { const n = typeof v === 'string' ? +v.replace(',', '.').replace(/[^\d.]/g, '') : +v; return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0; };

export async function POST_ITEMS(request) {
  if (!bearerOk(request)) return json(401, { error: 'Jeton invalide.' });
  if (rateLimited(request, 30)) return json(429, { error: 'Trop d’envois, patiente une minute.' });
  try {
    const body = await readJson(request, 20_000_000);
    const incoming = Array.isArray(body.items) ? body.items : (body && body.externalKey ? [body] : []);
    if (!incoming.length) return json(400, { error: 'Aucun article (champ items attendu).' });
    if (incoming.length > MAX_ITEMS) return json(400, { error: `${MAX_ITEMS} articles maximum par envoi.` });
    const received = [], errors = [];
    const map = await readMap();
    for (let n = 0; n < incoming.length; n++) {
      const it = incoming[n] || {};
      const externalKey = normalizeKey(it.externalKey);
      const title = clean(it.title, 120);
      if (!externalKey) { errors.push({ index: n, externalKey: clean(it.externalKey, 160), error: 'externalKey invalide (format plateforme:identifiant, ex. vinted:123).' }); continue; }
      if (!title) { errors.push({ index: n, externalKey, error: 'Titre requis.' }); continue; }
      const photos = [], photoErrors = [];
      const list = Array.isArray(it.photos) ? it.photos.slice(0, MAX_PHOTOS) : [];
      for (let i = 0; i < list.length; i++) {
        try {
          const ph = await photoBytes(list[i]);
          if (ph) photos.push(await storePhoto(externalKey, i, ph.buf, ph.type));
        } catch (e) { photoErrors.push({ index: i, error: e?.message || 'Photo refusée.' }); }
      }
      const statuses = cleanStatuses(it.statuses);
      const platforms = normalizePlatforms([...(Array.isArray(it.platforms) ? it.platforms : []), ...Object.keys(statuses)]);
      const now = new Date().toISOString();
      const entry = {
        externalKey, version: now, receivedAt: now,
        title, description: clean(it.description, 3000).slice(0, 3000), price: num(it.price),
        brand: clean(it.brand, 60), category: clean(it.category, 80), size: clean(it.size, 30), condition: clean(it.condition, 60),
        color: clean(it.color, 40), material: clean(it.material, 80), weight: clean(it.weight, 30),
        emplacement: clean(it.emplacement ?? it.location, 60), buyPrice: num(it.buyPrice), details: clean(it.details, 800),
        platforms, statuses, photos,
      };
      const replaced = await locked(async () => {
        const inbox = await readInbox();
        const prev = inbox.items[externalKey];
        inbox.items[externalKey] = entry;
        await writeInbox(inbox);
        if (prev) await deletePhotos(prev.photos);
        return !!prev;
      });
      received.push({ externalKey, version: entry.version, photos: photos.length, photoErrors, replaced, mimoId: map.map[externalKey]?.id || null });
    }
    console.log(`[import] reçu ${received.length} article(s), ${errors.length} refus`);
    void cleanupImports();
    return json(received.length ? 200 : 400, { ok: received.length > 0, received, errors });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Import impossible.' });
  }
}

export async function DELETE_ITEMS(request) {
  if (!bearerOk(request)) return json(401, { error: 'Jeton invalide.' });
  try {
    const url = new URL(request.url);
    const externalKey = normalizeKey(url.searchParams.get('externalKey'));
    const dropMap = url.searchParams.get('map') === '1';
    if (!externalKey) return json(400, { error: 'externalKey requis.' });
    const out = await locked(async () => {
      const inbox = await readInbox();
      const prev = inbox.items[externalKey];
      if (prev) { delete inbox.items[externalKey]; await writeInbox(inbox); await deletePhotos(prev.photos); }
      let unmapped = false;
      if (dropMap) {
        const map = await readMap();
        if (map.map[externalKey]) { delete map.map[externalKey]; await writeMap(map); unmapped = true; }
      }
      return { removed: !!prev, unmapped };
    });
    return json(200, { ok: true, externalKey, ...out });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Suppression impossible.' });
  }
}

export async function GET_MAP(request) {
  if (!bearerOk(request)) return json(401, { error: 'Jeton invalide.' });
  try {
    const url = new URL(request.url);
    const one = normalizeKey(url.searchParams.get('externalKey'));
    const data = await locked(async () => {
      const map = await readMap();
      if (pruneMap(map)) await writeMap(map);
      return map;
    });
    const inbox = await readInbox();
    const all = data.map;
    const pick = one ? (all[one] ? { [one]: all[one] } : {}) : all;
    const pending = Object.keys(inbox.items).filter((k) => !one || k === one);
    return json(200, { map: pick, pending });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Correspondances indisponibles.' });
  }
}

export async function GET_ITEMS() {
  try {
    const inbox = await readInbox();
    const items = Object.values(inbox.items).map((v) => ({
      ...v,
      photos: (v.photos || []).map((p) => '/api/bordy/items/photo?p=' + encodeURIComponent(p)),
    }));
    return json(200, { items });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Imports indisponibles.' });
  }
}

export async function GET_PHOTO(request) {
  try {
    const p = new URL(request.url).searchParams.get('p') || '';
    if (!isImportPhoto(p)) return json(400, { error: 'Photo invalide.' });
    const r = await readPhoto(p);
    if (!r) return json(404, { error: 'Photo introuvable.' });
    return new Response(r.stream, { headers: { 'Content-Type': r.contentType, 'Cache-Control': 'private, no-store' } });
  } catch {
    return json(500, { error: 'Lecture de la photo impossible.' });
  }
}

export async function POST_ACK(request) {
  try {
    const body = await readJson(request, 200_000);
    const entries = (Array.isArray(body.entries) ? body.entries : []).slice(0, 200).map((e) => ({
      externalKey: normalizeKey(e?.externalKey), version: clean(e?.version, 40), id: clean(e?.id, 40), sku: clean(e?.sku, 40), ref: clean(e?.ref, 20),
    })).filter((e) => e.externalKey && e.version && e.id);
    if (!entries.length) return json(200, { ok: true, removed: 0, mapped: 0 });
    const out = await locked(async () => {
      const inbox = await readInbox();
      const map = await readMap();
      let removed = 0, mapped = 0;
      const photos = [];
      const now = new Date().toISOString();
      for (const e of entries) {
        map.map[e.externalKey] = { id: e.id, sku: e.sku, ref: e.ref, importedAt: now };
        mapped++;
        const cur = inbox.items[e.externalKey];
        if (cur && cur.version === e.version) { photos.push(...(cur.photos || [])); delete inbox.items[e.externalKey]; removed++; }
      }
      pruneMap(map);
      await writeMap(map);
      if (removed) await writeInbox(inbox);
      await deletePhotos(photos);
      return { removed, mapped };
    });
    return json(200, { ok: true, ...out });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Confirmation impossible.' });
  }
}

export { RETENTION_MS };
