import { useEffect, useRef, useState } from 'react';
import { useLocation, Link } from 'wouter';
import QRCode from 'qrcode';
import { Camera, RotateCcw, RotateCw, Trash2, Star, Sparkles, Copy, PenLine, QrCode, ArrowLeft, Send, Tag, Check } from 'lucide-react';
import { useStore, upsert, remove, getState, savePhoto, fileToJpeg, rotateDataUrl, loadPhoto, deletePhoto, updateSettings } from '../lib/store';
import { blankItem, CATEGORY_GROUPS, CATEGORIES, categoryLabel, CONDITIONS, PLATFORMS, MARKETPLACES, Item, eur, eur2, offlinePriceHint, todayISO, uid, nextRef, STATUS_LABEL, ItemStatus, fdate, PlatformId, MarketplaceId, selectedMarketplaces, withSku, generateSku, typicalWeight, locationOptions, WEIGHTS, syncPlatformPrices, sourceLabel } from '../lib/domain';
import { api } from '../lib/listing';
import { Field, Photo, initials, useConfirm, useToast, Modal, PlatformLiveStatus, AzmiriBadge, bordyState, InfoTip, NumInput, copyText } from '../components/ui';
import { sendToBordy } from '../lib/bordySend';
import SellModal from '../components/SellModal';
import { PhotoViewer } from '../components/PhotoViewer';

const SLOTS = ['Devant', 'Dos', 'Étiquette', 'Détail', 'Défaut', 'Autre'];

export default function ItemEditor({ id }: { id: string }) {
  const [, navigate] = useLocation();
  const settings = useStore((s) => s.settings);
  const stored = useStore((s) => s.items.find((i) => i.id === id));
  const allItems = useStore((s) => s.items);
  const [newLoc, setNewLoc] = useState<string | null>(null);
  const isNew = id === 'nouveau';
  const [it, setIt] = useState<Item | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [est, setEst] = useState<{ price: number; low: number; high: number; reason: string } | null>(null);
  const [selling, setSelling] = useState(false);
  const [qr, setQr] = useState('');
  const [labelIdx, setLabelIdx] = useState(2);
  const [copied, setCopied] = useState(false);
  const [viewPhoto, setViewPhoto] = useState<number | null>(null);
  const autoAnalyzed = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm(); const toast = useToast();
  const sendTimer = useRef<number | null>(null);

  useEffect(() => {
    if (isNew) setIt(blankItem(getState().items, settings));
    else if (stored) setIt(structuredClone(stored));
  }, [id, stored?.updatedAt, stored?.status]);

  if (!it) return <div className="carte p-10 text-center"><p className="font-display text-[26px]">Article introuvable</p><Link href="/stock" className="btn-encre mt-4">Retour au stock</Link></div>;
  const set = <K extends keyof Item>(k: K, v: Item[K]) => { setIt((x) => (x ? { ...x, [k]: v } : x)); setDirty(true); };
  const setPlat = (p: PlatformId, patch: any) => {
    const cur = it.platforms[p] || { on: false };
    const next = { ...cur, ...patch }; if (patch.on && !cur.on) { next.since = todayISO(); next.price = next.price || it.price; }
    set('platforms', { ...it.platforms, [p]: next });
  };
  const toggleMarketplace = (id: MarketplaceId, on: boolean) => {
    const next = on
      ? (selectedMarketplaces(it).includes(id) ? selectedMarketplaces(it) : [...selectedMarketplaces(it), id])
      : selectedMarketplaces(it).filter((x) => x !== id);
    set('marketplaces', next);
    const saved = !isNew && !!getState().items.find((x) => x.id === it.id) && it.title.trim();
    if (!saved) return;
    if (sendTimer.current) window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(() => {
      const current = getState().items.find((x) => x.id === it.id);
      const row = withSku({ ...(current || it), ...it, marketplaces: next, bordy: current?.bordy ?? it.bordy, title: it.title.trim(), updatedAt: new Date().toISOString() }, getState().items.filter((x) => x.id !== it.id));
      upsert('items', row);
    }, 700);
  };
  const hint = offlinePriceHint(it, settings);
  const bordy = stored?.bordy ?? it.bordy;
  const locations = locationOptions(allItems, settings);
  const margin = it.price - it.buyPrice; const marginPct = it.price ? (margin / it.price) * 100 : 0;

  const downscale = async (photoId: string, maxSide = 900, quality = 0.72) => {
    const src = await loadPhoto(photoId);
    if (!src) return '';
    const blob = await (await fetch(src)).blob();
    return fileToJpeg(blob, maxSide, quality);
  };

  const analyzePhotos = async (photoIds?: string[], preferredLabel?: number) => {
    const ids = photoIds || it.photos;
    if (!ids.length) { toast('Ajoute d’abord une ou plusieurs photos, dont une photo d’étiquette si tu en as une.', 'warn'); return; }
    setBusy('analyze');
    try {
      const images: { data: string; role: string }[] = [];
      const li = preferredLabel ?? (ids[labelIdx] ? labelIdx : 0);
      for (let i = 0; i < ids.length; i++) {
        const data = await downscale(ids[i]);
        if (!data) continue;
        images.push({ data, role: i === li ? 'label' : 'photo' });
      }
      const fiche = await api<any>('/api/ai?action=analyze', { images });
      setIt((x) => x ? {
        ...x,
        title: fiche.title || x.title,
        brand: fiche.brand || x.brand,
        category: fiche.category || x.category,
        size: fiche.size || x.size,
        color: fiche.color || x.color,
        material: fiche.material || x.material,
        condition: fiche.condition || x.condition,
        details: fiche.details || x.details,
        description: fiche.description || x.description,
        price: fiche.price || x.price,
        floorPrice: fiche.floorPrice || x.floorPrice,
        weight: fiche.weight || x.weight || typicalWeight(fiche.category || x.category, fiche.title || x.title),
      } : x);
      setDirty(true);
      toast('Fiche remplie à partir des photos. Vérifie et corrige si besoin.');
    } catch (e: any) { toast(e.message || 'Analyse impossible.', 'warn'); }
    setBusy('');
  };

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy('photo');
    try {
      const ids: string[] = [];
      for (const f of Array.from(files).slice(0, 6 - it.photos.length)) ids.push(await savePhoto(await fileToJpeg(f)));
      const next = [...it.photos, ...ids];
      set('photos', next);
      if (it.photos.length <= 2 && next.length > 2) setLabelIdx(2);
      if (!it.title.trim() && !autoAnalyzed.current) {
        autoAnalyzed.current = true;
        setBusy('');
        if (fileRef.current) fileRef.current.value = '';
        await analyzePhotos(next, next.length > 2 ? 2 : 0);
        return;
      }
    } catch { toast('Cette photo n’a pas pu être lue.', 'warn'); }
    setBusy(''); if (fileRef.current) fileRef.current.value = '';
  };
  const rotate = async (idx: number, dir: 1 | -1) => {
    const src = await loadPhoto(it.photos[idx]); if (!src) return;
    const nid = await savePhoto(await rotateDataUrl(src, dir));
    const photos = [...it.photos]; photos[idx] = nid; set('photos', photos);
  };
  const dropPhoto = (idx: number) => set('photos', it.photos.filter((_, i) => i !== idx));
  const makeMain = (idx: number) => set('photos', [it.photos[idx], ...it.photos.filter((_, i) => i !== idx)]);

  const save = (go = true) => {
    if (sendTimer.current) window.clearTimeout(sendTimer.current);
    if (!it.title.trim()) { toast('Donne un nom à l’article.', 'warn'); return false; }
    const prev = getState().items.find((x) => x.id === it.id);
    let history = it.priceHistory;
    let platforms = it.platforms;
    if (!prev || prev.price !== it.price) {
      history = [...history, { date: todayISO(), price: it.price }];
      platforms = syncPlatformPrices(platforms, it.price, prev?.price);
    }
    const marketplaces = selectedMarketplaces(it);
    const anyOn = PLATFORMS.some((p) => it.platforms[p.id]?.on);
    let status: ItemStatus = it.status;
    if (status !== 'vendu' && status !== 'reserve' && status !== 'brouillon') status = anyOn ? 'en_ligne' : 'stock';
    // photos supprimées : nettoyage
    prev?.photos.filter((p) => !it.photos.includes(p)).forEach((p) => deletePhoto(p));
    const weight = it.weight || typicalWeight(it.category, it.title);
    const row = withSku({ ...it, weight, marketplaces, platforms, status, priceHistory: history, title: it.title.trim(), bordy: prev?.bordy ?? it.bordy, updatedAt: new Date().toISOString() }, getState().items.filter((x) => x.id !== it.id));
    upsert('items', row); setDirty(false);
    if (row.location && !locationOptions([], settings).includes(row.location)) updateSettings({ locations: [...(settings.locations || []), row.location] });
    toast(prev ? 'Fiche enregistrée.' : `Article ${row.ref} ajouté au stock.`);
    if (go) navigate(isNew ? '/article/' + row.id : '/stock');
    return true;
  };
  const sendAzmiri = () => {
    if (sendTimer.current) window.clearTimeout(sendTimer.current);
    if (!it.title.trim()) { toast('Donne un nom à l’article.', 'warn'); return; }
    const known = getState().items.some((x) => x.id === it.id);
    if (dirty || !known) { if (!save(false)) return; }
    void sendToBordy(it.id, known ? 'fiche.updated' : 'fiche.created', { explicit: true });
    if (isNew) navigate('/article/' + it.id);
  };
  const del = async () => {
    if (!(await confirm({ title: 'Supprimer cet article ?', message: `${it.ref} · ${it.title} sera retiré du stock. Les ventes déjà enregistrées restent dans la comptabilité.`, confirm: 'Supprimer', danger: true }))) return;
    it.photos.forEach((p) => deletePhoto(p)); remove('items', it.id); toast('Article supprimé.'); navigate('/stock');
  };
  const duplicate = () => {
    const items = getState().items; const copy: Item = { ...structuredClone(it), id: uid(), ref: nextRef(items), photos: [], status: 'stock', platforms: {}, marketplaces: [], priceHistory: [], views: 0, favorites: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), bordy: undefined };
    copy.sku = generateSku(copy, items.map((x) => x.sku));
    upsert('items', copy); toast(`Copie créée : ${copy.ref} (sans photos).`); navigate('/article/' + copy.id);
  };
  const estimate = async () => {
    setBusy('price'); setEst(null);
    try { setEst(await api('/api/ai?action=price', { item: it })); }
    catch (e: any) { if (hint) setEst({ ...hint, reason: `${settings.assistantName} n'est pas connectée : repère calculé sur l'appareil (prix d'achat × état, marge minimale de ${settings.minMarginPct} % respectée).` }); else toast(e.message, 'warn'); }
    setBusy('');
  };
  const showQr = async () => setQr(await QRCode.toDataURL(`${it.ref} | ${it.title} | ${it.size || ''} | ${eur(it.price)}`, { margin: 1, width: 360, color: { dark: '#1B1A17', light: '#FFFFFF' } }));

  return (
    <div className="space-y-5 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <button onClick={() => navigate('/stock')} className="text-[13px] font-semibold text-gris hover:text-encre flex items-center gap-1 min-h-[44px] pr-3 -mt-2 mb-0"><ArrowLeft size={14} /> Stock</button>
          <p className="surtitre num">{it.ref}{!isNew && ' · ' + STATUS_LABEL[it.status]}</p>
          <h1 className="titre-page mt-2">{isNew ? 'Nouvel article' : it.title || 'Sans titre'}</h1>
        </div>
        {!isNew && (
          <div className="flex flex-wrap gap-2">
            <button className="btn-ligne btn-sm" onClick={() => { if (dirty) save(false); navigate('/annonces/' + it.id); }} data-testid="item-ads"><PenLine size={15} /> Annonces</button>
            {it.status !== 'vendu' && <button className="btn-ligne btn-sm" onClick={() => { if (!dirty || save(false)) setSelling(true); }} data-testid="item-sell">Vendu</button>}
            <button className="btn-ligne btn-sm" onClick={showQr} aria-label="Étiquette QR"><QrCode size={15} /> Étiquette</button>
            <button className="btn-ligne btn-sm" onClick={duplicate}><Copy size={15} /> Dupliquer</button>
            <button className="btn-danger btn-sm" onClick={del} data-testid="item-delete"><Trash2 size={15} /> Supprimer</button>
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-[1.1fr_1fr] gap-4 items-start">
        <div className="space-y-4">
          <section className="carte p-5">
            <div className="flex items-center justify-between"><h2 className="text-[16px] font-semibold">Photos</h2><span className="text-[13px] text-gris num">{it.photos.length} / 6</span></div>
            <p className="text-[13px] text-gris mt-1">Photos gardées telles quelles (orientation corrigée). La première sert de couverture. Ajoute aussi une photo de l’étiquette, puis lance le remplissage automatique.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="btn-encre btn-sm" type="button" onClick={() => analyzePhotos()} disabled={busy === 'analyze' || !it.photos.length} data-testid="analyze-photos">
                <Sparkles size={15} /> {busy === 'analyze' ? 'Lecture des photos…' : 'Remplir la fiche depuis les photos'}
              </button>
            </div>
            <ul className="mt-4 grid grid-cols-3 gap-2">
              {it.photos.map((p, idx) => (
                <li key={p} className="relative">
                  <button type="button" className="block w-full" onClick={() => setViewPhoto(idx)} aria-label={`Agrandir la photo ${idx + 1}`} data-testid={`photo-open-${idx}`}>
                    <Photo id={p} alt={`Photo ${idx + 1}`} className="aspect-square w-full rounded" />
                  </button>
                  <span className="absolute left-1 top-1 pastille bg-papier/90 text-encre">{idx === 0 ? 'Couverture' : labelIdx === idx ? 'Étiquette' : SLOTS[idx] || 'Photo'}</span>
                  {/* iPhone : un seul bouton sur la vignette, les autres réglages sont dans la photo agrandie. */}
                  <button className="sm:hidden absolute right-1 bottom-1 h-9 w-9 grid place-items-center rounded bg-papier/95 shadow text-terre" aria-label="Retirer la photo" onClick={() => dropPhoto(idx)}><Trash2 size={16} /></button>
                  <div className="hidden sm:flex absolute inset-x-1 bottom-1 justify-between gap-1">
                    <button className="h-9 w-9 grid place-items-center rounded bg-papier/95 shadow" aria-label="Tourner à gauche" onClick={() => rotate(idx, -1)}><RotateCcw size={16} /></button>
                    <button className={`h-9 w-9 grid place-items-center rounded shadow ${labelIdx === idx ? 'bg-or text-white' : 'bg-papier/95'}`} aria-label="Photo d’étiquette" title="Photo d’étiquette" onClick={() => setLabelIdx(idx)}><Tag size={16} /></button>
                    {idx > 0 && <button className="h-9 w-9 grid place-items-center rounded bg-papier/95 shadow" aria-label="Mettre en couverture" onClick={() => makeMain(idx)}><Star size={16} /></button>}
                    <button className="h-9 w-9 grid place-items-center rounded bg-papier/95 shadow" aria-label="Tourner à droite" onClick={() => rotate(idx, 1)}><RotateCw size={16} /></button>
                    <button className="h-9 w-9 grid place-items-center rounded bg-papier/95 shadow text-terre" aria-label="Retirer la photo" onClick={() => dropPhoto(idx)}><Trash2 size={16} /></button>
                  </div>
                </li>
              ))}
              {it.photos.length < 6 && (
                <li>
                  <button className="aspect-square w-full rounded border border-dashed border-or/60 bg-or-clair/25 text-or-fonce flex flex-col items-center justify-center gap-1.5 text-[13px] font-semibold hover:bg-or-clair/50" onClick={() => fileRef.current?.click()} disabled={busy === 'photo'} data-testid="add-photo">
                    <Camera size={22} strokeWidth={1.6} />{busy === 'photo' ? 'Lecture…' : SLOTS[it.photos.length]}
                  </button>
                </li>
              )}
            </ul>
            {viewPhoto !== null && it.photos.length > 0 && (
              <PhotoViewer photos={it.photos} start={viewPhoto} title={it.title || 'Photos'} onClose={() => setViewPhoto(null)}
                caption={<p className="text-[13px] text-creme/70">La première photo sert de couverture.</p>}
                actions={(k, setK) => <>
                  <button className="btn-sm btn border border-creme/30 text-creme" onClick={() => rotate(k, -1)} aria-label="Tourner à gauche"><RotateCcw size={15} /></button>
                  <button className="btn-sm btn border border-creme/30 text-creme" onClick={() => rotate(k, 1)} aria-label="Tourner à droite"><RotateCw size={15} /></button>
                  <button className={`btn-sm btn border border-creme/30 ${labelIdx === k ? 'bg-or text-white' : 'text-creme'}`} onClick={() => setLabelIdx(k)}><Tag size={15} /> Étiquette</button>
                  {k > 0 && <button className="btn-sm btn border border-creme/30 text-creme" onClick={() => { makeMain(k); setK(0); }}><Star size={15} /> Couverture</button>}
                  <button className="btn-sm btn border border-terre/60 text-[#F0B38F]" onClick={() => { dropPhoto(k); if (it.photos.length <= 1) setViewPhoto(null); }}><Trash2 size={15} /> Retirer</button>
                </>} />
            )}
            <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => addPhotos(e.target.files)} data-testid="photo-input" aria-label="Ajouter des photos" />
          </section>

          <section className="carte p-5 space-y-3">
            <h2 className="text-[16px] font-semibold">Description</h2>
            <Field label="Nom de l'article" info="Titre de l'annonce : type d'article, marque, taille."><input className="champ" value={it.title} onChange={(e) => set('title', e.target.value)} placeholder="Ex. Veste en jean Trucker" data-testid="item-title" maxLength={90} /></Field>
            <Field label="Description" info="Texte publié sur les plateformes." hint="Courte, quelques lignes. Se termine par « Lot possible, prix dégressif. ».">
              <textarea className="champ min-h-[96px]" value={it.description} onChange={(e) => set('description', e.target.value)} data-testid="item-description" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Marque" info="Telle qu'écrite sur l'étiquette. Laisse vide si inconnue."><input className="champ" value={it.brand} onChange={(e) => set('brand', e.target.value)} data-testid="item-brand" /></Field>
              <Field label="Taille" info="Taille indiquée sur l'étiquette."><input className="champ" value={it.size} onChange={(e) => set('size', e.target.value)} placeholder="M, 42, 8 ans…" /></Field>
              <Field label="Catégorie" info="Sert au classement et au code SKU.">
                <div className="mb-2 rounded-md border-2 border-or/70 bg-or-clair/40 p-2" data-testid="vehicle-quick">
                  <p className="mb-1.5 text-[12px] font-semibold text-or-fonce">🚗 🏍️ 🛵 Véhicules — touche directement :</p>
                  <div className="flex flex-wrap gap-1.5">
                    {['Voitures', 'Motos', 'Scooters', 'Utilitaires'].map((c) => (
                      <button key={c} type="button" onClick={() => set('category', c)} className={'min-h-[40px] rounded-full border px-3 text-[14px] font-semibold ' + (it.category === c ? 'border-encre bg-encre text-creme' : 'border-trait bg-white')}>{categoryLabel(c)}</button>
                    ))}
                  </div>
                </div>
                <select className="champ" value={it.category} onChange={(e) => set('category', e.target.value)} data-testid="item-category">
                  <option value="">Choisir…</option>{CATEGORY_GROUPS.map((g) => <optgroup key={g.group} label={g.group}>{g.items.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}{g.group.startsWith('🚗') && it.category && !CATEGORIES.includes(it.category) ? <option value={it.category}>{it.category}</option> : null}</optgroup>)}
                </select>
              </Field>
              <Field label="État" info="Peu porté : porté 2 à 3 fois ou une dizaine de fois. Comme neuf : aucune trace d'usure.">
                <select className="champ" value={it.condition} onChange={(e) => set('condition', e.target.value)} data-testid="item-condition">
                  <option value="">Choisir l'état…</option>{CONDITIONS.map((c) => <option key={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Couleur" info="Couleur principale visible."><input className="champ" value={it.color} onChange={(e) => set('color', e.target.value)} /></Field>
              <Field label="Matière" info="Composition lue sur l'étiquette, ex. 98 % coton."><input className="champ" value={it.material} onChange={(e) => set('material', e.target.value)} /></Field>
            </div>
            <Field label="Détails vérifiés" info="Seulement ce qui est vrai et visible : défauts, accessoires fournis, mesures."><textarea className="champ min-h-[140px] !text-[16px] leading-relaxed text-encre" value={it.details} onChange={(e) => set('details', e.target.value)} placeholder="Ex. petite tache sur la manche, ceinture fournie, longueur 70 cm" data-testid="item-details" /></Field>
          </section>
        </div>

        <div className="space-y-4">
          <section className="carte p-5 space-y-3">
            <h2 className="text-[16px] font-semibold">Prix et marge</h2>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Achat (€)" info="Ce que tu as payé l'article."><NumInput value={it.buyPrice || 0} onChange={(n) => set('buyPrice', n)} data-testid="item-buy" /></Field>
              <Field label="Prix affiché (€)" info="Prix de vente publié sur les plateformes."><NumInput value={it.price || 0} onChange={(n) => set('price', n)} data-testid="item-price" /></Field>
              <Field label="Plancher (€)" info="Prix minimum accepté en négociation."><NumInput value={it.floorPrice || 0} onChange={(n) => set('floorPrice', n)} /></Field>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px]">
              <span>Marge : <strong className={`num ${margin < 0 ? 'text-terre' : marginPct < settings.minMarginPct ? 'text-or-fonce' : 'text-sauge'}`}>{eur2(margin)} ({Math.round(marginPct)} %)</strong></span>
              {hint && <span className="text-gris">Repère : <span className="num">{eur(hint.low)} – {eur(hint.high)}</span></span>}
            </div>
            {it.price > 0 && it.price < it.buyPrice && <p className="text-[13px] text-terre">Prix inférieur au prix d'achat.</p>}
            {it.price > 0 && it.price >= it.buyPrice && marginPct < settings.minMarginPct && <p className="text-[13px] text-or-fonce">Sous ta marge minimale de {settings.minMarginPct} %.</p>}
            <div className="flex flex-wrap gap-2">
              <button className="btn-doux btn-sm" onClick={estimate} disabled={busy === 'price'} data-testid="estimate"><Sparkles size={15} /> {busy === 'price' ? 'Estimation…' : `Estimer avec ${settings.assistantName}`}</button>
              {hint && !it.price && <button className="btn-ligne btn-sm num" onClick={() => set('price', hint.price)}>Utiliser {eur(hint.price)}</button>}
            </div>
            {est && (
              <div className="rounded-md bg-creme p-3 text-[14px]" data-testid="estimate-result">
                <p><strong className="num">{eur(est.price)}</strong> <span className="text-gris num">({eur(est.low)} – {eur(est.high)})</span></p>
                <p className="text-gris mt-1">{est.reason}</p>
                <button className="btn-ligne btn-sm mt-2" onClick={() => { set('price', est.price); setEst(null); }}>Appliquer ce prix</button>
              </div>
            )}
            {it.priceHistory.length > 1 && <p className="text-[13px] text-gris">Historique : {it.priceHistory.map((h) => `${fdate(h.date)} ${eur(h.price)}`).join(' → ')}</p>}
          </section>

          <section className="carte p-5">
            <h2 className="text-[16px] font-semibold">Plateformes</h2>
            <p className="text-[13px] text-gris mt-1">Coche Vinted, Leboncoin ou eBay, puis appuie sur « Envoyer à Bordy ». L’indicateur passe à « En attente », puis « En ligne » ou « Pas en ligne ».</p>
            <ul className="mt-3 space-y-2">
              {MARKETPLACES.map((p) => {
                const on = selectedMarketplaces(it).includes(p.id);
                return (
                  <li key={p.id} className={`rounded-md border p-3 ${on ? 'border-transparent bg-white shadow-carte' : 'border-trait'}`}>
                    <label className="flex items-center gap-3 min-h-[36px]">
                      <input type="checkbox" className="h-5 w-5 accent-[#1B1A17]" checked={on} onChange={(e) => toggleMarketplace(p.id, e.target.checked)} data-testid={`plat-${p.id}`} />
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
                      <span className="flex-1 font-medium">{p.label}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 pt-3 border-t border-trait">
              <p className="text-[13px] text-gris mb-2">Vitrine MiMo (boutique en ligne), à activer toi-même.</p>
              {(() => {
                const v = it.platforms.vitrine || { on: false };
                const p = PLATFORMS.find((x) => x.id === 'vitrine')!;
                return (
                  <label className={`flex items-center gap-3 min-h-[36px] rounded-md border p-3 ${v.on ? 'border-transparent bg-white shadow-carte' : 'border-trait'}`}>
                    <input type="checkbox" className="h-5 w-5 accent-[#1B1A17]" checked={!!v.on} onChange={(e) => setPlat('vitrine', { on: e.target.checked })} data-testid="plat-vitrine" />
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
                    <span className="flex-1 font-medium">{p.label}</span>
                    {v.on && v.since && <span className="text-[12px] text-gris num">depuis le {fdate(v.since)}</span>}
                  </label>
                );
              })()}
            </div>
          </section>


          <section className="carte p-5 space-y-3">
            <h2 className="text-[16px] font-semibold">Logistique</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Emplacement" info="Où l'article est rangé. Choisis dans la liste ou ajoute un nouvel emplacement.">
                {newLoc === null ? (
                  <select className="champ" value={it.location} onChange={(e) => { if (e.target.value === '__new__') setNewLoc(''); else set('location', e.target.value); }} data-testid="item-location">
                    <option value="">Choisir…</option>
                    {locations.map((l) => <option key={l} value={l}>{l}</option>)}
                    <option value="__new__">+ Nouvel emplacement…</option>
                  </select>
                ) : (
                  <div className="flex gap-1.5">
                    <input className="champ" autoFocus value={newLoc} onChange={(e) => setNewLoc(e.target.value)} placeholder="Ex. Carton C1" maxLength={40} data-testid="item-location-new"
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const v = newLoc.trim(); if (v) { set('location', v); updateSettings({ locations: [...(settings.locations || []), v] }); } setNewLoc(null); } if (e.key === 'Escape') setNewLoc(null); }} />
                    <button type="button" className="btn-encre btn-sm shrink-0" data-testid="item-location-add" onClick={() => { const v = (newLoc || '').trim(); if (v) { set('location', v); if (!locations.includes(v)) updateSettings({ locations: [...(settings.locations || []), v] }); } setNewLoc(null); }}>OK</button>
                  </div>
                )}
              </Field>
              <Field label="Poids du colis" info="Rempli automatiquement par l'IA (estimation d'envoi selon le type d'article). Modifiable."><select className="champ" value={it.weight} onChange={(e) => set('weight', e.target.value)} data-testid="item-weight"><option value="">—</option>{WEIGHTS.map((w) => <option key={w}>{w}</option>)}</select></Field>
              <Field label="Date d'achat" info="Date à laquelle tu as acheté l'article."><input className="champ" type="date" value={it.buyDate} onChange={(e) => set('buyDate', e.target.value)} /></Field>
              <Field label="Code SKU" info="Généré automatiquement, unique pour chaque article.">
                <div className="flex gap-1.5">
                  <input className="champ num bg-creme/60 text-[14px]" value={it.sku || ''} readOnly placeholder="Attribué à l'enregistrement" data-testid="item-sku" />
                  {it.sku && <button type="button" className="btn-ligne btn-sm shrink-0 px-2.5" aria-label="Copier le code SKU" title="Copier" onClick={async (e) => { e.preventDefault(); if (await copyText(it.sku)) { setCopied(true); toast('Code SKU copié.'); setTimeout(() => setCopied(false), 1500); } else toast('Copie impossible.', 'warn'); }}>{copied ? <Check size={15} /> : <Copy size={15} />}</button>}
                </div>
              </Field>
              <Field label="Statut" className="col-span-2" info="Mis à jour automatiquement à l'enregistrement selon les plateformes.">
                <select className="champ" value={it.status} onChange={(e) => set('status', e.target.value as ItemStatus)}>
                  {(['brouillon', 'stock', 'en_ligne', 'reserve', 'vendu'] as ItemStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              </Field>
            </div>
          </section>
        </div>
      </div>

      <section className="carte p-5 space-y-3" data-testid="azmiri-section">
        <h2 className="text-[16px] font-semibold">Bordy<InfoTip text="Bordy publie la fiche sur les plateformes cochées. « Envoyé » veut dire que le serveur a bien transmis la fiche. « Reçu par Bordy ✓ » arrive ensuite, quand Bordy confirme. « Échec – réessayer » : touche la pastille ou le bouton pour renvoyer." /></h2>
        <p className="text-[13px] text-gris">Enregistre la fiche, coche au moins une plateforme, puis envoie-la à Bordy. Rien n’est confirmé tant que l’envoi n’est pas vraiment parti.</p>
        <div className="flex flex-wrap items-center gap-2">
          {bordy?.status ? <AzmiriBadge item={{ ...it, bordy }} withTime testId="azmiri-status" onRetry={sendAzmiri} /> : !it.source ? <span className="text-[13px] text-gris">Pas encore envoyé.</span> : <span className="pastille bg-or-clair text-or-fonce" data-testid="item-source">{sourceLabel(it.source)}{it.externalKey ? ' · ' + it.externalKey : ''}</span>}
          <button className="btn-encre min-h-[52px] w-full px-5 text-[16px]" type="button" disabled={!it.title.trim() || bordyState(bordy) === 'sending'} onClick={sendAzmiri} data-testid="send-azmiri">
            <Send size={20} /> {bordyState(bordy) === 'error' ? 'Réessayer l’envoi à Bordy' : bordy?.status ? 'Renvoyer à Bordy' : 'Envoyer à Bordy'}
          </button>
        </div>
        {bordy?.status === 'error' && <p className="text-[13px] text-terre" data-testid="azmiri-error">{bordy.error}{bordy.nextRetryAt ? ` Nouvel essai automatique vers ${new Date(bordy.nextRetryAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.` : ''}</p>}
        <PlatformLiveStatus item={{ ...it, bordy }} />
      </section>

      <div className="fixed bottom-0 inset-x-0 lg:left-[248px] z-20 border-t border-trait bg-papier/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto max-w-[1180px] px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <p className="text-[13px] text-gris">{dirty ? 'Modifications non enregistrées' : isNew ? 'Nouvelle fiche' : 'À jour'}</p>
          <div className="flex gap-2"><button className="btn-ligne" onClick={() => navigate('/stock')}>Annuler</button><button className="btn-encre" onClick={() => save()} data-testid="item-save">Enregistrer</button></div>
        </div>
      </div>
      {selling && <SellModal item={getState().items.find((x) => x.id === it.id) || it} onClose={() => setSelling(false)} />}
      <Modal open={!!qr} onClose={() => setQr('')} title="Étiquette de stock" footer={<button className="btn-encre" onClick={() => window.print()}>Imprimer</button>}>
        <div className="flex items-center gap-4"><img src={qr} alt={`QR code ${it.ref}`} className="h-40 w-40" /><div><p className="font-display text-[28px] leading-none num">{it.ref}</p><p className="mt-2 font-medium">{it.title}</p><p className="text-gris">{[it.brand, it.size].filter(Boolean).join(' · ')}</p><p className="mt-2 text-[18px] font-semibold num">{eur(it.price)}</p>{it.location && <p className="text-[13px] text-gris">{it.location}</p>}</div></div>
      </Modal>
    </div>
  );
}
