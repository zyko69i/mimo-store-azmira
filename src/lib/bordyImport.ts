// Import des articles déposés par Bordy (annonces déjà en ligne) : récupérés sur le serveur,
// enregistrés sur l'appareil (IndexedDB, photos comprises), puis confirmés → le serveur les efface.
// L'import ne renvoie RIEN à Bordy (pas de boucle) : seule une modification faite ensuite par
// l'utilisateur déclenche l'envoi habituel.
import { storeReady, getState, setState, upsert, savePhoto, photoExists, deletePhoto, flushNow, verifySaved, mergeLive, fileToJpeg } from './store';
import { blankItem, withSku, Item, CONDITIONS, CATEGORIES, LEGACY_CATEGORIES, MARKETPLACE_IDS, MarketplaceId, LiveRow, LiveStatus, norm, todayISO, typicalWeight } from './domain';

export const IMPORT_SOURCE = 'Import Bordy';

type Incoming = {
  externalKey: string; version: string; receivedAt?: string;
  title: string; description?: string; price?: number; brand?: string; category?: string; size?: string; condition?: string;
  color?: string; material?: string; weight?: string; emplacement?: string; buyPrice?: number; details?: string;
  platforms?: string[]; statuses?: Partial<Record<MarketplaceId, { status: LiveStatus; url?: string; message?: string }>>;
  photos?: string[];
};

const listeners = new Set<(n: number) => void>();
export const onBordyImport = (fn: (n: number) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

const COND_RULES: [RegExp, string][] = [
  [/neuf.*avec.*etiquette|new.*with.*tag|nwt/, 'Neuf avec étiquette'],
  [/neuf.*sans.*etiquette|new.*without.*tag/, 'Neuf sans étiquette'],
  [/comme neuf|like new|etat neuf|^neuf$|^new$/, 'Comme neuf'],
  [/dizaine/, 'Peu porté (une dizaine de fois)'],
  [/peu porte|porte 2|2 a 3/, 'Peu porté (2 à 3 fois)'],
  [/tres bon|very good|excellent/, 'Très bon état'],
  [/bon etat|^bon$|good/, 'Bon état'],
  [/satisfaisant|correct|fair|acceptable/, 'Satisfaisant'],
  [/use|traces|abime|worn/, 'Usé (traces visibles)'],
  [/reparer|repair/, 'À réparer'],
  [/pour pieces|pieces detachees|for parts|hs\b|hors service/, 'Pour pièces'],
];
export function mapCondition(raw = ''): string {
  const n = norm(raw).trim();
  if (!n) return '';
  const exact = CONDITIONS.find((c) => norm(c) === n);
  if (exact) return exact;
  for (const [re, c] of COND_RULES) if (re.test(n)) return c;
  return '';
}

const CAT_RULES: [RegExp, string][] = [
  [/bebe|naissance|\d+\s*mois/, 'Bébé'], [/enfant|fille|garcon|\d+\s*ans/, 'Enfant'],
  [/chaussure|basket|botte|sneaker|escarpin|sandale/, 'Chaussures'], [/veste|manteau|blouson|doudoune|parka/, 'Vestes & manteaux'],
  [/robe/, 'Femme — robes'], [/sac|bagage|valise/, 'Sacs & bagagerie'], [/bijou|montre|bracelet|collier/, 'Bijoux & montres'],
  [/telephon|iphone|smartphone/, 'Téléphonie'], [/casque|enceinte|audio|ecouteur/, 'Audio'], [/ordinateur|pc |informatique|clavier|souris/, 'Informatique'],
  [/console|jeu video|switch|playstation|xbox/, 'Jeux vidéo'], [/jouet|jeu |lego|peluche/, 'Jeux & jouets'], [/livre|roman|bd /, 'Livres'],
  [/poussette|siege auto|puericulture/, 'Puériculture'], [/deco|cadre|vase/, 'Déco'], [/cuisine|poele|casserole/, 'Cuisine'],
  [/scooter|moto/, 'Pièces scooter / moto'], [/outil|perceuse/, 'Outillage'], [/jardin/, 'Jardin'], [/sport/, 'Sport'],
];
export function mapCategory(raw = '', title = ''): string {
  const n = norm(raw).trim();
  const exact = [...CATEGORIES, ...LEGACY_CATEGORIES].find((c) => norm(c) === n);
  if (exact) return exact;
  const hay = ` ${n} ${norm(title)} `;
  for (const [re, c] of CAT_RULES) if (re.test(hay)) return c;
  return n ? 'Autre' : '';
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
}

async function downloadPhotos(urls: string[]): Promise<string[]> {
  const ids: string[] = [];
  try {
    for (const u of urls.slice(0, 6)) {
      const r = await fetch(u, { credentials: 'include' });
      if (!r.ok) throw new Error('photo ' + r.status);
      const blob = await r.blob();
      let data: string;
      try { data = await fileToJpeg(blob); } catch { data = await blobToDataUrl(blob); }
      const id = await savePhoto(data);
      if (!(await photoExists(id))) throw new Error('photo non enregistrée');
      ids.push(id);
    }
    return ids;
  } catch (e) {
    ids.forEach((id) => { void deletePhoto(id); });
    throw e;
  }
}

function applyIncoming(src: Incoming, photos: string[]): Item {
  const s = getState();
  const existing = s.items.find((i) => i.externalKey === src.externalKey);
  const base = existing || blankItem(s.items, s.settings);
  const statuses = src.statuses || {};
  const marketplaces = MARKETPLACE_IDS.filter((p) => (src.platforms || []).includes(p) || !!statuses[p]);
  const today = todayISO();
  const platforms = { ...base.platforms };
  for (const p of marketplaces) {
    const st = statuses[p];
    platforms[p] = { ...(platforms[p] || {}), on: true, price: src.price || base.price, url: st?.url || platforms[p]?.url || '', since: platforms[p]?.since || today };
  }
  const condition = mapCondition(src.condition) || base.condition;
  const unknownCond = src.condition && !mapCondition(src.condition) ? `État indiqué sur la plateforme : ${src.condition}` : '';
  const category = mapCategory(src.category, src.title) || base.category;
  const now = new Date().toISOString();
  const price = src.price || base.price;
  const anyOnline = marketplaces.some((p) => statuses[p]?.status === 'online');
  const keepStatus = base.status === 'vendu' || base.status === 'reserve';
  const row: Item = {
    ...base,
    title: src.title || base.title,
    description: src.description ?? base.description,
    brand: src.brand || base.brand, category, size: src.size || base.size, condition,
    color: src.color || base.color, material: src.material || base.material,
    details: (() => { const d = src.details || base.details || ''; return unknownCond && !d.includes(unknownCond) ? [d, unknownCond].filter(Boolean).join(' · ') : d; })(),
    price, buyPrice: src.buyPrice || base.buyPrice,
    weight: src.weight || base.weight || typicalWeight(category, src.title),
    location: src.emplacement || base.location,
    photos: photos.length ? photos : base.photos,
    marketplaces: existing ? MARKETPLACE_IDS.filter((p) => marketplaces.includes(p) || (base.marketplaces || []).includes(p)) : marketplaces,
    platforms,
    status: keepStatus ? base.status : (anyOnline || marketplaces.length ? 'en_ligne' : 'stock'),
    priceHistory: !existing || existing.price !== price ? [...base.priceHistory, { date: today, price }] : base.priceHistory,
    externalKey: src.externalKey, source: IMPORT_SOURCE, importVersion: src.version,
    createdAt: existing ? base.createdAt : now, updatedAt: now,
  };
  // Pas d'envoi à Bordy : on ne touche pas au champ « bordy » (aucune reprise automatique ne se déclenche).
  return withSku(row, s.items.filter((i) => i.id !== row.id));
}

let running = false;
/** Récupère et importe les articles en attente. Renvoie le nombre d'articles importés (ou mis à jour). */
export async function pullBordyImports(): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    await storeReady;
    const r = await fetch('/api/bordy/items', { credentials: 'include' });
    if (!r.ok) return 0;
    const data = await r.json().catch(() => ({}));
    const list: Incoming[] = Array.isArray(data.items) ? data.items : [];
    if (!list.length) return 0;
    const acks: { externalKey: string; version: string; id: string; sku: string; ref: string }[] = [];
    const doneIds: string[] = [];
    let imported = 0;
    for (const src of list) {
      if (!src?.externalKey || !src.version) continue;
      try {
        const already = getState().items.find((i) => i.externalKey === src.externalKey);
        if (already && already.importVersion === src.version) {
          acks.push({ externalKey: src.externalKey, version: src.version, id: already.id, sku: already.sku, ref: already.ref });
          continue;
        }
        const photos = await downloadPhotos(src.photos || []);
        const oldPhotos = already && photos.length ? already.photos.filter((p) => !photos.includes(p)) : [];
        const row = applyIncoming(src, photos);
        upsert('items', row);
        const live: LiveRow = {};
        const now = new Date().toISOString();
        for (const [p, v] of Object.entries(src.statuses || {}) as [MarketplaceId, any][]) {
          if (MARKETPLACE_IDS.includes(p) && v?.status) live[p] = { status: v.status, url: v.url || '', message: v.message || '', updatedAt: now };
        }
        for (const p of row.marketplaces || []) if (!live[p] && !getState().live?.[row.id]?.[p]) live[p] = { status: 'pending', url: '', message: '', updatedAt: now };
        if (Object.keys(live).length) mergeLive(row.id, live);
        oldPhotos.forEach((p) => { void deletePhoto(p); });
        acks.push({ externalKey: src.externalKey, version: src.version, id: row.id, sku: row.sku, ref: row.ref });
        doneIds.push(row.id);
        imported++;
      } catch (e) { console.warn('Import Bordy : article ignoré pour cette fois', src.externalKey, e); }
    }
    if (imported) setState((s) => ({ ...s, bordyImport: { count: imported, at: new Date().toISOString(), total: (s.bordyImport?.total || 0) + imported } }));
    // On ne confirme qu'après relecture de la sauvegarde sur l'appareil.
    if (!acks.length || !(await flushNow()) || !(await verifySaved(doneIds))) return imported;
    await fetch('/api/bordy/items/ack', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries: acks }) }).catch(() => undefined);
    if (imported) listeners.forEach((l) => l(imported));
    return imported;
  } catch { return 0; } finally { running = false; }
}

export function dismissImportNotice() {
  setState((s) => (s.bordyImport ? { ...s, bordyImport: { ...s.bordyImport, count: 0 } } : s));
}
