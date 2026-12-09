import { useState } from 'react';
import { CloudUpload } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useBackupMeta, maybeAutoBackup, refreshDriveState, fmtBackupDate } from '../lib/autoBackup';
import { useToast } from './ui';

/** Ligne discrète « Dernière sauvegarde : … » (barre latérale). */
export function BackupLine({ className = '' }: { className?: string }) {
  const m = useBackupMeta();
  const { user } = useAuth();
  if (user?.role !== 'admin') return null;
  return <p className={className} data-testid="backup-line">Dernière sauvegarde : {m.at ? fmtBackupDate(m.at) : 'jamais'}{m.at && m.drive?.exportedAt && m.drive.exportedAt >= m.at ? ' · sur Drive' : ''}</p>;
}

/** Bloc détaillé (Réglages → Données). */
export function BackupPanel() {
  const m = useBackupMeta();
  const { user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (user?.role !== 'admin') return null;
  const now = async () => {
    setBusy(true);
    try {
      await maybeAutoBackup(true);
      toast('Sauvegarde envoyée : AZMIRI la copie sur Google Drive.');
      void refreshDriveState();
    } catch (e: any) { toast(`Sauvegarde impossible : ${e?.message || 'erreur'}`, 'warn'); }
    setBusy(false);
  };
  const mo = !m.bytes ? '' : m.bytes < 1024 * 1024 ? ` · ${Math.max(1, Math.round(m.bytes / 1024))} Ko` : ` · ${(m.bytes / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`;
  const latestOnDrive = !!(m.drive?.at && m.at && m.drive.exportedAt && m.drive.exportedAt >= m.at);
  return (
    <div className="mt-3 rounded-md border border-trait p-3 text-[13px] space-y-1" data-testid="backup-panel">
      <p><strong>Dernière sauvegarde : {m.at ? fmtBackupDate(m.at) : 'jamais'}</strong>{m.at ? ` (${m.items ?? 0} articles, ${m.photos ?? 0} photos${mo})` : ''}</p>
      <p className="text-gris">{latestOnDrive ? `Copiée sur Google Drive le ${fmtBackupDate(m.drive!.at)}.` : m.drive?.at ? `En attente de copie sur Google Drive (précédente copiée le ${fmtBackupDate(m.drive.at)}).` : 'En attente de copie sur Google Drive par AZMIRI.'} Automatique une fois par jour (ou après de gros changements) ; le serveur l'efface dès qu'elle est sur Drive.</p>
      {m.lastError && <p className="text-or-fonce">Dernier essai échoué : {m.lastError} (nouvel essai automatique).</p>}
      <button className="btn-ligne btn-sm mt-1" onClick={now} disabled={busy} data-testid="backup-now"><CloudUpload size={15} /> {busy ? 'Envoi…' : 'Sauvegarder maintenant'}</button>
    </div>
  );
}
