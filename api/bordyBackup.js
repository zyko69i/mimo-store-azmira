// Sauvegarde automatique des données de l'appareil vers Google Drive, via Bordy.
// Le serveur ne fait que transiter : l'app (admin) dépose l'export complet (données + photos)
// en morceaux, Bordy le télécharge avec son jeton puis le supprime. Rien n'est gardé plus de 48 h.
//  POST   /api/bordy/backup/part     (session admin) : un morceau (octets bruts, ≤ 4 Mo) ?id=…&n=…
//  POST   /api/bordy/backup/commit   (session admin) : { id, parts, bytes, sha256, items, sales, photos, exportedAt }
//  GET    /api/bordy/backup/state    (session admin) : sauvegardes en attente + dernière récupération par Bordy
//  GET    /api/bordy/backup          (Bearer)        : liste des sauvegardes en attente
//  GET    /api/bordy/backup/download (Bearer)        : ?id=… → le fichier JSON complet
//  DELETE /api/bordy/backup          (Bearer)        : ?id=… → effacée du serveur (après envoi sur Drive)
import { createHash, timingSafeEqual } from 'node:crypto';
import { put, get, del, list } from './_lib/blob.js';
import { blobConfigured } from './_lib/blob.js';
import { json, readJson, clean, rateLimited } from './_lib/http.js';
import { locked } from './_lib/importInbox.js';

const ACCESS = 'private';
const MANIFEST = 'mimo-sync/backups.json';
const PREFIX = 'mimo-backup/';
const TTL_MS = 48 * 60 * 60 * 1000;
const PART_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_PART = 4_200_000;
const MAX_PARTS = 40;
const ID_RE = /^[a-z0-9-]{8,60}$/;

const configured = () => blobConfigured();
const unavailable = () => json(503, { error: 'Stockage indisponible (Vercel Blob).' });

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
const partName = (id, n) => `${PREFIX}${id}/${String(n).padStart(3, '0')}.part`;

let cache = null;
async function readManifest() {
  if (cache && Date.now() - cache.at < 2000) return cache.data;
  let data = { backups: {}, lastPickup: null };
  try {
    const r = await get(MANIFEST, { access: ACCESS, useCache: false });
    if (r && r.statusCode === 200) {
      const parsed = JSON.parse((await new Response(r.stream).text()) || '{}');
      data = { backups: parsed.backups && typeof parsed.backups === 'object' ? parsed.backups : {}, lastPickup: parsed.lastPickup || null };
    }
  } catch { /* manifeste absent */ }
  cache = { at: Date.now(), data };
  return data;
}
async function writeManifest(data) {
  await put(MANIFEST, JSON.stringify(data), { access: ACCESS, addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 0 });
  cache = { at: Date.now(), data };
}
async function deleteBackupBlobs(id) {
  try {
    const page = await list({ prefix: `${PREFIX}${id}/`, limit: 1000 });
    const urls = page.blobs.map((b) => b.url);
    if (urls.length) await del(urls);
  } catch (e) { console.warn('[backup] suppression impossible:', e?.message || e); }
}

// Ménage : sauvegardes non récupérées après 48 h, morceaux orphelins après 6 h.
let lastCleanup = 0;
async function cleanup(force = false) {
  if (!configured() || (!force && Date.now() - lastCleanup < 30 * 60 * 1000)) return;
  lastCleanup = Date.now();
  try {
    const keep = new Set();
    await locked(async () => {
      const m = await readManifest();
      let changed = false;
      for (const [id, b] of Object.entries(m.backups)) {
        if (!(Date.parse(b.committedAt || '') > Date.now() - TTL_MS)) { await deleteBackupBlobs(id); delete m.backups[id]; changed = true; }
        else keep.add(id);
      }
      if (changed) await writeManifest(m);
    });
    let cursor;
    do {
      const page = await list({ prefix: PREFIX, cursor, limit: 1000 });
      const old = page.blobs.filter((b) => {
        const id = b.pathname.slice(PREFIX.length).split('/')[0];
        const age = Date.now() - new Date(b.uploadedAt).getTime();
        return keep.has(id) ? age > TTL_MS : age > PART_TTL_MS;
      }).map((b) => b.url);
      if (old.length) await del(old);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  } catch (e) { console.warn('[backup] nettoyage impossible:', e?.message || e); }
}

const publicInfo = (id, b) => ({ id, exportedAt: b.exportedAt, committedAt: b.committedAt, bytes: b.bytes, parts: b.parts, sha256: b.sha256, items: b.items, sales: b.sales, photos: b.photos, fileName: b.fileName });

// ---------- App (admin) ----------
export async function POST_PART(request) {
  if (!configured()) return unavailable();
  if (rateLimited(request, 120)) return json(429, { error: 'Trop d’envois, patiente une minute.' });
  try {
    const url = new URL(request.url);
    const id = String(url.searchParams.get('id') || '');
    const n = Number(url.searchParams.get('n'));
    if (!ID_RE.test(id) || !Number.isInteger(n) || n < 0 || n >= MAX_PARTS) return json(400, { error: 'Morceau invalide.' });
    const buf = Buffer.from(await request.arrayBuffer());
    if (!buf.length) return json(400, { error: 'Morceau vide.' });
    if (buf.length > MAX_PART) return json(413, { error: 'Morceau trop gros (4 Mo max).' });
    await put(partName(id, n), buf, { access: ACCESS, addRandomSuffix: false, allowOverwrite: true, contentType: 'application/octet-stream' });
    return json(200, { ok: true, id, n, bytes: buf.length });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Envoi du morceau impossible.' });
  }
}

export async function POST_COMMIT(request) {
  if (!configured()) return unavailable();
  try {
    const b = await readJson(request, 20_000);
    const id = String(b.id || '');
    const parts = Number(b.parts);
    const bytes = Number(b.bytes);
    if (!ID_RE.test(id) || !Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS || !(bytes > 0)) return json(400, { error: 'Sauvegarde invalide.' });
    const page = await list({ prefix: `${PREFIX}${id}/`, limit: 1000 });
    const found = new Map(page.blobs.map((x) => [x.pathname, x.size]));
    let total = 0;
    for (let n = 0; n < parts; n++) {
      const size = found.get(partName(id, n));
      if (size == null) return json(409, { error: `Morceau ${n + 1}/${parts} manquant.` });
      total += size;
    }
    if (total !== bytes) return json(409, { error: `Taille incohérente (${total} ≠ ${bytes}).` });
    const now = new Date().toISOString();
    const exportedAt = clean(b.exportedAt, 40) || now;
    const entry = {
      exportedAt, committedAt: now, parts, bytes,
      sha256: /^[a-f0-9]{64}$/.test(String(b.sha256 || '')) ? b.sha256 : '',
      items: +b.items || 0, sales: +b.sales || 0, photos: +b.photos || 0,
      fileName: `mimo-sauvegarde-${exportedAt.slice(0, 19).replace(/[:T]/g, '-')}.json`,
    };
    const superseded = await locked(async () => {
      const m = await readManifest();
      const older = Object.keys(m.backups).filter((k) => k !== id);
      for (const k of older) delete m.backups[k];
      m.backups[id] = entry;
      await writeManifest(m);
      return older;
    });
    // Seule la sauvegarde la plus récente (complète) attend Bordy : les précédentes sont effacées.
    for (const k of superseded) await deleteBackupBlobs(k);
    console.log(`[backup] sauvegarde ${id} déposée (${bytes} octets, ${parts} morceau(x))`);
    void cleanup();
    return json(200, { ok: true, id, ...entry });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Validation de la sauvegarde impossible.' });
  }
}

export async function GET_STATE() {
  if (!configured()) return unavailable();
  try {
    const m = await readManifest();
    return json(200, { pending: Object.entries(m.backups).map(([id, b]) => publicInfo(id, b)), lastPickup: m.lastPickup });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'État indisponible.' });
  }
}

// ---------- Bordy (jeton Bearer) ----------
export async function GET_LIST(request) {
  if (!bearerOk(request)) return json(401, { error: 'Jeton invalide.' });
  if (!configured()) return unavailable();
  try {
    await cleanup();
    const m = await readManifest();
    return json(200, { backups: Object.entries(m.backups).map(([id, b]) => publicInfo(id, b)), lastPickup: m.lastPickup });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Liste indisponible.' });
  }
}

export async function GET_DOWNLOAD(request) {
  if (!bearerOk(request)) return json(401, { error: 'Jeton invalide.' });
  if (!configured()) return unavailable();
  try {
    const id = String(new URL(request.url).searchParams.get('id') || '');
    const m = await readManifest();
    const b = m.backups[id];
    if (!ID_RE.test(id) || !b) return json(404, { error: 'Sauvegarde introuvable.' });
    const chunks = [];
    for (let n = 0; n < b.parts; n++) {
      const r = await get(partName(id, n), { access: ACCESS, useCache: false });
      if (!r || r.statusCode !== 200) return json(410, { error: `Morceau ${n + 1} introuvable.` });
      chunks.push(Buffer.from(await new Response(r.stream).arrayBuffer()));
    }
    const body = Buffer.concat(chunks);
    return new Response(body, { headers: {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${b.fileName}"`, 'X-Backup-Sha256': b.sha256 || '',
    } });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Téléchargement impossible.' });
  }
}

export async function DELETE_BACKUP(request) {
  if (!bearerOk(request)) return json(401, { error: 'Jeton invalide.' });
  if (!configured()) return unavailable();
  try {
    const url = new URL(request.url);
    const id = String(url.searchParams.get('id') || '');
    if (!ID_RE.test(id)) return json(400, { error: 'id requis.' });
    const drive = clean(url.searchParams.get('drive'), 300);
    const out = await locked(async () => {
      const m = await readManifest();
      const b = m.backups[id];
      if (b) {
        delete m.backups[id];
        // drive=… : Bordy indique que le fichier est bien sur Google Drive (affiché dans l'app).
        if (drive) m.lastPickup = { id, exportedAt: b.exportedAt, at: new Date().toISOString(), items: b.items, photos: b.photos, fileName: b.fileName, drive: /^https:\/\//.test(drive) ? drive : '' };
        await writeManifest(m);
      }
      return { removed: !!b };
    });
    await deleteBackupBlobs(id);
    return json(200, { ok: true, id, ...out });
  } catch (e) {
    return json(e.status || 500, { error: e.message || 'Suppression impossible.' });
  }
}
