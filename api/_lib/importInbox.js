// Boîte aux lettres d'import : Bordy y dépose des articles (annonces déjà en ligne sur Vinted,
// Leboncoin, Facebook…) ; l'app de l'admin les récupère, les enregistre sur l'appareil, confirme,
// puis le serveur efface fiche + photos. Seule une petite table externalKey → id MiMo est gardée
// 30 jours pour que Bordy puisse poster les statuts.
import { put, get, del, list } from '@vercel/blob';

const ROOT = 'mimo-sync/';
const INBOX = ROOT + 'imports.json';
const MAP = ROOT + 'import-map.json';
const PHOTO_PREFIX = 'mimo-import/';
const ACCESS = 'private';
export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const configured = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const unavailable = () => Object.assign(new Error('Stockage indisponible (Vercel Blob).'), { status: 503 });

const caches = new Map();
let writeQueue = Promise.resolve();

export function locked(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function readJsonBlob(name, field) {
  const c = caches.get(name);
  if (c && Date.now() - c.at < 2000) return c.data;
  if (!configured()) throw unavailable();
  let data = { [field]: {} };
  try {
    const r = await get(name, { access: ACCESS, useCache: false });
    if (r && r.statusCode === 200) {
      const raw = await new Response(r.stream).text();
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && parsed[field] && typeof parsed[field] === 'object') data = { [field]: parsed[field] };
    }
  } catch (e) { if (e.status) throw e; }
  caches.set(name, { at: Date.now(), data });
  return data;
}

async function writeJsonBlob(name, data) {
  if (!configured()) throw unavailable();
  await put(name, JSON.stringify(data), { access: ACCESS, addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 0 });
  caches.set(name, { at: Date.now(), data });
}

export const readInbox = () => readJsonBlob(INBOX, 'items');
export const writeInbox = (d) => writeJsonBlob(INBOX, d);
export const readMap = () => readJsonBlob(MAP, 'map');
export const writeMap = (d) => writeJsonBlob(MAP, d);

export function isImportPhoto(p) {
  return /^mimo-import\/[a-zA-Z0-9_\-/.]+\.jpg$/.test(String(p || '')) && !String(p).includes('..');
}

export async function storePhoto(key, index, buf, contentType = 'image/jpeg') {
  if (!configured()) throw unavailable();
  const safe = String(key || 'item').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'item';
  const rand = Math.random().toString(36).slice(2, 10);
  const name = `${PHOTO_PREFIX}${safe}/${Date.now()}-${index}-${rand}.jpg`;
  const stored = await put(name, buf, { access: ACCESS, addRandomSuffix: false, allowOverwrite: true, contentType });
  return stored?.pathname || name;
}

export async function readPhoto(pathname) {
  const r = await get(pathname, { access: ACCESS });
  if (!r || r.statusCode !== 200) return null;
  return { stream: r.stream, contentType: r.blob?.contentType || 'image/jpeg' };
}

export async function deletePhotos(pathnames) {
  const list_ = (pathnames || []).filter(isImportPhoto);
  if (!list_.length || !configured()) return;
  try { await del(list_); } catch (e) { console.warn('[import] suppression photos impossible:', e?.message || e); }
}

export function pruneMap(data) {
  const limit = Date.now() - RETENTION_MS;
  let changed = false;
  for (const [k, v] of Object.entries(data.map || {})) {
    if (!v || !(Date.parse(v.importedAt || '') >= limit)) { delete data.map[k]; changed = true; }
  }
  return changed;
}

// Ménage : fiches non récupérées depuis 30 jours et photos orphelines.
let lastCleanup = 0;
export async function cleanupImports() {
  if (!configured() || Date.now() - lastCleanup < 60 * 60 * 1000) return;
  lastCleanup = Date.now();
  try {
    const limit = Date.now() - RETENTION_MS;
    const keep = new Set();
    await locked(async () => {
      const inbox = await readInbox();
      let changed = false;
      for (const [k, v] of Object.entries(inbox.items)) {
        if (!(Date.parse(v.receivedAt || '') >= limit)) { await deletePhotos(v.photos); delete inbox.items[k]; changed = true; }
        else (v.photos || []).forEach((p) => keep.add(p));
      }
      if (changed) await writeInbox(inbox);
      const map = await readMap();
      if (pruneMap(map)) await writeMap(map);
    });
    let cursor;
    do {
      const page = await list({ prefix: PHOTO_PREFIX, cursor, limit: 1000 });
      const old = page.blobs.filter((b) => !keep.has(b.pathname) && new Date(b.uploadedAt).getTime() < Date.now() - 24 * 60 * 60 * 1000).map((b) => b.url);
      if (old.length) await del(old);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  } catch (e) { console.warn('[import] nettoyage impossible:', e?.message || e); }
}

// Ventes et corrections de stock déposées par Bordy (même mécanisme : boîte aux lettres privée).
const SALES = ROOT + 'sales.json';
export const readSalesBox = () => readJsonBlob(SALES, 'entries');
export const writeSalesBox = (d) => writeJsonBlob(SALES, d);
