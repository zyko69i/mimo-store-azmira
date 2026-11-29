import { describe, expect, it } from 'vitest';
import { classifySaved, ensureShopKey } from './persist';

describe('lecture IndexedDB', () => {
  it('ne recharge pas la démo quand l\'enregistrement existe mais est illisible', () => {
    expect(classifySaved(null)).toBe('seed');
    expect(classifySaved(undefined)).toBe('seed');
    expect(classifySaved({ items: [] })).toBe('saved');
    expect(classifySaved({ items: [{ id: 'a' }], sales: [] })).toBe('saved');
    expect(classifySaved({ items: 'abime' })).toBe('blocked');
    expect(classifySaved({ sales: [] })).toBe('blocked');
    expect(classifySaved('corrompu')).toBe('blocked');
    expect(classifySaved(0)).toBe('blocked');
  });

  it('crée la clé de boutique seulement si elle manque', () => {
    expect(ensureShopKey({ shopKey: 'abc' }, () => 'nouvelle')).toEqual({ settings: { shopKey: 'abc' }, created: false });
    expect(ensureShopKey({ shopKey: '' }, () => 'fedcba')).toEqual({ settings: { shopKey: 'fedcba' }, created: true });
  });
});
