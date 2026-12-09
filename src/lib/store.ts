// État global persistant (IndexedDB) + photos.
import { useSyncExternalStore } from 'react';
import { get as idbGet, set as idbSet, del as idbDel, createStore } from 'idb-keyval';
import { Item, Sale, Client, Expense, Settings, DEFAULT_SETTINGS, withSku, LiveRow } from './domain';
import { applyLiveToItem, reconcileLive } from './liveSync';

export interface State { items: Item[]; sales: Sale[]; clients: Client[]; expenses: Expense[]; settings: Settings; seeded?: boolean; blankStart?: boolean;
  /** Statuts de mise en ligne par fiche, gardés sur l'appareil (le serveur ne sert que de boîte aux lettres). */
  live?: Record<string, LiveRow>;
  /** Migration unique des données serveur vers l'appareil. */
  migratedLocalV1?: string;
  /** Dernier import d'articles par Bordy (pour l'avis « X articles importés par Bordy »). */
  bordyImport?: { count: number; at: string; total?: number } }
const dataStore = createStore('mimo-store-azmira', 'data');
const photoStore = createStore('mimo-store-azmira-photos', 'photos');
const KEY = 'state-v1';

let state: State = { items: [], sales: [], clients: [], expenses: [], settings: DEFAULT_SETTINGS };
let ready = false;
let resolveReady: () => void = () => undefined;
/** Se résout quand la sauvegarde de l'appareil est chargée (à attendre avant toute écriture en tâche de fond). */
export const storeReady: Promise<void> = new Promise((r) => { resolveReady = r; });
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let saveTimer: any;

function emptyState(shopKey = ''): State {
  return {
    items: [], sales: [], clients: [], expenses: [],
    settings: { ...DEFAULT_SETTINGS, shopKey },
    seeded: false,
    blankStart: true,
  };
}

/** Removes only auto-seeded demo rows (stable demo ids). Real records (uid()) are kept. */
export function stripDemoRecords(s: State): State {
  return {
    ...s,
    items: s.items.filter((i) => !/^demo\d+$/.test(i.id)),
    sales: s.sales.filter((x) => !/^sale\d+$/.test(x.id)),
    clients: s.clients.filter((c) => !/^c[1-3]$/.test(c.id)),
    expenses: s.expenses.filter((e) => !/^e[1-5]$/.test(e.id)),
    seeded: false,
    blankStart: true,
  };
}

export async function initStore() {
  try {
    const saved = (await idbGet(KEY, dataStore)) as State | undefined;
    if (saved && Array.isArray(saved.items)) {
      state = { ...saved, settings: { ...DEFAULT_SETTINGS, ...saved.settings, fees: { ...DEFAULT_SETTINGS.fees, ...(saved.settings?.fees || {}) } } };
      // One-time cleanup of the previous auto-seed. An explicit "Données de démo" sets blankStart and is kept.
      if (state.seeded && !state.blankStart) {
        state = stripDemoRecords(state);
        await persist();
      }
    } else {
      state = emptyState();
      await persist();
    }
  } catch {
    state = emptyState();
  }
  if (!state.settings.shopKey) state.settings = { ...state.settings, shopKey: randomKey() };
  // Attribue un code SKU aux articles qui n'en ont pas encore.
  if (state.items.some((i) => !i.sku || !String(i.sku).trim())) {
    const items: Item[] = [];
    for (const i of state.items) items.push(withSku(i, [...state.items, ...items]));
    state = { ...state, items };
    await persist();
  }
  // Statuts de mise en ligne : rattachés à la bonne fiche et recopiés dans la fiche (pages Annonces / Stock).
  const fixed = reconcileLive(state.items, state.live);
  if (fixed) { state = { ...state, items: fixed.items, live: fixed.live }; await persist(); }
  ready = true; emit(); resolveReady();
  void requestPersistentStorage();
}
function randomKey() { const a = new Uint8Array(24); crypto.getRandomValues(a); return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join(''); }
async function persist() { try { await idbSet(KEY, state, dataStore); return true; } catch (e) { console.warn('Sauvegarde impossible', e); return false; } }
/** Relit la sauvegarde sur l'appareil pour confirmer qu'une fiche y est bien écrite. */
export async function verifySaved(ids: string[]) {
  const saved = (await idbGet(KEY, dataStore)) as State | undefined;
  const have = new Set((saved?.items || []).map((i) => i.id));
  return ids.every((id) => have.has(id));
}
export async function photoExists(id: string) { return !!(await idbGet(id, photoStore)); }

// Stockage persistant : demande au navigateur (Safari iPhone compris) de ne pas effacer les données.
export async function requestPersistentStorage(): Promise<{ persisted: boolean; usage?: number; quota?: number }> {
  try {
    const sm: any = (navigator as any).storage;
    if (!sm) return { persisted: false };
    let persisted = sm.persisted ? await sm.persisted() : false;
    if (!persisted && sm.persist) persisted = await sm.persist();
    const est = sm.estimate ? await sm.estimate() : {};
    return { persisted, usage: est.usage, quota: est.quota };
  } catch { return { persisted: false }; }
}

export function setState(fn: (s: State) => State) {
  state = fn(state); emit();
  clearTimeout(saveTimer); saveTimer = setTimeout(persist, 150);
}
export const getState = () => state;
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => sel(state));
}
export const useReady = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => ready);

// ---------- Actions ----------
export const upsert = <K extends 'items' | 'sales' | 'clients' | 'expenses'>(key: K, row: State[K][number]) =>
  setState((s) => {
    const list = s[key] as any[]; const i = list.findIndex((x) => x.id === (row as any).id);
    const next = i >= 0 ? list.map((x, j) => (j === i ? row : x)) : [row, ...list];
    return { ...s, [key]: next };
  });
export const remove = (key: 'items' | 'sales' | 'clients' | 'expenses', id: string) =>
  setState((s) => ({ ...s, [key]: (s[key] as any[]).filter((x) => x.id !== id) }));
export const updateSettings = (patch: Partial<Settings>) => setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
export const mergeLive = (id: string, row: LiveRow) =>
  setState((s) => {
    const cur = (s.live || {})[id] || {};
    const next: LiveRow = { ...cur };
    for (const [p, v] of Object.entries(row) as [keyof LiveRow, any][]) {
      if (!v) continue;
      const old = cur[p];
      if (old?.updatedAt && v.updatedAt && old.updatedAt > v.updatedAt) continue;
      // Vues / favoris : gardés si la nouvelle mise à jour n'en apporte pas.
      next[p] = { ...v, ...(!v.status && old?.status ? { status: old.status } : {}), ...(v.views === undefined && old?.views !== undefined ? { views: old.views } : {}), ...(v.likes === undefined && old?.likes !== undefined ? { likes: old.likes } : {}) };
    }
    const items = s.items.some((i) => i.id === id) ? s.items.map((i) => (i.id === id ? applyLiveToItem(i, next) : i)) : s.items;
    return { ...s, items, live: { ...(s.live || {}), [id]: next } };
  });
/** Rattache les statuts orphelins (clé vinted:123, MS-0001…) à leur fiche et met à jour les fiches. */
export const reconcileLiveNow = () => {
  const fixed = reconcileLive(state.items, state.live);
  if (fixed) setState((s) => ({ ...s, items: fixed.items, live: fixed.live }));
  return !!fixed;
};
export const flushNow = () => { clearTimeout(saveTimer); return persist(); };
export async function replaceAll(next: State) { state = next; emit(); await persist(); }
export async function resetDemo() { const { demoData } = await import('./demo'); state = { ...demoData(), seeded: true, blankStart: true, settings: { ...DEFAULT_SETTINGS, shopKey: state.settings.shopKey } }; emit(); await persist(); }
export async function clearAll() { state = emptyState(state.settings.shopKey); emit(); await persist(); }

// ---------- Photos ----------
const photoCache = new Map<string, string>();
export async function savePhoto(dataUrl: string) { const id = 'ph_' + Math.random().toString(36).slice(2, 12); await idbSet(id, dataUrl, photoStore); photoCache.set(id, dataUrl); return id; }
export async function loadPhoto(id: string) {
  if (id.startsWith('/')) return '.' + id; // photo de démonstration servie par le site
  if (/^(https?:|data:image\/|blob:)/i.test(id)) return id; // photo distante (lien signé Bordy, import) ou déjà en mémoire
  if (photoCache.has(id)) return photoCache.get(id)!;
  const v = (await idbGet(id, photoStore)) as string | undefined; if (v) photoCache.set(id, v); return v || '';
}
export async function deletePhoto(id: string) { if (id.startsWith('/') || /^(https?:|data:|blob:)/i.test(id)) return; photoCache.delete(id); await idbDel(id, photoStore); }

// Lecture d'une photo : orientation EXIF appliquée, côté long limité, JPEG.
export async function fileToJpeg(file: Blob, maxSide = 1600, quality = 0.86): Promise<string> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as any);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h);
  return c.toDataURL('image/jpeg', quality);
}
export async function rotateDataUrl(src: string, dir: 1 | -1): Promise<string> {
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const c = document.createElement('canvas'); c.width = img.height; c.height = img.width;
  const ctx = c.getContext('2d')!; ctx.translate(c.width / 2, c.height / 2); ctx.rotate((dir * Math.PI) / 2); ctx.drawImage(img, -img.width / 2, -img.height / 2);
  return c.toDataURL('image/jpeg', 0.9);
}
export async function photoForUpload(id: string, maxSide = 1200) {
  const src = await loadPhoto(id); if (!src) return '';
  const blob = await (await fetch(src)).blob();
  return fileToJpeg(blob, maxSide, 0.82);
}

// ---------- Sauvegarde complète (données + photos) ----------
export async function exportBackup() {
  const ids = new Set<string>();
  for (const i of state.items) for (const p of i.photos) if (!p.startsWith('/') && !/^(https?:|data:|blob:)/i.test(p)) ids.add(p);
  const photos: Record<string, string> = {};
  for (const id of ids) { const v = await loadPhoto(id); if (v) photos[id] = v; }
  return { app: 'mimo-store-azmira', version: 2, exportedAt: new Date().toISOString(), data: state, photos };
}
export async function importBackup(j: any) {
  const d: State = j?.data || j;
  if (!d || !Array.isArray(d.items) || !Array.isArray(d.sales)) throw new Error('Fichier de sauvegarde illisible.');
  let n = 0;
  for (const [id, v] of Object.entries((j?.photos || {}) as Record<string, string>)) {
    if (!/^ph_[a-z0-9]+$/i.test(id) || typeof v !== 'string' || !v.startsWith('data:image/')) continue;
    await idbSet(id, v, photoStore); photoCache.set(id, v); n++;
  }
  return { state: d, photos: n };
}
