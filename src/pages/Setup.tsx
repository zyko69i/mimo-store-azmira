import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { Field, useToast } from '../components/ui';
import { authApi, useAuth } from '../lib/auth';

export default function Setup() {
  const [, nav] = useLocation();
  const { refresh } = useAuth();
  const toast = useToast();
  const preset = useMemo(() => {
    try { return new URLSearchParams(window.location.hash.split('?')[1] || '').get('token') || ''; }
    catch { return ''; }
  }, []);
  const [token, setToken] = useState(preset);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    fetch('/api/auth/setup-status', { credentials: 'include' }).then((r) => r.json()).then((d) => {
      if (d && d.needsSetup === false) setBlocked(true);
    }).catch(() => {});
  }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return toast('Les mots de passe ne correspondent pas.', 'warn');
    setBusy(true);
    try {
      await authApi('/api/auth/setup', { token, email, password });
      await refresh();
      toast('Compte administrateur créé.');
      nav('/');
    } catch (err: any) {
      toast(err.message || 'Installation impossible.', 'warn');
    } finally { setBusy(false); }
  };
  if (blocked) {
    return (
      <div className="min-h-screen grid place-items-center px-4">
        <div className="carte max-w-[420px] p-6 text-center space-y-3">
          <p className="font-display text-[28px]">Installation déjà faite</p>
          <p className="text-[14px] text-gris">Un administrateur existe déjà. Connectez-vous avec votre compte.</p>
          <button className="btn-encre" type="button" onClick={() => nav('/login')}>Aller à la connexion</button>
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen grid place-items-center px-4 py-10">
      <form onSubmit={submit} className="carte w-full max-w-[420px] p-6 space-y-4">
        <div>
          <p className="surtitre">Installation</p>
          <h1 className="titre-page mt-2">Compte administrateur</h1>
          <p className="text-[14px] text-gris mt-2">Cette page ne fonctionne que tant qu’aucun administrateur n’existe. Collez le jeton d’installation, puis choisissez l’e-mail et le mot de passe du compte principal.</p>
        </div>
        <Field label="Jeton d’installation"><input className="champ" value={token} onChange={(e) => setToken(e.target.value.trim())} autoComplete="off" required data-testid="setup-token" /></Field>
        <Field label="E-mail administrateur"><input className="champ" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" data-testid="setup-email" /></Field>
        <Field label="Mot de passe" hint="8 caractères minimum"><input className="champ" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" data-testid="setup-password" /></Field>
        <Field label="Confirmer le mot de passe"><input className="champ" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} autoComplete="new-password" /></Field>
        <button className="btn-encre w-full" type="submit" disabled={busy}>{busy ? 'Création…' : 'Créer le compte'}</button>
      </form>
    </div>
  );
}
