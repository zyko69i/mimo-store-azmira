import { useEffect, useState } from 'react';
import { Copy, UserPlus, Trash2 } from 'lucide-react';
import { Field, useConfirm, useToast, copyText } from '../components/ui';
import { authApi, useAuth } from '../lib/auth';

type Invite = { id: string; email: string; createdAt: string; expiresAt: string; url: string };
type Member = { id: string; email: string; role: string; createdAt: string };

export default function Equipe() {
  const { user } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const load = async () => {
    const d = await authApi<{ members: Member[]; invites: Invite[] }>('/api/auth/team');
    setMembers(d.members || []);
    setInvites(d.invites || []);
  };
  useEffect(() => { load().catch((e) => toast(e.message, 'warn')); }, []);
  if (user?.role !== 'admin') {
    return <div className="carte p-10 text-center"><p className="font-display text-[28px]">Réservé à l’administrateur</p></div>;
  }
  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await authApi<{ url: string }>('/api/auth/invite', { email });
      setLink(d.url);
      setEmail('');
      toast('Invitation créée. Copiez le lien et envoyez-le à la personne.');
      await load();
    } catch (err: any) {
      toast(err.message, 'warn');
    } finally { setBusy(false); }
  };
  return (
    <div className="space-y-5 max-w-4xl">
      <div><p className="surtitre">Accès</p><h1 className="titre-page mt-2">Équipe</h1></div>
      <section className="carte p-5 space-y-3">
        <h2 className="text-[16px] font-semibold">Inviter quelqu’un</h2>
        <p className="text-[13px] text-gris">Un lien d’invitation est créé (valable 14 jours). Copiez-le et envoyez-le vous-même : aucun e-mail n’est envoyé automatiquement.</p>
        <form onSubmit={invite} className="flex flex-wrap gap-2">
          <div className="flex-1 min-w-[220px]"><Field label="E-mail"><input className="champ" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="invite@exemple.fr" /></Field></div>
          <button className="btn-encre self-end" type="submit" disabled={busy}><UserPlus size={16} /> Inviter</button>
        </form>
        {link && (
          <div className="rounded-md bg-creme p-3">
            <p className="etiquette mb-1">Lien à copier</p>
            <div className="flex flex-wrap gap-2 items-start">
              <code className="text-[12px] break-all flex-1">{link}</code>
              <button type="button" className="btn-ligne btn-sm" onClick={async () => (await copyText(link)) && toast('Lien copié.')}><Copy size={14} /> Copier</button>
            </div>
          </div>
        )}
      </section>
      <section className="carte p-5">
        <h2 className="text-[16px] font-semibold">Invitations en attente</h2>
        {!invites.length ? <p className="mt-2 text-[14px] text-gris">Aucune invitation en cours.</p> : (
          <ul className="mt-3 divide-y divide-trait">
            {invites.map((i) => (
              <li key={i.id} className="py-3 flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[160px]"><p className="font-medium">{i.email}</p><p className="text-[12px] text-gris">Expire le {new Date(i.expiresAt).toLocaleDateString('fr-FR')}</p></div>
                <button className="btn-ligne btn-sm" type="button" onClick={async () => (await copyText(i.url)) && toast('Lien copié.')}><Copy size={14} /> Copier le lien</button>
                <button className="btn-danger btn-sm" type="button" onClick={async () => { if (await confirm({ title: 'Révoquer l’invitation ?', message: i.email, confirm: 'Révoquer', danger: true })) { await authApi('/api/auth/revoke-invite', { id: i.id }); toast('Invitation révoquée.'); await load(); } }}>Révoquer</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="carte p-5">
        <h2 className="text-[16px] font-semibold">Membres</h2>
        <ul className="mt-3 divide-y divide-trait">
          {members.map((m) => (
            <li key={m.id} className="py-3 flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[160px]"><p className="font-medium">{m.email}</p><p className="text-[12px] text-gris">{m.role === 'admin' ? 'Administrateur' : 'Membre invité'}</p></div>
              {m.id !== user?.id && (
                <button className="btn-danger btn-sm" type="button" onClick={async () => { if (await confirm({ title: 'Retirer ce membre ?', message: `${m.email} n’aura plus accès à l’application.`, confirm: 'Retirer', danger: true })) { await authApi('/api/auth/revoke-member', { id: m.id }); toast('Membre retiré.'); await load(); } }}><Trash2 size={14} /> Retirer</button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
