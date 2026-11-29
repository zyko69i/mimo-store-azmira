import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type AuthUser = { id: string; email: string; role: 'admin' | 'member'; createdAt?: string };
type AuthCtx = {
  user: AuthUser | null;
  ready: boolean;
  refresh: () => Promise<AuthUser | null>;
  logout: () => Promise<void>;
};

const Ctx = createContext<AuthCtx>({ user: null, ready: false, refresh: async () => null, logout: async () => {} });

async function parseJson(r: Response) {
  return r.json().catch(() => ({}));
}

export async function authApi<T = any>(path: string, body?: any, method?: string): Promise<T> {
  const init: RequestInit = { credentials: 'include', headers: {} };
  if (body !== undefined) {
    init.method = method || 'POST';
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  } else if (method) init.method = method;
  const r = await fetch(path, init);
  const data = await parseJson(r);
  if (!r.ok) throw new Error(data.error || 'Le serveur ne répond pas (' + r.status + ').');
  return data as T;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const data = await authApi<{ user: AuthUser }>('/api/auth/me');
      setUser(data.user);
      return data.user;
    } catch {
      setUser(null);
      return null;
    } finally {
      setReady(true);
    }
  }, []);
  const logout = useCallback(async () => {
    try { await authApi('/api/auth/logout', {}); } catch { /* ignore */ }
    setUser(null);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  return <Ctx.Provider value={{ user, ready, refresh, logout }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
