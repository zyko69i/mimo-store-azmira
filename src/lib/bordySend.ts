// Envoi d'une fiche à AZMIRI (bouton « Envoyer à AZMIRI »). Photos une par une,
// 3 essais immédiats, puis reprise en arrière-plan seulement si l'échec peut encore aboutir.
// « Message envoyé » = le webhook a répondu 2xx. « AZMIRI a bien reçu » = accusé séparé.
import { getState, upsert, loadPhoto, fileToJpeg, mergeLive } from './store';
import { Item, LiveRow, MARKETPLACE_IDS, selectedMarketplaces } from './domain';

type BordyEvent = 'fiche.created' | 'fiche.updated';
const inflight = new Set<string>();
const again = new Map<string, { event: BordyEvent; explicit?: boolean }>();
type SendKind = 'sending' | 'sent' | 'received' | 'error';
const listeners = new Set<(msg: { id: string; kind: SendKind; text: string }) => void>();
export const onBordyEvent = (fn: (msg: { id: string; kind: SendKind; text: string }) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const notify = (id: string, kind: SendKind, text: string) => listeners.forEach((l) => l({ id, kind, text }));

const MAX_BACKGROUND_ATTEMPTS = 12;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post<T = any>(path: string, body: any, timeoutMs = 90_000): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 401 && typeof location !== 'undefined' && !location.hash.startsWith('#/login')) location.hash = '/login';
      const msg = r.status === 401 ? 'Session expirée, reconnecte-toi.' : (data.error || `Le serveur a répondu ${r.status}.`);
      throw Object.assign(new Error(msg), { status: r.status });
    }
    return data as T;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw Object.assign(new Error('Le serveur met trop de temps à répondre (réveil du serveur gratuit).'), { status: 0 });
    if (e instanceof TypeError) throw Object.assign(new Error('Pas de connexion internet.'), { status: 0 });
    throw e;
  } finally { clearTimeout(t); }
}

async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: any;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e: any) {
      last = e;
      // Erreurs définitives : inutile de réessayer tout de suite.
      if (e?.status === 400 || e?.status === 401 || e?.status === 403 || e?.status === 413 || e?.status === 422) break;
      if (i < tries - 1) await sleep(2000 * (i + 1) * (i + 1));
    }
  }
  throw last;
}

async function photoData(id: string) {
  const src = await loadPhoto(id);
  if (!src) return '';
  const blob = await (await fetch(src)).blob();
  let data = await fileToJpeg(blob, 1200, 0.82);
  if (data.length > 1_900_000) data = await fileToJpeg(blob, 1000, 0.72);
  return data;
}

function patchBordy(id: string, bordy: Item['bordy']) {
  const cur = getState().items.find((x) => x.id === id);
  if (cur) upsert('items', { ...cur, bordy });
}

/** Indicateurs « En attente » posés tout de suite sur l'appareil pour les plateformes cochées / décochées. */
function markPendingLocally(row: Item) {
  const selected = selectedMarketplaces(row);
  const cur = getState().live?.[row.id] || {};
  const now = new Date().toISOString();
  const next: LiveRow = {};
  for (const p of MARKETPLACE_IDS) {
    const st = cur[p];
    if (selected.includes(p)) { if (st?.status !== 'online') next[p] = { status: 'pending', url: st?.url || '', message: '', updatedAt: now }; }
    else if (st && st.status !== 'offline') next[p] = { status: 'pending', url: st.url || '', message: 'Retrait demandé', updatedAt: now };
  }
  if (Object.keys(next).length) mergeLive(row.id, next);
}

const TERMINAL = new Set([400, 403, 413, 422]);

export async function sendToBordy(id: string, event: BordyEvent, opts: { background?: boolean; explicit?: boolean } = {}) {
  if (inflight.has(id)) {
    const prev = again.get(id);
    const created = event === 'fiche.created' || prev?.event === 'fiche.created';
    again.set(id, { event: created ? 'fiche.created' : 'fiche.updated', explicit: !!(opts.explicit || prev?.explicit) });
    return;
  }
  const start = getState().items.find((x) => x.id === id);
  if (!start || !start.title.trim()) return;
  // Sans plateforme, seul le bouton « Envoyer à AZMIRI » interroge le serveur (pour un message clair, journalisé).
  if (!selectedMarketplaces(start).length && !opts.explicit) return;
  inflight.add(id);
  const attempts = (opts.background ? start.bordy?.attempts || 0 : 0) + 1;
  patchBordy(id, { status: 'sending', at: new Date().toISOString(), attempts, event });
  try {
    const row = getState().items.find((x) => x.id === id) || start;
    const platforms = selectedMarketplaces(row);
    const photos: string[] = [];
    if (platforms.length) {
      // Photos envoyées en parallèle (envoi plus court : l'iPhone qui se met en veille coupait l'envoi entre deux photos).
      const list = row.photos.slice(0, 6);
      const urls = await Promise.all(list.map(async (pid, i) => {
        const data = await photoData(pid);
        if (!data) return '';
        const out = await withRetry(() => post<{ url: string }>('/api/bordy/photo', { id: row.id, index: i, data }, 60_000));
        return out?.url || '';
      }));
      photos.push(...urls.filter(Boolean));
    }
    const payload = {
      event, id: row.id, title: row.title, description: row.description || row.details,
      price: row.price, floorPrice: row.floorPrice, brand: row.brand, category: row.category, size: row.size,
      color: row.color, material: row.material, condition: row.condition, details: row.details, sku: row.sku, ref: row.ref,
      weight: row.weight, location: row.location, status: row.status,
      photos, createdAt: row.createdAt, updatedAt: row.updatedAt, platforms,
      externalKey: row.externalKey || '', source: row.source || '',
    };
    const data = await withRetry(() => post<{ ok?: boolean; forwarded?: boolean; received?: boolean; skipped?: string; runId?: string; webhookStatus?: number }>('/api/bordy', payload));
    const forwarded = data?.forwarded === true && (data.webhookStatus == null || (data.webhookStatus >= 200 && data.webhookStatus < 300));
    if (!forwarded) {
      throw Object.assign(new Error(data?.skipped ? 'Coche au moins une plateforme (Vinted, Leboncoin ou eBay).' : 'Le message n’a pas été transmis à AZMIRI. Réessaie dans un moment.'), { status: data?.skipped ? 422 : 502 });
    }
    markPendingLocally(row);
    patchBordy(id, { status: 'sent', at: new Date().toISOString(), attempts, event, runId: data?.runId || '' });
    notify(id, 'sent', 'Message envoyé à AZMIRI');
  } catch (e: any) {
    const msg = e?.status === 401 ? 'Session expirée, reconnecte-toi.' : (e?.message || 'Envoi à AZMIRI impossible. Réessaie dans un moment.');
    const terminal = TERMINAL.has(e?.status);
    const wait = Math.min(30, 2 ** Math.min(attempts, 5)) * 60_000 / 4; // 30 s, 1 min, 2 min… plafonné
    patchBordy(id, {
      status: 'error', at: new Date().toISOString(), attempts, event, error: msg,
      nextRetryAt: !terminal && attempts < MAX_BACKGROUND_ATTEMPTS ? new Date(Date.now() + wait).toISOString() : undefined,
    });
    notify(id, 'error', msg);
  } finally {
    inflight.delete(id);
    const next = again.get(id);
    if (next) { again.delete(id); void sendToBordy(id, next.event, { explicit: next.explicit }); }
  }
}

/** AZMIRI a accusé réception : pastille locale, sans réécrire le reste de la fiche. */
export function markAzmiriReceived(id: string): 'applied' | 'wait' | 'missing' {
  if (inflight.has(id)) return 'wait';
  const cur = getState().items.find((x) => x.id === id);
  if (!cur) return 'missing';
  if (cur.bordy?.status !== 'received') {
    patchBordy(id, { ...(cur.bordy || { status: 'received' }), status: 'received', at: new Date().toISOString(), error: undefined, nextRetryAt: undefined });
    notify(id, 'received', 'AZMIRI a bien reçu');
  }
  return 'applied';
}

/** Reprise automatique : fiches en erreur ou restées « en cours » (app fermée pendant l'envoi). */
export function retryPendingBordy() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const now = Date.now();
  for (const it of getState().items) {
    const b = it.bordy;
    if (!b || inflight.has(it.id)) continue;
    const stuck = b.status === 'sending' && (!b.at || now - Date.parse(b.at) > 3 * 60_000);
    const due = b.status === 'error' && !!b.nextRetryAt && Date.parse(b.nextRetryAt) <= now && (b.attempts || 0) < MAX_BACKGROUND_ATTEMPTS;
    if (stuck || due) void sendToBordy(it.id, b.event || 'fiche.updated', { background: true });
  }
}

let started = false;
export function startBordyOutbox() {
  if (started) return; started = true;
  setTimeout(retryPendingBordy, 4000);
  setInterval(retryPendingBordy, 60_000);
  window.addEventListener('online', () => setTimeout(retryPendingBordy, 1500));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(retryPendingBordy, 1500); });
}
