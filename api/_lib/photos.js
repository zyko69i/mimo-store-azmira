// Règles pures sur les photos de la vitrine (plafond et orphelines).

export const PHOTO_ID = /^[a-zA-Z0-9_-]{4,80}$/;
export const MAX_PHOTOS = 2500;

export function photoIdFromPathname(pathname) {
  const name = String(pathname || '').split('/').pop() || '';
  if (!name.endsWith('.jpg')) return '';
  const id = name.slice(0, -4);
  return PHOTO_ID.test(id) ? id : '';
}

/** Accepte un remplacement, refuse une nouvelle photo au-delà du plafond. */
export function admitPhoto(ids, id, max = MAX_PHOTOS) {
  const known = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => PHOTO_ID.test(x)))];
  if (!PHOTO_ID.test(id)) return { ids: known, accepted: false };
  if (known.includes(id)) return { ids: known, accepted: true };
  if (known.length >= max) return { ids: known, accepted: false };
  return { ids: [...known, id], accepted: true };
}

/** Chemins Blob à supprimer : présents dans le store, absents du catalogue publié. */
export function orphanPathnames(blobs, keepIds) {
  const keep = new Set(keepIds);
  const out = [];
  for (const blob of blobs || []) {
    const pathname = typeof blob === 'string' ? blob : blob?.pathname;
    const id = photoIdFromPathname(pathname);
    if (id && !keep.has(id) && pathname) out.push(pathname);
  }
  return out;
}
