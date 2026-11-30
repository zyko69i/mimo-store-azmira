// Visionneuse plein écran (iPhone d'abord) : glisser pour changer de photo, flèches, compteur, fermer.
import { ReactNode, useEffect, useRef, useState } from 'react';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import { Photo } from './ui';

export function PhotoViewer({ photos, start = 0, title, caption, actions, onClose, render }: {
  photos: string[]; start?: number; title: string; caption?: ReactNode; onClose: () => void;
  /** Boutons sous la photo ; une fonction reçoit l'index affiché et de quoi le changer. */
  actions?: ReactNode | ((index: number, setIndex: (k: number) => void) => ReactNode);
  /** Rendu d'une photo (par défaut : photo de l'appareil). */
  render?: (src: string, className: string) => ReactNode;
}) {
  const [i, setI] = useState(Math.min(Math.max(0, start), Math.max(0, photos.length - 1)));
  const [dx, setDx] = useState(0);
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const n = photos.length;
  if (n && i > n - 1) setI(n - 1);
  const go = (d: number) => n > 1 && setI((v) => (v + d + n) % n);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); };
    document.addEventListener('keydown', k);
    const ov = document.body.style.overflow; document.body.style.overflow = 'hidden';
    setTimeout(() => closeRef.current?.focus(), 30);
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = ov; prev?.focus?.(); };
  }, [n]);
  const show = (src: string, cls: string) => (render ? render(src, cls) : <Photo id={src} alt={title} className={cls} fallback={(title || '?')[0]} />);
  return (
    <div className="fixed inset-0 z-[65] flex flex-col bg-encre text-creme" role="dialog" aria-modal="true" aria-label={`Photos : ${title}`} data-testid="photo-viewer">
      <div className="flex items-center gap-3 px-3 pt-[max(10px,env(safe-area-inset-top))] pb-2">
        <p className="flex-1 min-w-0 truncate text-[15px] font-semibold">{title}</p>
        {n > 1 && <span className="num text-[13px] text-creme/70" data-testid="viewer-count">{i + 1} / {n}</span>}
        <button ref={closeRef} className="grid h-11 w-11 place-items-center rounded-full bg-creme/10 hover:bg-creme/20" onClick={onClose} aria-label="Fermer" data-testid="viewer-close"><X size={22} /></button>
      </div>
      <div className="relative flex-1 min-h-0 select-none overflow-hidden" style={{ touchAction: 'pan-y' }}
        onTouchStart={(e) => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY, t: Date.now() }; }}
        onTouchMove={(e) => { const s = touch.current; if (!s) return; const t = e.touches[0]; if (Math.abs(t.clientX - s.x) > Math.abs(t.clientY - s.y)) setDx(t.clientX - s.x); }}
        onTouchEnd={() => { const s = touch.current; touch.current = null; if (s && Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); setDx(0); }}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        {n ? (
          <div className="absolute inset-0 flex items-center justify-center px-2 transition-transform duration-150" style={{ transform: `translateX(${dx}px)` }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div key={photos[i]} className="h-full w-full flex items-center justify-center pointer-events-none" data-testid="viewer-photo">{show(photos[i], 'max-h-full max-w-full !object-contain rounded')}</div>
          </div>
        ) : <p className="absolute inset-0 grid place-items-center text-creme/70">Pas de photo pour cet article.</p>}
        {n > 1 && <>
          <button className="absolute left-2 top-1/2 -translate-y-1/2 grid h-11 w-11 place-items-center rounded-full bg-encre/60 hover:bg-encre/80" onClick={() => go(-1)} aria-label="Photo précédente" data-testid="viewer-prev"><ChevronLeft size={24} /></button>
          <button className="absolute right-2 top-1/2 -translate-y-1/2 grid h-11 w-11 place-items-center rounded-full bg-encre/60 hover:bg-encre/80" onClick={() => go(1)} aria-label="Photo suivante" data-testid="viewer-next"><ChevronRight size={24} /></button>
        </>}
      </div>
      {n > 1 && (
        <div className="flex gap-2 overflow-x-auto px-3 py-2" aria-label="Miniatures">
          {photos.map((p, k) => (
            <button key={p + k} onClick={() => setI(k)} aria-label={`Photo ${k + 1}`} aria-current={k === i} className={`shrink-0 rounded overflow-hidden ring-2 ${k === i ? 'ring-or-clair' : 'ring-transparent opacity-70'}`}>{show(p, 'h-14 w-12')}</button>
          ))}
        </div>
      )}
      {(caption || actions) && (
        <div className="px-4 pt-2 pb-[max(14px,env(safe-area-inset-bottom))] space-y-2 border-t border-creme/10">
          {caption}
          {actions && <div className="flex flex-wrap gap-2">{typeof actions === 'function' ? actions(Math.min(i, Math.max(0, n - 1)), setI) : actions}</div>}
        </div>
      )}
    </div>
  );
}
