import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useStore } from '../lib/store';

export default function Welcome() {
  const [, navigate] = useLocation();
  const { settings } = useStore();
  const [show, setShow] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setShow(true), 400);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="min-h-screen bg-[#faf6f1] flex flex-col items-center justify-center px-6 text-center">
      <div className={`transition-all duration-700 ${show ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'}`}>
        <img
          src="/logo-azmiri.png"
          alt="AZMIRI"
          className="w-48 sm:w-56 mx-auto mb-8 drop-shadow-sm"
          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
        />
        <h1 className="font-display text-[42px] sm:text-[52px] text-[#1a365d] leading-none tracking-tight">AZMIRI</h1>
        <div className="mt-3 flex items-center justify-center gap-3 text-[#a8875a]">
          <span className="h-px w-12 bg-[#a8875a]" />
          <span className="text-[10px]">◆</span>
          <span className="h-px w-12 bg-[#a8875a]" />
        </div>
        <p className="mt-4 text-[15px] text-[#a8875a] tracking-wide">Boutique en ligne & Gestion des stocks en temps réel</p>

        <div className="mt-16">
          <p className="text-[#1a365d] text-[18px] font-medium">Bienvenue</p>
          <div className="mt-6 mx-auto w-16 h-16 rounded-full border-2 border-[#a8875a]/40 border-t-[#a8875a] animate-spin" />
          <p className="mt-3 text-[13px] text-[#6B655C]">Chargement…</p>
        </div>

        <button
          onClick={() => navigate('/dashboard')}
          className="mt-12 btn-encre !bg-[#1a365d] px-8"
        >
          Entrer dans le studio
        </button>
      </div>

      <p className="absolute bottom-6 text-[12px] text-[#6B655C]/70">{settings.shopName}</p>
    </div>
  );
}
