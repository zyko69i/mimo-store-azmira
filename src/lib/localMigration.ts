// Migration unique : tout ce qui était encore gardé sur le serveur (ancienne vitrine publiée)
// est copié sur cet appareil ; le serveur n'est vidé qu'après relecture réussie de la copie locale.
import { getState, setState, upsert, savePhoto, photoExists, flushNow, verifySaved } from './store';
import { blankItem, withSku, Item } from './domain';

let running = false;

async function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
}

export async function migrateServerDataToDevice(): Promise<{ imported: number; cleaned: boolean } | null> {
  if (running || getState().migratedLocalV1) return null;
  running = true;
  try {
    const r = await fetch('/api/shop', { credentials: 'include' });
    if (!r.ok) return null;
    const cat = await r.json().catch(() => null);
    if (!cat) return null;
    const remote: any[] = cat.published && Array.isArray(cat.items) ? cat.items : [];
    const have = new Set(getState().items.map((i) => i.id));
    const imported: string[] = [];
    for (const p of remote) {
      if (!p?.id || have.has(p.id)) continue;
      const photos: string[] = [];
      for (const ph of (Array.isArray(p.photos) ? p.photos : []).slice(0, 6)) {
        const pr = await fetch('/api/shop?photo=' + encodeURIComponent(ph), { credentials: 'include' });
        if (!pr.ok) throw new Error('photo');
        const id = await savePhoto(await toDataUrl(await pr.blob()));
        if (!(await photoExists(id))) throw new Error('photo non enregistrée');
        photos.push(id);
      }
      const base = blankItem(getState().items, getState().settings);
      const row: Item = withSku({
        ...base, id: String(p.id), ref: p.ref || base.ref, title: p.title || 'Article', brand: p.brand || '', category: p.category || '',
        size: p.size || '', condition: p.condition || '', color: p.color || '', description: p.description || '', price: +p.price || 0,
        photos, status: 'en_ligne', platforms: { vitrine: { on: true, price: +p.price || 0 } },
      }, getState().items);
      upsert('items', row); imported.push(row.id);
    }
    if (!(await flushNow()) || !(await verifySaved(imported))) return { imported: 0, cleaned: false };
    // Copie locale confirmée : on efface les données du serveur.
    const c = await fetch('/api/shop', { method: 'DELETE', credentials: 'include' });
    if (!c.ok) return { imported: imported.length, cleaned: false };
    setState((s) => ({ ...s, migratedLocalV1: new Date().toISOString() }));
    await flushNow();
    return { imported: imported.length, cleaned: true };
  } catch { return null; } finally { running = false; }
}
