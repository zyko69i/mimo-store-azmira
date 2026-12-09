// Petit avis « X articles importés par Bordy », visible jusqu'à ce qu'on le ferme.
import { Link } from 'wouter';
import { X, Download } from 'lucide-react';
import { useStore } from '../lib/store';
import { dismissImportNotice } from '../lib/bordyImport';

export default function ImportNotice() {
  const info = useStore((s) => s.bordyImport);
  if (!info?.count) return null;
  const n = info.count;
  return (
    <div className="carte mb-4 flex items-center gap-3 px-4 py-2.5 text-[14px]" role="status" data-testid="import-notice">
      <Download size={16} className="text-or-fonce shrink-0" aria-hidden />
      <p className="flex-1">
        <strong className="num">{n}</strong> {n > 1 ? 'articles importés' : 'article importé'} par AZMIRI
        <span className="text-gris"> · {new Date(info.at).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        {' '}<Link href="/stock" className="underline" onClick={() => dismissImportNotice()}>Voir le stock</Link>
      </p>
      <button className="p-1 text-gris hover:text-encre" aria-label="Fermer l’avis" onClick={() => dismissImportNotice()} data-testid="import-notice-close"><X size={16} /></button>
    </div>
  );
}
