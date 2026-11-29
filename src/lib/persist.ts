// Décisions pures autour de la sauvegarde locale (testables sans IndexedDB).

export type LoadKind = 'saved' | 'seed' | 'blocked';

/** null = magasin vide (premier lancement). Un objet illisible ne doit jamais être traité comme vide : on bloquerait sinon l'écriture par-dessus des données réelles. */
export function classifySaved(saved: unknown): LoadKind {
  if (saved == null) return 'seed';
  if (typeof saved === 'object' && Array.isArray((saved as { items?: unknown }).items)) return 'saved';
  return 'blocked';
}

export function ensureShopKey<T extends { shopKey?: string }>(settings: T, create: () => string): { settings: T; created: boolean } {
  if (settings.shopKey) return { settings, created: false };
  return { settings: { ...settings, shopKey: create() }, created: true };
}
