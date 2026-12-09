// Statuts de mise en ligne (Vinted, Leboncoin, Facebook) gardés sur l'appareil.
// Bordy dépose les nouveaux statuts sur le serveur (boîte aux lettres) ; l'app les récupère,
// les enregistre localement puis confirme la lecture : le serveur les efface aussitôt.
import { createContext, useCallback, useContext, useEffect, type ReactNode } from 'react';
import { MarketplaceId, MARKETPLACE_IDS, LiveRow, PlatformLive, LiveStatus } from './domain';
import { api } from './listing';
import { useAuth } from './auth';
import { useStore, mergeLive, flushNow, getState, storeReady, reconcileLiveNow } from './store';
import { findItemId, findItemByListing } from './liveSync';

function resolveItemId(raw: string, row?: LiveRow) {
  const items = getState().items;
  if (items.some((i) => i.id === raw)) return raw;
  // Le lien de l'annonce est le repère le plus sûr : les références (MS-0072) peuvent différer d'un fichier importé à l'autre.
  for (const p of MARKETPLACE_IDS) {
    const st = row?.[p];
    const hit = st?.url ? findItemByListing(items, p, st.url) : undefined;
    if (hit) return hit;
  }
  return findItemId(items, raw) || raw;
}
import { startBordyOutbox, markAzmiriReceived } from './bordySend';
import { pullBordyImports } from './bordyImport';
import { pullBordySales } from './bordySales';
import { maybeAutoBackup, refreshDriveState } from './autoBackup';
let lastDriveCheck = 0;

export type { LiveStatus, PlatformLive };
export type StatusMap = Record<string, LiveRow>;

const Ctx = createContext<{ refresh: () => Promise<void>; mergeItem: (id: string, row: LiveRow) => void }>({ refresh: async () => undefined, mergeItem: () => undefined });

export function BordyStatusProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();

  const refresh = useCallback(async () => {
    if (!user) return;
    // Articles déposés par Bordy : importés d'abord (admin uniquement), pour que leurs statuts s'y rattachent.
    if (user.role === 'admin') await pullBordyImports().catch(() => 0);
    // Ventes et corrections de stock envoyées par Bordy (après l'import, pour retrouver les fiches).
    if (user.role === 'admin') await pullBordySales().catch(() => 0);
    try {
      await storeReady;
      const data = await api<{ items?: StatusMap; acks?: Record<string, { status?: string; updatedAt?: string }> }>('/api/bordy/status');
      const entries: { id: string; platform?: string; updatedAt: string; reception?: boolean }[] = [];
      for (const [id, row] of Object.entries(data.items || {})) {
        // AZMIRI peut désigner la fiche par son id, sa référence (MS-0001), son SKU ou son externalKey (vinted:123), sans tenir compte de la casse.
        const target = resolveItemId(id, row);
        // Fiche pas (encore) sur cet appareil : on garde le statut sur le serveur pour plus tard (rien d'orphelin en local).
        if (!getState().items.some((i) => i.id === target)) continue;
        if (row && Object.keys(row).length) mergeLive(target, row);
        for (const [platform, v] of Object.entries(row || {})) if (v?.updatedAt) entries.push({ id, platform, updatedAt: v.updatedAt });
      }
      for (const [id, ack] of Object.entries(data.acks || {})) {
        if (!ack?.updatedAt) continue;
        const target = resolveItemId(id);
        if (!getState().items.some((i) => i.id === target)) continue;
        if (markAzmiriReceived(target) !== 'applied') continue;
        entries.push({ id, updatedAt: ack.updatedAt, reception: true });
      }
      // Statuts déjà sur l'appareil mais rangés sous une autre clé (reçus avant l'import) : rattachés à leur fiche.
      reconcileLiveNow();
      if (entries.length && (await flushNow())) await api('/api/bordy/status/ack', { entries }).catch(() => undefined);
    } catch { /* hors-ligne : on garde le dernier état connu sur l'appareil */ }
    // Sauvegarde automatique vers Google Drive (via Bordy) : se déclenche seule quand elle est due.
    if (user.role === 'admin') {
      void maybeAutoBackup().catch(() => false);
      if (Date.now() - lastDriveCheck > 10 * 60 * 1000) { lastDriveCheck = Date.now(); void refreshDriveState(); }
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    startBordyOutbox();
    void refresh();
    const t = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(t);
  }, [user, refresh]);

  return <Ctx.Provider value={{ refresh, mergeItem: mergeLive }}>{children}</Ctx.Provider>;
}

const EMPTY: StatusMap = {};
export function useBordyStatus() {
  const ctx = useContext(Ctx);
  const statuses = (useStore((s) => s.live) || EMPTY) as StatusMap;
  return { ...ctx, statuses };
}

export function entryFor(statuses: StatusMap, itemId: string, platform: MarketplaceId): PlatformLive | undefined {
  return statuses[itemId]?.[platform];
}

export { MARKETPLACE_IDS };
