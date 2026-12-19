import React from 'react';
import {
  Tag,
  ShoppingCart,
  BarChart3,
  Store,
  PlusCircle,
  Sparkles,
  Flame,
  MessageCircle,
} from 'lucide-react';
import { SITE_CONFIG } from '../config/siteConfig';

export default function Navbar({
  activeTab,
  setActiveTab,
  onOpenProductModal,
  onOpenQuoteModal,
  basketCount,
  vipInviteUrl,
}) {
  const isVitrine = activeTab === 'vitrine';

  return (
    <header className="bg-[#0B1220] text-white border-b border-slate-800 sticky top-0 z-30 shadow-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16 gap-3">
          {/* Logo Tipográfica PreçoSmart */}
          <button
            type="button"
            className="flex items-center gap-2.5 text-left shrink-0"
            onClick={() => setActiveTab('vitrine')}
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#FF7A00] to-amber-400 flex items-center justify-center text-[#0B1220] shadow-md shadow-orange-500/25">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <span className="text-lg font-extrabold tracking-tight text-white">
                Preço<span className="text-[#FF7A00]">Smart</span>
              </span>
              <span className="hidden lg:inline-block ml-2 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-orange-300 border border-orange-400/30">
                {SITE_CONFIG.brandTagline}
              </span>
            </div>
          </button>

          {/* Abas de Navegação */}
          <nav aria-label="Navegação Principal" className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('vitrine')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-all ${
                activeTab === 'vitrine'
                  ? 'bg-[#FF7A00] text-white shadow-sm'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <Flame className="w-4 h-4" />
              <span>Vitrine</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('compare')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                activeTab === 'compare'
                  ? 'bg-emerald-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span className="hidden sm:inline">Comparar</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('basket')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-all relative ${
                activeTab === 'basket'
                  ? 'bg-emerald-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <ShoppingCart className="w-4 h-4" />
              <span className="hidden md:inline">Cesta</span>
              {basketCount > 0 && (
                <span className="bg-emerald-400 text-slate-950 text-[11px] w-5 h-5 rounded-full flex items-center justify-center font-extrabold">
                  {basketCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('stores')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                activeTab === 'stores'
                  ? 'bg-emerald-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <Store className="w-4 h-4" />
              <span className="hidden md:inline">Lojas</span>
            </button>
          </nav>

          {/* Ação Rápida contextual: pública na Vitrine, admin nas abas internas */}
          <div className="flex items-center gap-2 shrink-0">
            {isVitrine ? (
              <a
                href={vipInviteUrl || SITE_CONFIG.defaultVipInviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-extrabold rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-sm transition-all active:scale-95"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Grupo VIP</span>
              </a>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onOpenQuoteModal}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition-all"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span className="hidden sm:inline">Nova Cotação</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenProductModal}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-600 text-slate-200 hover:bg-white/10 transition-all"
                >
                  <Sparkles className="w-4 h-4 text-[#FF7A00]" />
                  <span>Produto</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
