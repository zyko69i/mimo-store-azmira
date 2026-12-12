// Modèle de données et calculs métier de MiMo Store Azmira.
export type PlatformId = 'vinted' | 'leboncoin' | 'ebay' | 'facebook' | 'vitrine';
export const PLATFORMS: { id: PlatformId; label: string; short: string; color: string }[] = [
  { id: 'vinted', label: 'Vinted', short: 'VI', color: '#09B1BA' },
  { id: 'leboncoin', label: 'Leboncoin', short: 'LB', color: '#EC5A13' },
  { id: 'ebay', label: 'eBay', short: 'EB', color: '#E53238' },
  { id: 'facebook', label: 'Facebook Marketplace', short: 'FB', color: '#1877F2' },
  { id: 'vitrine', label: 'Vitrine MiMo', short: 'MI', color: '#A8875A' },
];
export const platformLabel = (id?: string) => PLATFORMS.find((p) => p.id === id)?.label || 'Autre';
export const MARKETPLACE_IDS = ['vinted', 'leboncoin', 'ebay', 'facebook'] as const;
export type MarketplaceId = typeof MARKETPLACE_IDS[number];
export const MARKETPLACES = PLATFORMS.filter((p): p is typeof PLATFORMS[number] & { id: MarketplaceId } => p.id !== 'vitrine');
/** Plateformes encore utilisées (Facebook Marketplace abandonné le 04/12) : affichage des cartes et filtres du Stock. */
export const ACTIVE_MARKETPLACES = MARKETPLACES.filter((p) => p.id !== 'facebook');
export const STOCK_FILTER_PLATFORMS = PLATFORMS.filter((p) => p.id !== 'facebook');

export type LiveStatus = 'online' | 'offline' | 'pending' | 'error';
export type PlatformLive = { status: LiveStatus; url?: string; message?: string; updatedAt?: string; /** Vues / favoris (likes) de l'annonce sur cette plateforme. */ views?: number; likes?: number };
export type LiveRow = Partial<Record<MarketplaceId, PlatformLive>>;
export type Listing = { on: boolean; price?: number; url?: string; since?: string };
export type ItemStatus = 'brouillon' | 'stock' | 'en_ligne' | 'reserve' | 'vendu';
export const STATUS_LABEL: Record<ItemStatus, string> = {
  brouillon: 'Brouillon', stock: 'En stock', en_ligne: 'En ligne', reserve: 'Réservé', vendu: 'Vendu',
};

export interface Item {
  id: string; ref: string; title: string; brand: string; category: string; size: string; condition: string;
  color: string; material: string; details: string; description: string;
  buyPrice: number; price: number; floorPrice: number;
  buyDate: string; location: string; sku: string; weight: string;
  photos: string[];
  status: ItemStatus;
  platforms: Partial<Record<PlatformId, Listing>>;
  priceHistory: { date: string; price: number }[];
  views: number; favorites: number;
  createdAt: string; updatedAt: string;
  bordy?: { status: 'sending' | 'sent' | 'received' | 'error'; at?: string; error?: string; attempts?: number; runId?: string; event?: 'fiche.created' | 'fiche.updated'; nextRetryAt?: string };
  marketplaces?: MarketplaceId[];
  /** Annonce importée par Bordy : clé de la plateforme d'origine (ex. « vinted:123 »). */
  externalKey?: string;
  /** Origine de la fiche, ex. « Import Bordy » (affiché « AZMIRI », la valeur stockée ne change pas). */
  source?: string;
  /** Version du dernier import appliqué (évite de réappliquer le même dépôt). */
  importVersion?: string;
}

/** Libellé affiché : « Bordy » déjà enregistré sur l’appareil se lit « AZMIRI ». */
export const sourceLabel = (source?: string) => (source || '').replace(/Bordy/g, 'AZMIRI');

export function selectedMarketplaces(item: Pick<Item, 'marketplaces' | 'platforms'>): MarketplaceId[] {
  const raw = Array.isArray(item.marketplaces)
    ? item.marketplaces
    : MARKETPLACE_IDS.filter((id) => !!item.platforms?.[id]?.on);
  return MARKETPLACE_IDS.filter((id) => raw.includes(id));
}

export type SaleStatus = 'a_envoyer' | 'envoye' | 'livre' | 'paye';
export const SALE_STEPS: { id: SaleStatus; label: string }[] = [
  { id: 'a_envoyer', label: 'À envoyer' }, { id: 'envoye', label: 'Envoyé' }, { id: 'livre', label: 'Livré' }, { id: 'paye', label: 'Payé' },
];
export interface Sale {
  id: string; itemId: string; itemTitle: string; itemRef: string; date: string; platform: PlatformId | 'main_propre';
  price: number; buyPrice: number; shippingCost: number; fees: number; clientId: string; status: SaleStatus;
  handover: boolean; tracking: string; note: string;
  /** Clé de la vente envoyée par Bordy (ex. sale:leboncoin:380434075) : évite les doublons. */
  bordyKey?: string;
}
export interface Client { id: string; name: string; contact: string; city: string; platform: string; notes: string; createdAt: string }
export interface Expense { id: string; date: string; label: string; category: string; amount: number }
export const EXPENSE_CATEGORIES = ['Achat de stock', 'Emballages', 'Envois', 'Transport', 'Matériel photo', 'Abonnements', 'Boosts / mise en avant', 'Autre'];

export interface Settings {
  shopName: string; tagline: string; city: string; postal: string; whatsapp: string; email: string;
  fees: Record<PlatformId, { pct: number; fixed: number }>;
  shipDays: number; staleDays: number; markdownPct: number; roundTo: number; minMarginPct: number;
  urssafRate: number; vlRate: number; vl: boolean; caThreshold: number;
  assistantName: string; shopKey: string; handover: boolean; shipping: boolean;
  locations?: string[];
}
export const DEFAULT_SETTINGS: Settings = {
  shopName: 'MiMo Store Azmira', tagline: 'Pièces de seconde main choisies, vérifiées et prêtes à repartir.',
  city: 'Montélimar', postal: '26200', whatsapp: '', email: '',
  fees: { vinted: { pct: 0, fixed: 0 }, leboncoin: { pct: 0, fixed: 0 }, ebay: { pct: 0, fixed: 0 }, facebook: { pct: 0, fixed: 0 }, vitrine: { pct: 0, fixed: 0 } },
  shipDays: 5, staleDays: 21, markdownPct: 10, roundTo: 1, minMarginPct: 30,
  // Taux micro-entrepreneur 2026 (vente de marchandises) : 12,3 % ; versement libératoire 1 % ; seuil 203 100 € (service-public.fr)
  urssafRate: 12.3, vlRate: 1, vl: false, caThreshold: 203100,
  assistantName: 'Mira', shopKey: '', handover: true, shipping: true,
};

export const CATEGORY_GROUPS: { group: string; items: string[] }[] = [
  { group: '🚗 🏍️ 🛵 VÉHICULES (en premier)', items: ['Voitures', 'Motos', 'Scooters', 'Utilitaires', 'Autre véhicule'] },
  { group: 'Mode', items: ['Femme — hauts', 'Femme — bas', 'Femme — robes', 'Homme — hauts', 'Homme — bas', 'Vestes & manteaux', 'Enfant', 'Bébé', 'Chaussures', 'Sacs & bagagerie', 'Accessoires', 'Bijoux & montres', 'Sport'] },
  { group: 'Maison & loisirs', items: ['Déco', 'Cuisine', 'Livres', 'Jeux & jouets', 'Puériculture'] },
  { group: 'High-tech', items: ['Téléphonie', 'Audio', 'Informatique', 'Jeux vidéo'] },
  { group: 'Auto & moto', items: ['Outils voiture', 'Pièces auto (pas une voiture entière)', 'Pièces scooter / moto', 'Équipement moto'] },
  { group: 'Bricolage', items: ['Outillage', 'Jardin'] },
  { group: 'Autre', items: ['Autre'] },
];
/** Anciennes catégories encore enregistrées sur certaines fiches : restent reconnues. */
export const LEGACY_CATEGORIES = ['Motos & scooters', 'Pièces auto'];
/** Libellé affiché d'une catégorie (la valeur enregistrée ne change pas). */
export const categoryLabel = (c: string) => (c === 'Voitures' ? '🚗 Voitures / Autos' : c === 'Motos' ? '🏍️ Motos' : c === 'Scooters' ? '🛵 Scooters' : c === 'Utilitaires' ? '🚐 Utilitaires' : c);
export const CATEGORIES = CATEGORY_GROUPS.flatMap((g) => g.items);
export const CONDITIONS = ['Neuf avec étiquette', 'Neuf sans étiquette', 'Comme neuf', 'Peu porté (2 à 3 fois)', 'Peu porté (une dizaine de fois)', 'Très bon état', 'Bon état', 'Satisfaisant', 'Usé (traces visibles)', 'À réparer', 'Pour pièces'];

// ---------- Utilitaires ----------
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const eur = (n: number, dec = 0) => (Number.isFinite(n) ? n : 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: dec, maximumFractionDigits: dec === 0 ? 0 : 2 });
export const eur2 = (n: number) => eur(n, 2);
export const pct = (n: number) => (Number.isFinite(n) ? Math.round(n) : 0) + ' %';
export const fdate = (s: string, opts: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short' }) => {
  if (!s) return '—'; const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('fr-FR', opts);
};
export const daysBetween = (a: string, b: string) => Math.round((new Date(b.slice(0, 10)).getTime() - new Date(a.slice(0, 10)).getTime()) / 86400000);
export const norm = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const roundPrice = (n: number, step = 1) => Math.max(step, Math.round(n / step) * step);

// ---------- Jours fériés français et jours ouvrés ----------
function easter(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, month - 1, day));
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const holidayCache = new Map<number, Set<string>>();
export function frenchHolidays(y: number) {
  if (holidayCache.has(y)) return holidayCache.get(y)!;
  const e = easter(y); const add = (n: number) => iso(new Date(e.getTime() + n * 86400000));
  const set = new Set([`${y}-01-01`, add(1), `${y}-05-01`, `${y}-05-08`, add(39), add(50), `${y}-07-14`, `${y}-08-15`, `${y}-11-01`, `${y}-11-11`, `${y}-12-25`]);
  holidayCache.set(y, set); return set;
}
export function addBusinessDays(start: string, n: number) {
  const d = new Date(start.slice(0, 10) + 'T00:00:00Z'); let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay(); if (wd === 0 || wd === 6) continue;
    if (frenchHolidays(d.getUTCFullYear()).has(iso(d))) continue;
    left--;
  }
  return iso(d);
}

// ---------- Calculs ----------
export function saleFees(s: Settings, platform: string, price: number) {
  const f = (s.fees as any)[platform]; if (!f) return 0;
  return Math.round((price * (f.pct || 0) / 100 + (f.fixed || 0)) * 100) / 100;
}
export const saleNet = (x: Sale) => x.price - x.fees - x.shippingCost;
export const saleProfit = (x: Sale) => saleNet(x) - x.buyPrice;
export const itemMargin = (i: Item) => i.price - i.buyPrice;
export const itemMarginPct = (i: Item) => (i.price > 0 ? ((i.price - i.buyPrice) / i.price) * 100 : 0);

/** Si le prix affiché change, recale le prix mémorisé sur chaque plateforme
 *  quand il était encore égal à l'ancien (ou absent). Aucune interface ne permet
 *  un prix vitrine différent : sans ça, la vitrine peut afficher un ancien tarif. */
export function syncPlatformPrices(platforms: Item['platforms'], newPrice: number, oldPrice?: number): Item['platforms'] {
  const next = { ...platforms };
  (Object.keys(next) as PlatformId[]).forEach((id) => {
    const p = next[id];
    if (!p) return;
    if (p.price == null || oldPrice === undefined || p.price === oldPrice) next[id] = { ...p, price: newPrice };
  });
  return next;
}
export const listedPlatforms = (i: Item) => PLATFORMS.filter((p) => i.platforms?.[p.id]?.on).map((p) => p.id);
export function onlineSince(i: Item) {
  const dates = listedPlatforms(i).map((p) => i.platforms[p]?.since).filter(Boolean) as string[];
  return dates.sort()[0] || '';
}
export function shipDeadline(s: Settings, sale: Sale) { return addBusinessDays(sale.date, s.shipDays); }

export function nextRef(items: Item[]) {
  const max = items.reduce((m, i) => Math.max(m, +(i.ref.match(/(\d+)$/)?.[1] || 0)), 0);
  return 'MS-' + String(max + 1).padStart(4, '0');
}

// Code SKU automatique : MIMO-<initiales catégorie>-<AAMMJJ>-<4 caractères>.
export function categoryInitials(category = '') {
  const words = category.normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z]+/).filter(Boolean);
  const ini = words.map((w) => w[0].toUpperCase()).join('').slice(0, 3);
  return ini || 'ART';
}
export function generateSku(item: Pick<Item, 'category' | 'createdAt'>, taken: string[] = []) {
  const d = new Date(item.createdAt || Date.now());
  const day = isNaN(+d) ? new Date() : d;
  const ymd = String(day.getFullYear()).slice(2) + String(day.getMonth() + 1).padStart(2, '0') + String(day.getDate()).padStart(2, '0');
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    const a = new Uint8Array(4); crypto.getRandomValues(a);
    const sku = `MIMO-${categoryInitials(item.category)}-${ymd}-${Array.from(a, (b) => abc[b % abc.length]).join('')}`;
    if (!taken.includes(sku)) return sku;
  }
}
export function withSku<T extends Item>(item: T, items: Item[] = []): T {
  if (item.sku && item.sku.trim()) return item;
  return { ...item, sku: generateSku(item, items.map((i) => i.sku)) };
}

export function blankItem(items: Item[], s: Settings): Item {
  const now = new Date().toISOString();
  return {
    id: uid(), ref: nextRef(items), title: '', brand: '', category: '', size: '', condition: '', color: '', material: '', details: '', description: '',
    buyPrice: 0, price: 0, floorPrice: 0, buyDate: todayISO(), location: '', sku: '', weight: '', photos: [], status: 'stock',
    platforms: {}, marketplaces: [], priceHistory: [], views: 0, favorites: 0, createdAt: now, updatedAt: now,
  };
}

// Repère de prix hors-ligne (sans IA) : prix d'achat, état et catégorie.
const COND_FACTOR: Record<string, number> = { 'Neuf avec étiquette': 2.6, 'Neuf sans étiquette': 2.3, 'Comme neuf': 2.2, 'Peu porté (2 à 3 fois)': 2.1, 'Peu porté (une dizaine de fois)': 2.0, 'Très bon état': 2.0, 'Bon état': 1.8, 'Satisfaisant': 1.5, 'Usé (traces visibles)': 1.3, 'À réparer': 1.2, 'Pour pièces': 1.1 };
export function offlinePriceHint(i: Partial<Item>, s: Settings) {
  const buy = +(i.buyPrice || 0); if (!buy) return null;
  const f = COND_FACTOR[i.condition || ''] || 1.8;
  const minByMargin = buy / (1 - s.minMarginPct / 100);
  const price = roundPrice(Math.max(buy * f, minByMargin), s.roundTo || 1);
  return { price, low: roundPrice(Math.max(minByMargin, price * 0.8), s.roundTo || 1), high: roundPrice(price * 1.25, s.roundTo || 1) };
}

// Article qui « traîne » : en ligne depuis plus de staleDays sans vente.
export function staleInfo(i: Item, s: Settings, today = todayISO()) {
  if (i.status === 'vendu' || i.status === 'brouillon') return null;
  const since = onlineSince(i); if (!since) return null;
  const days = daysBetween(since, today);
  const lastChange = i.priceHistory.length ? i.priceHistory[i.priceHistory.length - 1].date : since;
  const sinceChange = daysBetween(lastChange, today);
  if (days < s.staleDays || sinceChange < Math.min(7, s.staleDays)) return { days, stale: false, suggested: 0 };
  const suggested = Math.max(i.floorPrice || 0, roundPrice(i.price * (1 - s.markdownPct / 100), s.roundTo || 1));
  return { days, stale: suggested < i.price, suggested };
}

// Emplacements de rangement proposés par défaut (liste modifiable : on peut en ajouter).
export const LOCATION_PRESETS = [
  'Carton A1', 'Carton A2', 'Carton A3', 'Carton B1', 'Carton B2', 'Carton B3',
  'Étagère 1 – haut', 'Étagère 1 – bas', 'Étagère 2 – haut', 'Étagère 2 – bas',
  'Penderie – cintres', 'Bac chaussures', 'Bac accessoires', 'Bac high-tech',
  'Réserve', 'Garage', 'Cave', 'Voiture', 'À photographier', 'Prêt à expédier',
];
export function locationOptions(items: Pick<Item, 'location'>[], s: Partial<Settings>) {
  const used = items.map((i) => (i.location || '').trim()).filter(Boolean);
  const out: string[] = [];
  for (const l of [...LOCATION_PRESETS, ...(s.locations || []), ...used]) if (!out.some((x) => x.toLowerCase() === l.toLowerCase())) out.push(l);
  return out;
}

// Poids du colis : tranches et poids typique par catégorie (estimation d'envoi).
export const WEIGHTS = ['< 250 g', '250 – 500 g', '500 g – 1 kg', '1 – 2 kg', '2 – 5 kg', '> 5 kg'];
export function weightBucket(grams: number) {
  if (!(grams > 0)) return '';
  if (grams < 250) return WEIGHTS[0]; if (grams <= 500) return WEIGHTS[1]; if (grams <= 1000) return WEIGHTS[2];
  if (grams <= 2000) return WEIGHTS[3]; if (grams <= 5000) return WEIGHTS[4]; return WEIGHTS[5];
}
const TYPICAL_G: [RegExp, number][] = [
  [/chaussure|basket|botte|sneaker|escarpin|sandale/i, 1100], [/veste|manteau|blouson|doudoune|parka/i, 1100],
  [/robe|jupe|chemis|t-?shirt|top|d[ée]bardeur|body/i, 300], [/hauts/i, 350], [/\bbas\b|jean|pantalon|short/i, 550], [/sac|bagage/i, 800],
  [/b[ée]b[ée]/i, 250], [/enfant/i, 350], [/bijou|montre/i, 150], [/accessoire/i, 250], [/sport/i, 600],
  [/livre/i, 450], [/t[ée]l[ée]phon/i, 350], [/audio/i, 600], [/informatique/i, 2500], [/jeux vid[ée]o/i, 400],
  [/jeux|jouet/i, 900], [/d[ée]co/i, 1200], [/cuisine/i, 1500], [/pu[ée]riculture/i, 3000],
  [/outil|pi[èe]ces|moto|scooter|auto/i, 2500], [/jardin/i, 3000],
];
export function typicalWeight(category = '', title = '') {
  const t = `${title} ${category}`;
  for (const [re, g] of TYPICAL_G) if (re.test(t)) return weightBucket(g);
  return WEIGHTS[2];
}
