import { describe, expect, it } from 'vitest';
import { MAX_PHOTOS, admitPhoto, orphanPathnames, photoIdFromPathname } from './photos.js';

describe('photos de la vitrine', () => {
  it('plafonne les nouvelles photos et accepte un remplacement', () => {
    const ids = ['ph_aaaa', 'ph_bbbb'];
    expect(admitPhoto(ids, 'ph_aaaa').accepted).toBe(true);
    expect(admitPhoto(ids, 'ph_cccc', 2)).toEqual({ ids, accepted: false });
    expect(admitPhoto(ids, 'ph_cccc', 3).ids).toEqual(['ph_aaaa', 'ph_bbbb', 'ph_cccc']);
    expect(admitPhoto(['../etc'], 'ph_ok', 5).ids).toEqual(['ph_ok']);
    expect(MAX_PHOTOS).toBe(2500);
  });

  it('retrouve les photos qui ne sont plus dans le catalogue', () => {
    expect(photoIdFromPathname('mimo-shop/photos/ph_garde.jpg')).toBe('ph_garde');
    const blobs = [
      { pathname: 'mimo-shop/photos/ph_garde.jpg' },
      { pathname: 'mimo-shop/photos/ph_ancienne.jpg' },
      { pathname: 'mimo-shop/photos/note.txt' },
    ];
    expect(orphanPathnames(blobs, ['ph_garde'])).toEqual(['mimo-shop/photos/ph_ancienne.jpg']);
  });
});
