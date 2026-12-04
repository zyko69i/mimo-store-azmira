import { useState } from 'react';
import { LockKeyhole, Store, ShieldCheck } from 'lucide-react';

type Props = { onLogin: (username: string, password: string) => Promise<void> };
export default function Auth({ onLogin }: Props) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onLogin(username, password); }
    catch (err) { setError(err instanceof Error ? err.message : 'Connexion impossible.'); }
    finally { setBusy(false); }
  };
  return <main className="min-h-screen bg-papier grid place-items-center px-4 py-10">
    <section className="w-full max-w-[420px] carte p-6 sm:p-8">
      <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-full bg-encre text-creme"><Store size={25} /></div>
      <p className="surtitre text-center">MiMo Store Azmira</p>
      <h1 className="font-display text-[34px] text-center mt-2">Bienvenue</h1>
      <p className="text-center text-[14px] text-gris mt-2">Connecte-toi pour accéder à ton espace.</p>
      <form className="mt-7 space-y-4" onSubmit={submit}>
        <label className="block text-[13px] font-medium">Compte
          <select className="champ mt-1.5" value={username} onChange={(e) => setUsername(e.target.value)}>
            <option value="admin">Administrateur</option><option value="invite">Invité — Boutique uniquement</option>
          </select>
        </label>
        <label className="block text-[13px] font-medium">Mot de passe
          <input className="champ mt-1.5" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
        </label>
        {error && <p role="alert" className="rounded bg-red-50 px-3 py-2 text-[13px] text-red-700">{error}</p>}
        <button className="btn-encre w-full justify-center" type="submit" disabled={busy || !password}><LockKeyhole size={16} /> {busy ? 'Connexion…' : 'Se connecter'}</button>
      </form>
      <div className="mt-6 border-t border-trait pt-4 flex items-start gap-2 text-[12px] text-gris"><ShieldCheck size={16} className="shrink-0 mt-0.5" /><p>Le compte invité peut uniquement consulter la boutique.</p></div>
    </section>
  </main>;
}
