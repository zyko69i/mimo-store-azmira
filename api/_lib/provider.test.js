import { describe, expect, it } from 'vitest';
import { resolveProvider } from './provider.js';

describe('fournisseur IA', () => {
  it('n\'utilise pas un jeton OIDC envoyé par le client', () => {
    expect(resolveProvider({ 'x-vercel-oidc-token': 'jeton-client' })).toBeNull();
    expect(resolveProvider({ 'x-vercel-oidc-token': 'jeton-client', VERCEL_OIDC_TOKEN: 'jeton-serveur' }).key).toBe('jeton-serveur');
    expect(resolveProvider({ AI_GATEWAY_API_KEY: 'cle-passerelle', VERCEL_OIDC_TOKEN: 'jeton-serveur' }).key).toBe('cle-passerelle');
    expect(resolveProvider.length).toBeLessThanOrEqual(1);
  });
});
