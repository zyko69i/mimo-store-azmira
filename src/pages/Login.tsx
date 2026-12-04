import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { Field, useToast } from '../components/ui';
import { authApi, useAuth } from '../lib/auth';

export default function Login() {
  const [, nav] = useLocation();
  const { refresh } = useAuth();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  useEffect(() => {
    fetch('/api/auth/setup-status', { credentials: 'include' }).then((r) => r.json()).then((d) => setNeedsSetup(!!d.needsSetup)).catch(() => {});
  }, []);
  const openDevice = async () => {
    setBusy(true);
    try {
      await authApi('/api/auth/device', {});
      await refresh();
      nav('/');
    } catch (err: any) {
      toast(err.message || 'Ouverture impossible.', 'warn');
    } finally { setBusy(false); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await authApi('/api/auth/login', { email, password });
      await refresh();
      nav('/');
    } catch (err: any) {
      toast(err.message || 'Connexion impossible.', 'warn');
    } finally { setBusy(false); }
  };
  return (
    <div className="min-h-screen grid place-items-center px-4 py-10">
      <form onSubmit={submit} className="carte w-full max-w-[420px] p-6 space-y-4">
        <div>
          <p className="surtitre">MiMo Store</p>
          <h1 className="titre-page mt-2">Connexion</h1>
          <p className="text-[14px] text-gris mt-2">Entrez vos identifiants pour accéder à la boutique.</p>
        </div>
        <Field label="E-mail"><input className="champ" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required data-testid="login-email" /></Field>
        <Field label="Mot de passe"><input className="champ" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} data-testid="login-password" /></Field>
        <button className="btn-encre w-full" type="submit" disabled={busy} data-testid="login-submit">{busy ? 'Connexion…' : 'Se connecter'}</button>
        {needsSetup && (
          <div className="space-y-2 pt-2 border-t border-black/5">
            <button type="button" className="btn-encre w-full" onClick={openDevice} disabled={busy} data-testid="login-device">Ouvrir ma boutique sur cet appareil</button>
            <p className="text-[13px] text-gris">Aucun compte administrateur n’est enregistré sur le serveur. Tes fiches et photos sont gardées sur ton iPhone : ce bouton rouvre ta boutique sans mot de passe.</p>
          </div>
        )}
      </form>
    </div>
  );
}
