// Sauvegarde automatique : l'export complet (données + photos) part vers Google Drive via Bordy.
// Au plus une fois par jour s'il y a eu des changements, ou plus tôt après un gros changement
// (≥ 5 fiches modifiées, min. 1 h d'écart). Le serveur ne garde le fichier que le temps que
// Bordy le récupère (48 h max), puis l'efface.
import { useSyncExternalStore } from 'react';
import { exportBackup, getState, storeReady, State } from './store';

const META_KEY = 'mimo-auto-backup-v1';
const CHUNK = 3_500_000;
const DAY = 20 * 60 * 60 * 1000;
const MIN_GAP = 60 * 60 * 1000;
const BIG_CHANGE = 5;
const RETRY_AFTER = 15 * 60 * 1000;

export type BackupMeta = {
  at?: string; id?: string; items?: number; photos?: number; bytes?: number;
  sigs?: Record<string, string>;
  lastError?: string; lastErrorAt?: string;
  drive?: { at: string; id: string; exportedAt?: string; fileName?: string } | null;
};

const listeners = new Set<() => void>();
let meta: BackupMeta = load();
function load(): BackupMeta { try { return JSON.parse(localStorage.getItem(META_KEY) || '{}') || {}; } catch { return {}; } }
function save(next: BackupMeta) { meta = next; try { localStorage.setItem(META_KEY, JSON.stringify(next)); } catch { /* quota */ } listeners.forEach((l) => l()); }
export const useBackupMeta = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => meta);

function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function signatures(s: State): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['items', 'sales', 'clients', 'expenses'] as const) for (const r of s[k] as any[]) out[`${k}:${r.id}`] = hash(JSON.stringify(r));
  out['settings'] = hash(JSON.stringify(s.settings));
  return out;
}
function changedCount(a: Record<string, string> = {}, b: Record<string, string>) {
  let n = 0;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) n++;
  return n;
}

async function sha256Hex(bytes: Uint8Array) {
  try { const d = await crypto.subtle.digest('SHA-256', bytes as any); return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join(''); } catch { return ''; }
}

async function post(path: string, body: BodyInit, type: string) {
  const r = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'Content-Type': type }, body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Erreur ' + r.status);
  return data;
}

let running = false;
/** Lance la sauvegarde si elle est due (ou tout de suite si force). Renvoie true si une sauvegarde est partie. */
export async function maybeAutoBackup(force = false): Promise<boolean> {
  if (running || !navigator.onLine) return false;
  await storeReady;
  const s = getState();
  if (!s.items.length && !s.sales.length) return false;
  const sigs = signatures(s);
  const last = Date.parse(meta.at || '') || 0;
  const since = Date.now() - last;
  const changes = changedCount(meta.sigs, sigs);
  if (!force) {
    if (meta.lastErrorAt && Date.now() - Date.parse(meta.lastErrorAt) < RETRY_AFTER) return false;
    if (!changes) return false;
    if (!(since >= DAY || (changes >= BIG_CHANGE && since >= MIN_GAP))) return false;
  }
  running = true;
  try {
    const b = await exportBackup();
    const bytes = new TextEncoder().encode(JSON.stringify(b));
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const parts = Math.max(1, Math.ceil(bytes.length / CHUNK));
    for (let n = 0; n < parts; n++) {
      const slice = bytes.subarray(n * CHUNK, Math.min(bytes.length, (n + 1) * CHUNK));
      await post(`/api/bordy/backup/part?id=${id}&n=${n}`, new Blob([slice as any]), 'application/octet-stream');
    }
    await post('/api/bordy/backup/commit', JSON.stringify({
      id, parts, bytes: bytes.length, sha256: await sha256Hex(bytes), exportedAt: b.exportedAt,
      items: b.data.items.length, sales: b.data.sales.length, photos: Object.keys(b.photos).length,
    }), 'application/json');
    save({ ...meta, at: b.exportedAt, id, items: b.data.items.length, photos: Object.keys(b.photos).length, bytes: bytes.length, sigs, lastError: '', lastErrorAt: '' });
    return true;
  } catch (e: any) {
    save({ ...meta, lastError: e?.message || 'Sauvegarde impossible', lastErrorAt: new Date().toISOString() });
    if (force) throw e;
    return false;
  } finally { running = false; }
}

/** Relit sur le serveur la dernière sauvegarde récupérée par Bordy (copiée sur Google Drive). */
export async function refreshDriveState() {
  try {
    const r = await fetch('/api/bordy/backup/state', { credentials: 'include' });
    if (!r.ok) return;
    const d = await r.json();
    const lp = d?.lastPickup;
    if (lp?.at && lp.at !== meta.drive?.at) save({ ...meta, drive: { at: lp.at, id: lp.id, exportedAt: lp.exportedAt, fileName: lp.fileName } });
  } catch { /* hors-ligne */ }
}

export const fmtBackupDate = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(+d) ? '' : d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
