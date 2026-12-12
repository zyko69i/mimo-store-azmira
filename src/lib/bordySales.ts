// Ventes et corrections de stock envoyées par Bordy : récupérées à l'ouverture de l'app (admin),
// appliquées sur l'appareil (IndexedDB), puis confirmées → le serveur les efface.
// Idempotent : une vente porte sa clé Bordy (bordyKey) ; la recevoir à nouveau la met à jour.
// Aucun article n'est jamais effacé.
import { storeReady, getState, setState, flushNow, verifySaved, reconcileLiveNow } from './store';
import { blankItem, withSku, Item, Sale, SaleStatus, uid, saleFees, selectedMarketplaces, todayISO, MARKETPLACE_IDS, MarketplaceId } from './domain';
import { findItemId } from './liveSync';
import { IMPORT_SOURCE } from './bordyImport';

type SaleEntry = {
  key: string; type: 'sale'; version: string; itemKey: string; altKeys?: string[]; platform: Sale['platform']; status: SaleStatus;
  price: number; shippingCost: number; fees: number; buyer: string; date: string; transactionId: string; tracking: string; note: string;
  handover: boolean; title: string; brand: string; size: string;
};
type CorrectionEntry = { key: string; type: 'correction'; version: string; sold: string[]; unsold: string[]; restoreOthers: boolean; note: string };
type Entry = SaleEntry | CorrectionEntry;

const listeners = new Set<(n: { sales: number; restored: number }) => void>();
export const onBordySales = (fn: (n: { sales: number; restored: number }) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

const findItem = (items: Item[], keys: string[]) => {
  // Les clés « vinted:123 » / « leboncoin:123 » (numéro d'annonce) passent avant la référence MS-xxxx, qui peut différer d'un fichier importé à l'autre.
  const ordered = [...keys].sort((a, b) => Number(/^(vinted|leboncoin|ebay|facebook):\d+$/i.test(b || '')) - Number(/^(vinted|leboncoin|ebay|facebook):\d+$/i.test(a || '')));
  for (const k of ordered) { const id = k && findItemId(items, k); if (id) return id; }
  return undefined;
};

/** Article remis « à vendre » : en ligne s'il est encore publié quelque part, sinon en stock. */
function availableStatus(i: Item): Item['status'] {
  const on = Object.values(i.platforms || {}).some((l) => l?.on) || selectedMarketplaces(i).length > 0;
  return on ? 'en_ligne' : 'stock';
}

function applySale(e: SaleEntry): string | undefined {
  const s = getState();
  let items = s.items;
  let itemId = findItem(items, [e.itemKey, ...(e.altKeys || [])]);
  const now = new Date().toISOString();
  if (!itemId) {
    // Article inconnu sur l'appareil : fiche minimale, pour que la vente ait son article.
    const base = blankItem(items, s.settings);
    const ext = /^[a-z0-9_-]+:/i.test(e.itemKey) ? e.itemKey.toLowerCase().replace(/^([a-z0-9_-]+):/i, (m) => m.toLowerCase()) : undefined;
    const row = withSku({ ...base, title: e.title || 'Article vendu', brand: e.brand, size: e.size, price: e.price, externalKey: ext, source: IMPORT_SOURCE, status: 'vendu', createdAt: now, updatedAt: now }, items);
    items = [row, ...items];
    itemId = row.id;
  }
  const item = items.find((i) => i.id === itemId)!;
  const date = /^\d{4}-\d{2}-\d{2}/.test(e.date) ? e.date.slice(0, 10) : todayISO();
  let clients = s.clients;
  let clientId = '';
  if (e.buyer) {
    const found = clients.find((c) => c.name.trim().toLowerCase() === e.buyer.trim().toLowerCase());
    if (found) clientId = found.id;
    else { clientId = uid(); clients = [{ id: clientId, name: e.buyer, contact: '', city: '', platform: e.platform === 'leboncoin' ? 'Leboncoin' : e.platform === 'vinted' ? 'Vinted' : e.platform === 'ebay' ? 'eBay' : e.platform === 'facebook' ? 'Facebook Marketplace' : 'Autre', notes: 'Ajouté par AZMIRI', createdAt: now }, ...clients]; }
  }
  const existing = s.sales.find((x) => x.bordyKey === e.key);
  const fees = e.fees || (e.platform === 'main_propre' ? 0 : saleFees(s.settings, e.platform, e.price));
  const note = [e.transactionId && `Transaction ${e.transactionId}`, e.note].filter(Boolean).join(' · ');
  const sale: Sale = {
    ...(existing || {}),
    id: existing?.id || uid(), itemId: item.id, itemTitle: `${item.title}${item.brand ? ' ' + item.brand : ''}`, itemRef: item.ref, date, platform: e.platform,
    price: e.price || existing?.price || item.price, buyPrice: item.buyPrice, shippingCost: e.shippingCost || existing?.shippingCost || 0, fees,
    clientId: clientId || existing?.clientId || '', status: e.status, handover: e.handover || e.platform === 'main_propre',
    tracking: e.tracking || existing?.tracking || '', note: note || existing?.note || '', bordyKey: e.key,
  };
  // Un article vendu n'est plus publié nulle part (Bordy retire les annonces).
  const platforms = { ...item.platforms };
  for (const p of Object.keys(platforms) as (keyof Item['platforms'])[]) if (platforms[p]?.on) platforms[p] = { ...platforms[p]!, on: false };
  const sold: Item = { ...item, status: 'vendu', platforms, marketplaces: [] };
  setState((st) => ({
    ...st, clients,
    items: items.map((i) => (i.id === sold.id ? sold : i)),
    sales: existing ? st.sales.map((x) => (x.id === existing.id ? sale : x)) : [sale, ...st.sales],
  }));
  return item.id;
}

function applyCorrection(e: CorrectionEntry): { ids: string[]; restored: number } {
  const s = getState();
  const soldIds = new Set(e.sold.map((k) => findItemId(s.items, k)).filter(Boolean) as string[]);
  const restoreIds = new Set(e.unsold.map((k) => findItemId(s.items, k)).filter(Boolean) as string[]);
  if (e.restoreOthers) for (const i of s.items) if (i.status === 'vendu' && !soldIds.has(i.id)) restoreIds.add(i.id);
  for (const id of soldIds) restoreIds.delete(id);
  let restored = 0;
  const items = s.items.map((i) => {
    if (soldIds.has(i.id) && i.status !== 'vendu') return { ...i, status: 'vendu' as const };
    if (restoreIds.has(i.id) && i.status === 'vendu') { restored++; return { ...i, status: availableStatus(i) }; }
    return i;
  });
  // Ventes fantômes des articles remis à vendre : supprimées (l'article, lui, est gardé).
  const sales = s.sales.filter((x) => !restoreIds.has(x.itemId));
  setState((st) => ({ ...st, items, sales }));
  return { ids: [...soldIds, ...restoreIds], restored };
}

let running = false;
export async function pullBordySales(): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    await storeReady;
    const r = await fetch('/api/bordy/sales', { credentials: 'include' });
    if (!r.ok) return 0;
    const data = await r.json().catch(() => ({}));
    const list: Entry[] = Array.isArray(data.entries) ? data.entries : [];
    if (!list.length) return 0;
    const acks: { key: string; version: string }[] = [];
    const ids: string[] = [];
    let sales = 0, restored = 0;
    for (const e of list) {
      try {
        if (e?.type === 'sale') { const id = applySale(e); if (id) { ids.push(id); sales++; } }
        else if (e?.type === 'correction') { const out = applyCorrection(e); ids.push(...out.ids); restored += out.restored; }
        else continue;
        acks.push({ key: e.key, version: e.version });
      } catch (err) { console.warn('Vente Bordy ignorée pour cette fois', e?.key, err); }
    }
    reconcileLiveNow();
    if (!acks.length || !(await flushNow()) || !(await verifySaved(ids))) return sales + restored;
    await fetch('/api/bordy/sales/ack', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries: acks }) }).catch(() => undefined);
    if (sales || restored) listeners.forEach((l) => l({ sales, restored }));
    return sales + restored;
  } catch { return 0; } finally { running = false; }
}

export { MARKETPLACE_IDS };
export type { MarketplaceId };
