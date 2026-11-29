import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { MarketplaceId, MARKETPLACE_IDS } from './domain';
import { api } from './listing';
import { useAuth } from './auth';

export type LiveStatus = 'online' | 'offline' | 'pending' | 'error';
export type PlatformLive = { status: LiveStatus; url?: string; message?: string; updatedAt?: string };
export type StatusMap = Record<string, Partial<Record<MarketplaceId, PlatformLive>>>;

const Ctx = createContext<{
  statuses: StatusMap;
  refresh: () => Promise<void>;
  mergeItem: (id: string, row: Partial<Record<MarketplaceId, PlatformLive>>) => void;
}>({ statuses: {}, refresh: async () => undefined, mergeItem: () => undefined });

export function BordyStatusProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [statuses, setStatuses] = useState<StatusMap>({});

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const data = await api<{ items?: StatusMap }>('/api/bordy/status');
      setStatuses(data.items || {});
    } catch { /* hors-ligne : on garde le dernier état connu */ }
  }, [user]);

  const mergeItem = useCallback((id: string, row: Partial<Record<MarketplaceId, PlatformLive>>) => {
    setStatuses((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...row } }));
  }, []);

  useEffect(() => {
    if (!user) { setStatuses({}); return; }
    void refresh();
    const t = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(t);
  }, [user, refresh]);

  return <Ctx.Provider value={{ statuses, refresh, mergeItem }}>{children}</Ctx.Provider>;
}

export const useBordyStatus = () => useContext(Ctx);

export function entryFor(statuses: StatusMap, itemId: string, platform: MarketplaceId): PlatformLive | undefined {
  return statuses[itemId]?.[platform];
}

export { MARKETPLACE_IDS };
