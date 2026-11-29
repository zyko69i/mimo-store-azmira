import { afterEach, describe, expect, it } from 'vitest';
import { authorizeShop, hashShopKey, rateLimited, resetRateLimits } from './http.js';

const key = '0123456789abcdef'.repeat(3);
const req = (header) => ({ headers: { get: (name) => (name === 'x-mimo-key' ? header : name === 'x-forwarded-for' ? '203.0.113.5' : null) } });

describe('accès boutique', () => {
  const previous = process.env.MIMO_SHOP_KEY_HASH;
  afterEach(() => {
    if (previous === undefined) delete process.env.MIMO_SHOP_KEY_HASH;
    else process.env.MIMO_SHOP_KEY_HASH = previous;
    resetRateLimits();
  });

  it('refuse tant que l\'empreinte serveur n\'est pas définie', () => {
    delete process.env.MIMO_SHOP_KEY_HASH;
    const denied = authorizeShop(req(key));
    expect(denied?.status).toBe(503);
    expect(denied?.public).toBe(true);
  });

  it('accepte uniquement la clé dont l\'empreinte correspond', () => {
    process.env.MIMO_SHOP_KEY_HASH = hashShopKey(key);
    expect(authorizeShop(req(key))).toBeNull();
    expect(authorizeShop(req(''), key)).toBeNull();
    expect(authorizeShop(req('ab'.repeat(24)))?.status).toBe(403);
    expect(authorizeShop(req(''))?.status).toBe(401);
    expect(authorizeShop(req(key), 'ab'.repeat(24))?.status).toBe(403);
  });

  it('borne les appels d\'une même clé au-delà de l\'adresse IP', () => {
    const a = req(key);
    const b = { headers: { get: (name) => (name === 'x-forwarded-for' ? '198.51.100.9' : null) } };
    expect(rateLimited(a, 2, 60_000, 'ai-key')).toBe(false);
    expect(rateLimited(b, 2, 60_000, 'ai-key')).toBe(false);
    expect(rateLimited(a, 2, 60_000, 'ai-key')).toBe(true);
  });
});
