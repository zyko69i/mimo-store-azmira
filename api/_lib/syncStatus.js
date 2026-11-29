// Statuts de mise en ligne par fiche et plateforme, persistés dans Vercel Blob.
import { put, get } from '@vercel/blob';

const ROOT = 'mimo-sync/';
const FILE = 'status.json';
const ACCESS = 'private';
const PLATFORMS = ['vinted', 'leboncoin', 'facebook'];
const STATUSES = ['online', 'offline', 'pending', 'error'];

const configured = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

let cache = { at: 0, store: null };
let writeQueue = Promise.resolve();

const emptyStore = () => ({ items: {} });

export function isMarketplace(id) {
  return PLATFORMS.includes(String(id || ''));
}

export function isStatus(s) {
  return STATUSES.includes(String(s || ''));
}

export function normalizePlatforms(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const id = String(raw || '').trim().toLowerCase();
    if (!isMarketplace(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

async function readStore() {
  if (cache.store && Date.now() - cache.at < 2000) return cache.store;
  if (!configured()) throw Object.assign(new Error('Stockage des statuts indisponible (Vercel Blob).'), { status: 503 });
  try {
    const r = await get(ROOT + FILE, { access: ACCESS, useCache: false });
    if (!r || r.statusCode !== 200) {
      cache = { at: Date.now(), store: emptyStore() };
      return cache.store;
    }
    const raw = await new Response(r.stream).text();
    const data = raw ? JSON.parse(raw) : emptyStore();
    cache = { at: Date.now(), store: { items: data.items && typeof data.items === 'object' ? data.items : {} } };
    return cache.store;
  } catch (e) {
    if (e.status) throw e;
    cache = { at: Date.now(), store: emptyStore() };
    return cache.store;
  }
}

async function writeStore(store) {
  if (!configured()) throw Object.assign(new Error('Stockage des statuts indisponible (Vercel Blob).'), { status: 503 });
  await put(ROOT + FILE, JSON.stringify(store), {
    access: ACCESS, addRandomSuffix: false, allowOverwrite: true,
    contentType: 'application/json', cacheControlMaxAge: 0,
  });
  cache = { at: Date.now(), store };
}

function locked(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.then(() => undefined, () => undefined);
  return run;
}

function publicItem(row) {
  const out = {};
  if (!row || typeof row !== 'object') return out;
  for (const p of PLATFORMS) {
    const s = row[p];
    if (!s || !isStatus(s.status)) continue;
    out[p] = {
      status: s.status,
      url: s.url || '',
      message: s.message || '',
      updatedAt: s.updatedAt || '',
    };
  }
  return out;
}

export async function getAllStatuses() {
  const store = await readStore();
  const items = {};
  for (const [id, row] of Object.entries(store.items || {})) items[id] = publicItem(row);
  return { items };
}

export async function setPlatformStatus(id, platform, patch) {
  return locked(async () => {
    const store = await readStore();
    if (!store.items[id]) store.items[id] = {};
    const prev = store.items[id][platform] || {};
    const next = {
      status: patch.status,
      url: patch.url !== undefined ? patch.url : (patch.status === 'offline' ? '' : (prev.url || '')),
      message: patch.message !== undefined ? patch.message : (prev.message || ''),
      updatedAt: new Date().toISOString(),
    };
    store.items[id][platform] = next;
    await writeStore(store);
    return publicItem(store.items[id]);
  });
}

export async function markSentPlatforms(id, platforms) {
  const selected = normalizePlatforms(platforms);
  return locked(async () => {
    const store = await readStore();
    if (!store.items[id]) store.items[id] = {};
    const row = store.items[id];
    const now = new Date().toISOString();
    for (const p of PLATFORMS) {
      const cur = row[p];
      const wanted = selected.includes(p);
      if (wanted) {
        if (cur?.status === 'online') continue;
        row[p] = { status: 'pending', url: cur?.url || '', message: '', updatedAt: now };
      } else if (cur && (cur.status === 'online' || cur.status === 'pending' || cur.status === 'error')) {
        row[p] = { status: 'pending', url: cur.url || '', message: cur.status === 'error' ? (cur.message || '') : '', updatedAt: now };
      }
    }
    await writeStore(store);
    return publicItem(row);
  });
}

export async function deleteStatus(id, platform) {
  return locked(async () => {
    const store = await readStore();
    if (!store.items[id]) return { items: {} };
    if (platform) {
      delete store.items[id][platform];
      if (!Object.keys(store.items[id]).length) delete store.items[id];
    } else {
      delete store.items[id];
    }
    await writeStore(store);
    return { ok: true };
  });
}
