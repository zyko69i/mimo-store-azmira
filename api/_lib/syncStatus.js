// Boîte aux lettres des statuts de mise en ligne : Bordy y dépose, l'app récupère puis confirme
// (POST /api/bordy/status/ack) et l'entrée est effacée. Rien n'y reste une fois lu par l'appareil.
import { put, get, blobConfigured } from './blob.js';

const ROOT = 'mimo-sync/';
const FILE = 'status.json';
const ACCESS = 'private';
const PLATFORMS = ['vinted', 'leboncoin', 'ebay', 'facebook'];
const STATUSES = ['online', 'offline', 'pending', 'error'];
const RECEPTION = '_reception';

const configured = () => blobConfigured();

let cache = { at: 0, store: null };
let memory = null;
let writeQueue = Promise.resolve();

/** Stockage en mémoire, uniquement pour les tests (aucun appel réseau). */
export function useMemoryStore() {
  memory = emptyStore();
  cache = { at: Date.now(), store: memory };
}

const emptyStore = () => ({ items: {} });

export function isMarketplace(id) {
  return PLATFORMS.includes(String(id || ''));
}

export function isStatus(s) {
  return STATUSES.includes(String(s || ''));
}

/** Accusé de réception de la fiche (pas un statut de plateforme). */
export function isReceptionStatus(s) {
  const v = String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return v === 'recu' || v === 'received';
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
  if (memory) return memory;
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
  if (memory) { memory = store; cache = { at: Date.now(), store }; return; }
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
    if (!s || (!isStatus(s.status) && !Number.isFinite(s.views) && !Number.isFinite(s.likes))) continue;
    out[p] = {
      status: s.status,
      url: s.url || '',
      message: s.message || '',
      updatedAt: s.updatedAt || '',
      ...(Number.isFinite(s.views) ? { views: s.views } : {}),
      ...(Number.isFinite(s.likes) ? { likes: s.likes } : {}),
    };
  }
  return out;
}

export async function getAllStatuses() {
  const store = await readStore();
  const items = {};
  const acks = {};
  for (const [id, row] of Object.entries(store.items || {})) {
    items[id] = publicItem(row);
    const ack = row?.[RECEPTION];
    if (ack?.status === 'recu' && ack.updatedAt) acks[id] = { status: 'recu', updatedAt: ack.updatedAt };
  }
  return { items, acks };
}

export async function setReception(id) {
  return locked(async () => {
    const store = await readStore();
    if (!store.items[id]) store.items[id] = {};
    const row = { status: 'recu', updatedAt: new Date().toISOString() };
    store.items[id][RECEPTION] = row;
    await writeStore(store);
    return row;
  });
}

export async function setPlatformStatus(id, platform, patch) {
  return locked(async () => {
    const store = await readStore();
    if (!store.items[id]) store.items[id] = {};
    const prev = store.items[id][platform] || {};
    const next = {
      status: patch.status || prev.status || '',
      url: patch.url !== undefined ? patch.url : (patch.status === 'offline' ? '' : (prev.url || '')),
      message: patch.message !== undefined ? patch.message : (prev.message || ''),
      updatedAt: new Date().toISOString(),
      ...(Number.isFinite(patch.views) ? { views: patch.views } : Number.isFinite(prev.views) ? { views: prev.views } : {}),
      ...(Number.isFinite(patch.likes) ? { likes: patch.likes } : Number.isFinite(prev.likes) ? { likes: prev.likes } : {}),
    };
    store.items[id][platform] = next;
    await writeStore(store);
    return publicItem(store.items[id]);
  });
}

export async function ackStatuses(entries) {
  return locked(async () => {
    const store = await readStore();
    let removed = 0;
    for (const { id, platform, updatedAt, reception } of entries) {
      const row = store.items[id];
      if (!row) continue;
      const key = reception ? RECEPTION : platform;
      if (!key || !row[key] || row[key].updatedAt !== updatedAt) continue;
      delete row[key]; removed++;
      if (!Object.keys(row).length) delete store.items[id];
    }
    if (removed) await writeStore(store);
    return removed;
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
