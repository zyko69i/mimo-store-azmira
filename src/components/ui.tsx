import { ReactNode, useEffect, useRef, useState, createContext, useContext, useCallback, InputHTMLAttributes } from 'react';
import { X, ImageOff, Check, AlertTriangle, Info, Send } from 'lucide-react';
import { sendToBordy } from '../lib/bordySend';
import { loadPhoto } from '../lib/store';
import { type MarketplaceId, Item, MARKETPLACES, ACTIVE_MARKETPLACES, PLATFORMS, STATUS_LABEL, ItemStatus, selectedMarketplaces } from '../lib/domain';
import { useBordyStatus } from '../lib/bordyStatus';

export function Photo({ id, alt, className = '', fallback }: { id?: string; alt: string; className?: string; fallback?: string }) {
  const direct = (v?: string) => (v && (v.startsWith('/') || /^(https?:|data:image\/|blob:)/i.test(v)) ? v : '');
  const [src, setSrc] = useState(direct(id));
  const [broken, setBroken] = useState(false);
  useEffect(() => { let on = true; setBroken(false); if (id) loadPhoto(id).then((s) => on && setSrc(s)); else setSrc(''); return () => { on = false; }; }, [id]);
  if (!src || broken) return (
    <div className={`flex items-center justify-center bg-or-clair/50 text-or-fonce ${className}`} aria-label={alt} role="img">
      {fallback ? <span className="font-display text-3xl">{fallback}</span> : <ImageOff size={20} aria-hidden />}
    </div>
  );
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setBroken(true)} className={`object-cover ${className}`} />;
}
export const initials = (i: Pick<Item, 'title' | 'brand'>) => ((i.brand || i.title || '?').trim()[0] || '?').toUpperCase();

export function Modal({ open, onClose, title, children, wide, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return; const prev = document.activeElement as HTMLElement | null;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k); document.body.style.overflow = 'hidden';
    setTimeout(() => ref.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus(), 30);
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = ''; prev?.focus?.(); };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-encre/40 p-0 sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'} max-h-[92vh] flex flex-col bg-papier rounded-t-lg sm:rounded-lg shadow-flot`}>
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-trait">
          <h2 className="font-display text-[24px] leading-none">{title}</h2>
          <button className="btn-ligne btn-sm !min-h-[40px] !px-2" onClick={onClose} aria-label="Fermer"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4 flex-1">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-trait flex flex-wrap justify-end gap-2 pb-[max(12px,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  );
}

type ConfirmOpts = { title: string; message: string; confirm?: string; danger?: boolean };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<boolean>>(async () => false);
type Toast = { id: number; text: string; tone: 'ok' | 'warn' };
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'warn') => void>(() => {});
export const useConfirm = () => useContext(ConfirmCtx);
export const useToast = () => useContext(ToastCtx);

export function Providers({ children }: { children: ReactNode }) {
  const [c, setC] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setC({ ...o, resolve })), []);
  const toast = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    const id = Date.now() + Math.random(); setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);
  const close = (v: boolean) => { c?.resolve(v); setC(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      <ToastCtx.Provider value={toast}>
        {children}
        <Modal open={!!c} onClose={() => close(false)} title={c?.title || ''}
          footer={<><button className="btn-ligne" onClick={() => close(false)}>Annuler</button><button data-testid="confirm-ok" className={c?.danger ? 'btn bg-terre text-white hover:bg-[#8e4126]' : 'btn-encre'} onClick={() => close(true)}>{c?.confirm || 'Confirmer'}</button></>}>
          <p className="text-[15px] leading-relaxed text-gris">{c?.message}</p>
        </Modal>
        <div className="fixed z-[60] left-1/2 -translate-x-1/2 bottom-[max(20px,env(safe-area-inset-bottom))] flex flex-col gap-2 items-center pointer-events-none" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className="pointer-events-auto flex items-center gap-2 rounded-md bg-encre text-creme px-4 py-3 text-sm shadow-flot">
              {t.tone === 'ok' ? <Check size={16} className="text-or-clair" /> : <AlertTriangle size={16} className="text-[#F0B38F]" />}{t.text}
            </div>
          ))}
        </div>
      </ToastCtx.Provider>
    </ConfirmCtx.Provider>
  );
}

export function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex align-middle ml-1" onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)} onPointerLeave={(e) => e.pointerType === 'mouse' && setOpen(false)}>
      <button type="button" className="inline-grid place-items-center h-6 w-6 -m-1 rounded-full text-gris/60 hover:text-gris focus:text-gris focus:outline-none" aria-label={`Aide : ${text}`} title={text}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }} onBlur={() => setOpen(false)}>
        <Info size={13} strokeWidth={2} />
      </button>
      {open && <span role="tooltip" className="absolute left-0 top-5 z-30 w-60 rounded-md bg-encre px-2.5 py-1.5 text-[12px] font-normal normal-case tracking-normal leading-snug text-white shadow-lg">{text}</span>}
    </span>
  );
}

export function Field({ label, children, hint, info, className = '' }: { label: string; children: ReactNode; hint?: string; info?: string; className?: string }) {
  return <label className={`block ${className}`}><span className="etiquette">{label}{info && <InfoTip text={info} />}</span>{children}{hint && <span className="block mt-1 text-[13px] text-encre/70">{hint}</span>}</label>;
}

export function PlatformDots({ item, size = 'sm' }: { item: Item; size?: 'sm' | 'md' }) {
  return (
    <div className="flex items-center gap-1" aria-label="Plateformes">
      {PLATFORMS.map((p) => {
        const on = item.platforms?.[p.id]?.on;
        return (
          <span key={p.id} title={`${p.label} : ${on ? 'en ligne' : 'non publié'}`}
            className={`inline-flex items-center justify-center rounded-sm font-bold ${size === 'md' ? 'h-6 px-1.5 text-[11px]' : 'h-5 px-1 text-[10px]'} ${on ? 'text-white' : 'text-gris/50 bg-encre/5'}`}
            style={on ? { background: p.color } : undefined}>{p.short}</span>
        );
      })}
    </div>
  );
}

const STATUS_STYLE: Record<ItemStatus, string> = {
  brouillon: 'bg-encre/5 text-gris', stock: 'bg-or-clair text-or-fonce', en_ligne: 'bg-sauge-clair text-sauge', reserve: 'bg-[#E6E2F0] text-[#4F4672]', vendu: 'bg-encre text-creme',
};
const LIVE_STYLE: Record<string, string> = {
  online: 'bg-sauge-clair text-sauge',
  pending: 'bg-or-clair text-or-fonce',
  offline: 'bg-encre/5 text-gris',
  error: 'bg-terre/15 text-terre',
};
const LIVE_LABEL: Record<string, string> = {
  online: 'En ligne', pending: 'En attente', offline: 'Pas en ligne', error: 'Erreur',
};

export function PlatformLiveStatus({ item, compact = false }: { item: Item; compact?: boolean }) {
  const { statuses } = useBordyStatus();
  const selected = selectedMarketplaces(item);
  const row = statuses[item.id] || {};
  const sent = item.bordy?.status === 'received' || item.bordy?.status === 'sending' || item.bordy?.status === 'sent';
  const shown = ACTIVE_MARKETPLACES.filter((p) => {
    const st = row[p.id]?.status;
    if (selected.includes(p.id)) return true;
    return !!st && st !== 'offline';
  });
  if (!shown.length) return <span className="text-[12px] text-gris">Aucune plateforme cochée</span>;
  return (
    <ul className={`flex flex-wrap ${compact ? 'gap-1' : 'gap-1.5'}`} aria-label="Mise en ligne">
      {shown.map((p) => {
        const entry = row[p.id];
        const checked = selected.includes(p.id);
        let status = entry?.status;
        if (!status) status = (sent && checked) ? 'pending' : 'offline';
        const label = LIVE_LABEL[status] || 'Pas en ligne';
        const title = [p.label, label, entry?.message].filter(Boolean).join(' — ');
        const cls = `pastille ${LIVE_STYLE[status] || LIVE_STYLE.offline} ${checked ? '' : 'opacity-60'} ${compact ? '!text-[10px]' : ''}`;
        const inner = <><span className="inline-block h-1.5 w-1.5 rounded-sm" style={{ background: p.color }} />{p.short} · {label}</>;
        return (
          <li key={p.id}>
            {status === 'online' && entry?.url ? (
              <a className={cls} href={entry.url} target="_blank" rel="noreferrer" title={title} onClick={(e) => e.stopPropagation()}>{inner}</a>
            ) : (
              <span className={cls} title={title}>{inner}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}


/** Pastille d'envoi à Bordy : « Envoi en cours… » (orange), « Envoyé » (bleu), « Reçu par Bordy ✓ » (vert), « Échec – réessayer » (rouge). */
export function bordyState(b?: Item['bordy']): 'sending' | 'sent' | 'received' | 'error' | null {
  if (!b?.status) return null;
  // Envoi resté « en cours » plus de 2 minutes (app mise en veille) : présenté comme un échec à réessayer.
  if (b.status === 'sending' && b.at && Date.now() - Date.parse(b.at) > 2 * 60_000) return 'error';
  return b.status;
}

export function AzmiriBadge({ item, withTime = false, testId, onRetry }: { item: Item; withTime?: boolean; testId?: string; onRetry?: () => void }) {
  const b = item.bordy;
  const st = bordyState(b);
  if (!b || !st) return null;
  const time = withTime && b.at ? ' · ' + new Date(b.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
  const cls = st === 'received' ? 'pastille bg-sauge text-white'
    : st === 'error' ? 'pastille bg-terre text-white'
    : st === 'sent' ? 'pastille bg-[#2F6FB5] text-white'
    : 'pastille bg-or-clair text-or-fonce';
  const label = st === 'sending' ? 'Envoi en cours…'
    : st === 'sent' ? 'Envoyé' + time
    : st === 'received' ? 'Reçu par Bordy ✓' + time
    : 'Échec – réessayer';
  const title = st === 'error' ? (b.error || label) : label;
  if (st === 'error' && onRetry) return <button type="button" className={cls + ' cursor-pointer'} data-testid={testId} title={title} onClick={(e) => { e.stopPropagation(); onRetry(); }}>{label}</button>;
  return <span className={cls} data-testid={testId} title={title}>{label}</span>;
}

/** Gros bouton « Envoyer à Bordy » : envoie la fiche (photos + plateformes cochées) au webhook de Bordy. */
export function SendToBordyButton({ item, big = false, className = '' }: { item: Item; big?: boolean; className?: string }) {
  const st = bordyState(item.bordy);
  const sending = st === 'sending';
  const label = sending ? 'Envoi en cours…' : st === 'error' ? 'Réessayer l’envoi à Bordy' : st ? 'Renvoyer à Bordy' : 'Envoyer à Bordy';
  return (
    <button type="button" disabled={sending || !item.title.trim()} data-testid={'send-bordy-' + item.id}
      className={'btn-encre ' + (big ? 'min-h-[52px] px-5 text-[16px] w-full' : 'btn-sm') + ' ' + className}
      onClick={(e) => { e.stopPropagation(); void sendToBordy(item.id, item.bordy?.status ? 'fiche.updated' : 'fiche.created', { explicit: true }); }}>
      <Send size={big ? 20 : 15} /> {label}
    </button>
  );
}

/** Vues et favoris (likes) par plateforme, relevés par AZMIRI : « VI 12 vues · 3 ♥ / LB 5 vues / EB 2 vues ». Rien si aucun relevé. */
export function PlatformStats({ item }: { item: Item }) {
  const { statuses } = useBordyStatus();
  const row = statuses[item.id] || {};
  const parts = (['vinted', 'leboncoin', 'ebay'] as MarketplaceId[]).map((p) => {
    const e = row[p];
    if (!e || (e.views === undefined && e.likes === undefined)) return '';
    const bits = [e.views !== undefined ? `${e.views} vue${e.views > 1 ? 's' : ''}` : '', e.likes !== undefined ? `${e.likes} ♥` : ''].filter(Boolean);
    return `${PLATFORMS.find((x) => x.id === p)?.short} ${bits.join(' · ')}`;
  }).filter(Boolean);
  if (!parts.length) return null;
  return <p className="text-[12px] text-gris num leading-snug" aria-label="Vues et favoris">{parts.join(' / ')}</p>;
}

export const StatusBadge = ({ s }: { s: ItemStatus }) => <span className={`pastille ${STATUS_STYLE[s]}`}>{STATUS_LABEL[s]}</span>;

export function Empty({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="carte px-6 py-12 text-center">
      <p className="font-display text-[26px] leading-tight">{title}</p>
      <p className="mt-2 text-gris max-w-md mx-auto">{text}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  const c = tone === 'ok' ? 'text-sauge' : tone === 'bad' ? 'text-terre' : tone === 'warn' ? 'text-or-fonce' : 'text-encre';
  return (
    <div className="carte p-4">
      <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-gris">{label}</p>
      <p className={`mt-2 text-[26px] font-semibold leading-none num ${c}`}>{value}</p>
      {sub && <p className="mt-2 text-[13px] text-gris">{sub}</p>}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { v: T; l: string; n?: number }[]; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-md bg-encre/5 p-1">
      {options.map((o) => (
        <button key={o.v} role="tab" aria-selected={value === o.v} onClick={() => onChange(o.v)}
          className={`min-h-[36px] rounded px-3 text-[13px] font-semibold transition-colors ${value === o.v ? 'bg-papier text-encre shadow-carte' : 'text-gris hover:text-encre'}`}>
          {o.l}{o.n !== undefined && <span className="ml-1.5 num text-gris">{o.n}</span>}
        </button>
      ))}
    </div>
  );
}

export async function copyText(t: string) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}
export function download(name: string, content: string, type = 'text/plain') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 30_000);
}

// Champ numérique tolérant : virgule ou point, « 0,5 », saisie iPhone (clavier décimal français).
// Remplace <input type="number"> qui vidait le champ quand on tapait une virgule sur Safari.
export const parseNum = (raw: string | number) => {
  const n = parseFloat(String(raw ?? '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const fmtNum = (n: number, blankZero: boolean) => (!n && blankZero ? '' : String(n ?? '').replace('.', ','));
export function NumInput({ value, onChange, blankZero = true, className = 'champ num', ...rest }: { value: number; onChange: (n: number) => void; blankZero?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const [txt, setTxt] = useState(fmtNum(+value || 0, blankZero));
  useEffect(() => { if (parseNum(txt) !== (+value || 0)) setTxt(fmtNum(+value || 0, blankZero)); }, [value]);
  return (
    <input
      {...rest}
      className={className}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={txt}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^0-9.,]/g, '');
        if (!/^\d*([.,]\d*)?$/.test(raw)) return;
        setTxt(raw);
        onChange(parseNum(raw));
      }}
    />
  );
}
