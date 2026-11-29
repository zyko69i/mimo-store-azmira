import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { Field, useToast } from '../components/ui';
import { authApi, useAuth } from '../lib/auth';

export default function Invitation() {
  const [, nav] = useLocation();
  const { refresh } = useAuth();
  const toast = useToast();
  const token = useMemo(() => {
    try { return new URLSearchParams(window.location.hash.split('?')[1] || '').get('token') || ''; }
    catch { return ''; }
  }, []);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!token) { setError('Lien d’invitation incomplet.'); return; }
    fetch('/api/auth/invite-info?token=' + encodeURIComponent(token), { credentials: 'include' })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Invitation invalide.');
        setEmail(d.email || '');
      })
      .catch((e) => setError(e.message));
  }, [token]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return toast('Les mots de passe ne correspondent pas.', 'warn');
    setBusy(true);
    try {
      await authApi('/api/auth/accept', { token, password });
      await refresh();
      toast('Bienvenue sur MiMo Store.');
      nav('/');
    } catch (err: any) {
      toast(err.message || 'Impossible d’accepter l’invitation.', 'warn');
    } finally { setBusy(false); }
  };
  if (error) {
    return (
      <div className="min-h-screen grid place-items-center px-4">
        <div className="carte max-w-[420px] p-6 text-center space-y-3">
          <p className="font-display text-[28px]">Invitation invalide</p>
          <p className="text-[14px] text-gris">{error}</p>
          <button className="btn-encre" type="button" onClick={() => nav('/login')}>Aller à la connexion</button>
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen grid place-items-center px-4 py-10">
      <form onSubmit={submit} className="carte w-full max-w-[420px] p-6 space-y-4">
        <div>
          <p className="surtitre">Invitation</p>
          <h1 className="titre-page mt-2">Rejoindre MiMo Store</h1>
          <p className="text-[14px] text-gris mt-2">Choisissez un mot de passe pour le compte {email || 'invité'}.</p>
        </div>
        <Field label="E-mail"><input className="champ" type="email" value={email} readOnly /></Field>
        <Field label="Mot de passe" hint="8 caractères minimum"><input className="champ" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" /></Field>
        <Field label="Confirmer le mot de passe"><input className="champ" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} autoComplete="new-password" /></Field>
        <button className="btn-encre w-full" type="submit" disabled={busy || !email}>{busy ? 'Création…' : 'Créer mon compte'}</button>
      </form>
    </div>
  );
}
