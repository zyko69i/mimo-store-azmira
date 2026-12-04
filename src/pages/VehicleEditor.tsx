import { useState } from 'react';
import { useLocation } from 'wouter';
import { useStore, upsert, getState } from '../lib/store';
import { blankItem, uid, nextRef, todayISO, Item } from '../lib/domain';
import { Field, useToast } from '../components/ui';

export default function VehicleEditor() {
  const [, navigate] = useLocation();
  const { settings } = useStore();
  const toast = useToast();
  const [it, setIt] = useState<Item>(() => {
    const base = blankItem(getState().items, settings);
    return { ...base, category: 'Pièces auto', title: '', gender: '' };
  });

  const set = (k: keyof Item, v: any) => setIt((x) => ({ ...x, [k]: v }));

  const save = () => {
    if (!it.title.trim()) { toast('Donne un nom au véhicule / pièce.', 'warn'); return; }
    const row = { ...it, title: it.title.trim(), status: 'stock' as const, updatedAt: new Date().toISOString() };
    upsert('items', row);
    toast(`Véhicule ${row.ref} ajouté.`);
    navigate('/stock');
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div>
        <button onClick={() => navigate('/stock')} className="text-[13px] text-gris hover:text-encre mb-2">← Stock</button>
        <h1 className="titre-page">Nouveau véhicule / pièce</h1>
        <p className="text-gris mt-1 text-[14px]">Formulaire dédié (kilométrage, année, etc.). Les catégories Auto & moto sont pré-sélectionnables.</p>
      </div>

      <section className="carte p-5 space-y-3">
        <Field label="Nom / modèle"><input className="champ" value={it.title} onChange={(e) => set('title', e.target.value)} placeholder="Ex. Peugeot 206 1.4" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Marque"><input className="champ" value={it.brand} onChange={(e) => set('brand', e.target.value)} /></Field>
          <Field label="Catégorie">
            <select className="champ" value={it.category} onChange={(e) => set('category', e.target.value)}>
              <option>Pièces auto</option>
              <option>Pièces scooter / moto</option>
              <option>Outils voiture</option>
              <option>Équipement moto</option>
              <option>Autre</option>
            </select>
          </Field>
          <Field label="Année"><input className="champ" value={it.details} onChange={(e) => set('details', e.target.value)} placeholder="Ex. 2008" /></Field>
          <Field label="Kilométrage"><input className="champ" value={it.sku} onChange={(e) => set('sku', e.target.value)} placeholder="Ex. 145 000 km" /></Field>
        </div>
        <Field label="Prix d'achat (€)"><input className="champ num" type="number" value={it.buyPrice} onChange={(e) => set('buyPrice', e.target.value === '' ? 0 : Number(e.target.value))} /></Field>
        <Field label="Prix de vente (€)"><input className="champ num" type="number" value={it.price || ''} onChange={(e) => set('price', +e.target.value)} /></Field>
        <Field label="Description"><textarea className="champ min-h-[80px]" value={it.description} onChange={(e) => set('description', e.target.value)} /></Field>
      </section>

      <div className="flex gap-2">
        <button className="btn-encre" onClick={save}>Enregistrer dans le stock</button>
        <button className="btn-ligne" onClick={() => navigate('/stock')}>Annuler</button>
      </div>
    </div>
  );
}
