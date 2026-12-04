import { useState } from 'react';
import { useLocation } from 'wouter';
import { useStore, upsert, getState } from '../lib/store';
import { blankItem, todayISO, Item, CATEGORY_GROUPS } from '../lib/domain';
import { Field, useToast } from '../components/ui';

const VEHICLE_CATS = CATEGORY_GROUPS.find((g) => g.group === 'Auto & moto')?.items || ['Pièces auto'];
const CONDITIONS = ['Neuf', 'Très bon état', 'Bon état', 'Usé', 'À réparer', 'Pour pièces'];

export default function VehicleEditor() {
  const [, navigate] = useLocation();
  const { settings } = useStore();
  const toast = useToast();

  const [form, setForm] = useState({
    title: '',
    brand: '',
    category: 'Pièces auto',
    year: '',
    mileage: '',
    fuel: '',
    transmission: '',
    color: '',
    condition: 'Bon état',
    location: '',
    buyPrice: 0,
    price: 0,
    floorPrice: 0,
    details: '',
  });

  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const save = () => {
    if (!form.title.trim()) { toast('Donne un nom au véhicule ou à la pièce.', 'warn'); return; }

    const base = blankItem(getState().items, settings);
    const structuredDetails = [
      form.year && `Année : ${form.year}`,
      form.mileage && `Kilométrage : ${form.mileage}`,
      form.fuel && `Carburant : ${form.fuel}`,
      form.transmission && `Boîte : ${form.transmission}`,
      form.color && `Couleur : ${form.color}`,
      form.details && form.details,
    ].filter(Boolean).join('\n');

    const row: Item = {
      ...base,
      title: form.title.trim(),
      brand: form.brand.trim(),
      category: form.category,
      condition: form.condition,
      color: form.color,
      location: form.location,
      buyPrice: Number(form.buyPrice) || 0,
      price: Number(form.price) || 0,
      floorPrice: Number(form.floorPrice) || 0,
      details: structuredDetails,
      description: structuredDetails,
      status: 'stock',
      buyDate: todayISO(),
      updatedAt: new Date().toISOString(),
    };

    upsert('items', row);
    toast(`Véhicule / pièce ${row.ref} ajouté au stock.`);
    navigate('/stock');
  };

  return (
    <div className="space-y-5 max-w-2xl pb-20">
      <div>
        <button onClick={() => navigate('/stock')} className="text-[13px] font-semibold text-gris hover:text-encre flex items-center gap-1 mb-2">← Stock</button>
        <h1 className="titre-page">Nouveau véhicule / pièce</h1>
        <p className="text-gris mt-1 text-[14px]">Formulaire optimisé pour l’auto et la moto. Les infos techniques sont enregistrées proprement dans la fiche.</p>
      </div>

      <section className="carte p-5 space-y-4">
        <Field label="Nom / modèle *">
          <input className="champ" value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Ex. Peugeot 206 1.4 HDi, Phare avant, Jante 15" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Marque">
            <input className="champ" value={form.brand} onChange={(e) => set('brand', e.target.value)} placeholder="Peugeot, Renault, Bosch…" />
          </Field>
          <Field label="Catégorie">
            <select className="champ" value={form.category} onChange={(e) => set('category', e.target.value)}>
              {VEHICLE_CATS.map((c) => <option key={c}>{c}</option>)}
              <option>Autre</option>
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Année">
            <input className="champ" type="number" min="1950" max="2030" value={form.year} onChange={(e) => set('year', e.target.value)} placeholder="2008" />
          </Field>
          <Field label="Kilométrage">
            <input className="champ" value={form.mileage} onChange={(e) => set('mileage', e.target.value)} placeholder="145 000 km" />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Carburant">
            <select className="champ" value={form.fuel} onChange={(e) => set('fuel', e.target.value)}>
              <option value="">—</option>
              <option>Essence</option>
              <option>Diesel</option>
              <option>Hybride</option>
              <option>Électrique</option>
              <option>GPL</option>
              <option>Autre</option>
            </select>
          </Field>
          <Field label="Boîte de vitesses">
            <select className="champ" value={form.transmission} onChange={(e) => set('transmission', e.target.value)}>
              <option value="">—</option>
              <option>Manuelle</option>
              <option>Automatique</option>
              <option>Autre</option>
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Couleur">
            <input className="champ" value={form.color} onChange={(e) => set('color', e.target.value)} placeholder="Gris, Noir, Rouge…" />
          </Field>
          <Field label="État">
            <select className="champ" value={form.condition} onChange={(e) => set('condition', e.target.value)}>
              {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
        </div>

        <Field label="Emplacement">
          <input className="champ" value={form.location} onChange={(e) => set('location', e.target.value)} placeholder="Garage, carton pièces, étagère…" />
        </Field>

        <div className="grid grid-cols-3 gap-3">
          <Field label="Prix d'achat (€)">
            <input className="champ num" type="number" min="0" step="0.5" value={form.buyPrice} onChange={(e) => set('buyPrice', e.target.value === '' ? 0 : Number(e.target.value))} placeholder="0" />
          </Field>
          <Field label="Prix de vente (€)">
            <input className="champ num" type="number" min="0" step="0.5" value={form.price || ''} onChange={(e) => set('price', +e.target.value)} />
          </Field>
          <Field label="Prix plancher (€)">
            <input className="champ num" type="number" min="0" step="0.5" value={form.floorPrice || ''} onChange={(e) => set('floorPrice', +e.target.value)} />
          </Field>
        </div>

        <Field label="Détails / remarques" hint="Défauts, équipements, référence pièce, etc.">
          <textarea className="champ min-h-[90px]" value={form.details} onChange={(e) => set('details', e.target.value)} placeholder="Ex. Contrôle technique OK, quelques rayures, pièce d'origine…" />
        </Field>
      </section>

      <div className="fixed bottom-0 left-0 right-0 lg:left-[248px] bg-papier/95 backdrop-blur border-t border-trait p-4 flex flex-wrap gap-2 justify-end z-20">
        <button className="btn-ligne" onClick={() => navigate('/stock')}>Annuler</button>
        <button className="btn-encre" onClick={save}>Enregistrer dans le stock</button>
      </div>
    </div>
  );
}
