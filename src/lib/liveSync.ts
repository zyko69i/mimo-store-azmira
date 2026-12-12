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

/** Numéro d'annonce contenu dans un lien Vinted (/items/123-titre), Leboncoin (/ad/categorie/123), eBay (/itm/123) ou Facebook (/item/123). */
export function listingId(url?: string): string {
  const m = /\/items\/(\d+)|\/ad\/[^/?#]+\/(\d+)|\/item\/(\d+)|\/itm\/(?:[^/?#]+\/)?(\d+)|\/(\d{8,})(?:\.htm)?(?:[/?#]|$)/i.exec(String(url || ''));
  return m ? (m[1] || m[2] || m[3] || m[4] || m[5] || '') : '';
}

/** Fiche dont l'annonce (lien Vinted/Leboncoin/Facebook) porte ce numéro : fonctionne quel que soit le fichier importé. */
export function findItemByListing(items: Pick<Item, 'id' | 'platforms'>[], platform: string, url?: string, rawId?: string): string | undefined {
  const lid = rawId || listingId(url);
  if (!lid) return undefined;
  const hit = items.find((i) => listingId((i.platforms as any)?.[platform]?.url) === lid);
  return hit?.id;
}

/** Trouve la fiche désignée par id, référence (MS-0001), SKU, externalKey (vinted:123) ou numéro d'annonce, sans casse. */
export function findItemId(items: Pick<Item, 'id' | 'ref' | 'sku' | 'externalKey' | 'platforms'>[], raw: string): string | undefined {
  if (items.some((i) => i.id === raw)) return raw;
  const k = String(raw || '').trim().toLowerCase();
  if (!k) return undefined;
  const direct = items.find((i) => i.id.toLowerCase() === k || (i.ref || '').toLowerCase() === k || (i.sku || '').toLowerCase() === k || (i.externalKey || '').toLowerCase() === k)?.id;
  if (direct) return direct;
  // « vinted:123 », « leboncoin:123 » : retrouvé par le lien de l'annonce même sans externalKey.
  const m = /^(vinted|leboncoin|ebay|facebook):(\d+)$/.exec(k);
  return m ? findItemByListing(items, m[1], undefined, m[2]) : undefined;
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
    let target: string | undefined = items.some((i) => i.id === key) ? key : undefined;
    // Liens d'annonce contenus dans le statut : repère le plus sûr, même si la clé est l'id d'un autre fichier.
    if (!target) for (const p of MARKETPLACE_IDS) {
      const u = row?.[p]?.url;
      const hit = u ? findItemByListing(items, p, u) : undefined;
      if (hit) { target = hit; break; }
    }
    if (!target) target = findItemId(items, key);
    if (!target) { next[key] = row; continue; }
    if (target !== key) liveChanged = true;
    const cur: LiveRow = { ...(next[target] || {}) };
    for (const p of MARKETPLACE_IDS) {
      const v = row?.[p];
      if (v && (!cur[p] || !newer(cur[p]!.updatedAt, v.updatedAt))) cur[p] = { ...v, ...(!v.status && cur[p]?.status ? { status: cur[p]!.status } : {}), ...(v.views === undefined && cur[p]?.views !== undefined ? { views: cur[p]!.views } : {}), ...(v.likes === undefined && cur[p]?.likes !== undefined ? { likes: cur[p]!.likes } : {}) };
    }
    next[target] = cur;
  }
  let itemsChanged = false;
  const outItems = items.map((i) => { const n = applyLiveToItem(i, next[i.id]); if (n !== i) itemsChanged = true; return n; });
  if (!liveChanged && !itemsChanged) return null;
  return { items: outItems, live: liveChanged ? next : src };
}
