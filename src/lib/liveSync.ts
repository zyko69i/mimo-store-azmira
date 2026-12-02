// Les statuts de mise en ligne déposés par Bordy (state.live) sont aussi recopiés dans la fiche
// (item.platforms / item.marketplaces), que lisent les pages Annonces, Stock et le tableau de bord.
// Sans cette recopie, une annonce publiée par Bordy restait « non publiée » dans Annonces.
import type { Item, LiveRow, MarketplaceId } from './domain';
import { MARKETPLACE_IDS } from './domain';

const day = (iso?: string) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : new Date().toISOString().slice(0, 10));

/** Renvoie la fiche mise à jour selon les statuts, ou la même fiche (même objet) si rien ne change. */
export function applyLiveToItem(item: Item, row: LiveRow | undefined): Item {
  if (!row) return item;
  let platforms = item.platforms || {};
  let marketplaces = Array.isArray(item.marketplaces) ? item.marketplaces : undefined;
  let changed = false;
  let anyOnline = false;
  let wentOffline = false;
  for (const p of MARKETPLACE_IDS) {
    const st = row[p];
    if (!st) continue;
    const cur = platforms[p];
    if (st.status === 'online') {
      anyOnline = true;
      const url = st.url || cur?.url || '';
      if (!cur?.on || (cur.url || '') !== url) {
        platforms = { ...platforms, [p]: { ...(cur || {}), on: true, url, since: cur?.since || day(st.updatedAt), price: cur?.price || item.price } };
        changed = true;
      }
      if (marketplaces && !marketplaces.includes(p)) { marketplaces = MARKETPLACE_IDS.filter((m) => m === p || marketplaces!.includes(m)) as MarketplaceId[]; changed = true; }
    } else if (st.status === 'offline' && cur?.on) {
      platforms = { ...platforms, [p]: { ...cur, on: false } };
      changed = true; wentOffline = true;
    }
  }
  // Plus aucune annonce en ligne (Bordy a tout passé « offline ») : l'article repasse « En stock ».
  const stillOn = Object.values(platforms).some((l) => l?.on);
  const status = anyOnline && (item.status === 'stock' || item.status === 'brouillon') ? 'en_ligne'
    : (wentOffline && !anyOnline && !stillOn && item.status === 'en_ligne') ? 'stock' : item.status;
  if (status !== item.status) changed = true;
  if (!changed) return item;
  // updatedAt n'est pas touché : ce n'est pas une modification de l'utilisatrice (aucun renvoi à Bordy).
  return { ...item, platforms, ...(marketplaces ? { marketplaces } : {}), status };
}

/** Trouve la fiche désignée par id, référence (MS-0001), SKU ou externalKey (vinted:123), sans casse. */
export function findItemId(items: Pick<Item, 'id' | 'ref' | 'sku' | 'externalKey'>[], raw: string): string | undefined {
  if (items.some((i) => i.id === raw)) return raw;
  const k = String(raw || '').trim().toLowerCase();
  if (!k) return undefined;
  return items.find((i) => i.id.toLowerCase() === k || (i.ref || '').toLowerCase() === k || (i.sku || '').toLowerCase() === k || (i.externalKey || '').toLowerCase() === k)?.id;
}

const newer = (a?: string, b?: string) => !!a && (!b || a > b);

/**
 * Remet d'aplomb les statuts gardés sur l'appareil : les statuts rangés sous une clé qui n'est pas
 * l'id de la fiche (ex. « vinted:123 » reçu avant l'import) sont rattachés à la bonne fiche, puis
 * chaque fiche reçoit ses statuts « en ligne ». Renvoie null si rien ne change.
 */
export function reconcileLive(items: Item[], live: Record<string, LiveRow> | undefined): { items: Item[]; live: Record<string, LiveRow> } | null {
  const src = live || {};
  const next: Record<string, LiveRow> = {};
  let liveChanged = false;
  for (const [key, row] of Object.entries(src)) {
    const target = items.some((i) => i.id === key) ? key : findItemId(items, key);
    if (!target) { next[key] = row; continue; }
    if (target !== key) liveChanged = true;
    const cur: LiveRow = { ...(next[target] || {}) };
    for (const p of MARKETPLACE_IDS) {
      const v = row?.[p];
      if (v && (!cur[p] || !newer(cur[p]!.updatedAt, v.updatedAt))) cur[p] = v;
    }
    next[target] = cur;
  }
  let itemsChanged = false;
  const outItems = items.map((i) => { const n = applyLiveToItem(i, next[i.id]); if (n !== i) itemsChanged = true; return n; });
  if (!liveChanged && !itemsChanged) return null;
  return { items: outItems, live: liveChanged ? next : src };
}
