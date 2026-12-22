import React from 'react';
import {
  MessageCircle,
  PlusCircle,
  Sparkles,
  ArrowLeft,
  Snowflake,
} from 'lucide-react';
import { SITE_CONFIG } from '../config/siteConfig';

/**
 * Barra superior minimalista com a foto de perfil oficial enviada pelo usuário
 * (`/images/precosmart-logo.png`), links discretos e um único CTA principal (Grupo VIP).
 */
export default function Navbar({
  activeTab,
  setActiveTab,
  onOpenProductModal,
  onOpenQuoteModal,
  basketCount,
  vipInviteUrl,
}) {
  const isVitrine = activeTab === 'vitrine';
  const isNatal = SITE_CONFIG.theme === 'natal';

  return (
    <header
      className={`sticky top-0 z-30 backdrop-blur-md text-white border-b ${
        isNatal
          ? 'bg-[#090D1A]/95 border-amber-400/20'
          : 'bg-[#090D1A]/95 border-white/10'
      }`}
    >
      {isNatal && isVitrine && SITE_CONFIG.holidayBanner?.enabled && (
        <div className="bg-gradient-to-r from-[#7F1D1D] via-[#991B1B] to-[#065F46] text-amber-50 text-[11px] sm:text-xs font-semibold py-1.5 px-4 text-center flex items-center justify-center gap-2 border-b border-amber-300/20">
          <Snowflake className="w-3.5 h-3.5 text-amber-200 shrink-0" />
          <span className="truncate">{SITE_CONFIG.holidayBanner.text}</span>
          <Snowflake className="w-3.5 h-3.5 text-amber-200 shrink-0 hidden sm:inline" />
        </div>
      )}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-4">
          {/* Foto de perfil oficial + nome da marca */}
          <button
            type="button"
            className="flex items-center gap-3 shrink-0 group"
            onClick={() => setActiveTab('vitrine')}
          >
            <img
              src={SITE_CONFIG.logoUrl}
              alt={SITE_CONFIG.brandName}
              className={`w-9 h-9 rounded-full object-cover ring-1 transition-all ${
                isNatal
                  ? 'ring-amber-300/60 group-hover:ring-red-400'
                  : 'ring-white/20 group-hover:ring-[#FF7A00]'
              }`}
            />
            <span className="text-base font-extrabold tracking-tight text-white">
              Preço<span className="text-[#FF7A00]">Smart</span>
            </span>
          </button>

          {/* Navegação enxuta e clean */}
          {isVitrine ? (
            <nav
              aria-label="Seções da Vitrine"
              className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300"
            >
              <a href="#ofertas" className="hover:text-white transition-colors">
                Ofertas
              </a>
              <a href="#cupons" className="hover:text-white transition-colors">
                Cupons
              </a>
              <a href="#departamentos" className="hover:text-white transition-colors">
                Categorias
              </a>
              <a href="#transparencia" className="hover:text-white transition-colors">
                Transparência
              </a>
              <button
                type="button"
                onClick={() => setActiveTab('compare')}
                className="hover:text-white transition-colors"
              >
                Comparador
              </button>
            </nav>
          ) : (
            <nav
              aria-label="Ferramentas de Comparação"
              className="flex items-center gap-2 text-xs sm:text-sm font-medium"
            >
              <button
                type="button"
                onClick={() => setActiveTab('vitrine')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Vitrine</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('compare')}
                className={`px-3 py-1.5 rounded-full transition-colors ${
                  activeTab === 'compare'
                    ? 'bg-white text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                Comparar
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('basket')}
                className={`px-3 py-1.5 rounded-full transition-colors inline-flex items-center gap-1.5 ${
                  activeTab === 'basket'
                    ? 'bg-white text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <span>Cesta</span>
                {basketCount > 0 && (
                  <span className="bg-[#FF7A00] text-white text-[10px] w-4 h-4 rounded-full flex items-center justify-center font-bold">
                    {basketCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('stores')}
                className={`px-3 py-1.5 rounded-full transition-colors ${
                  activeTab === 'stores'
                    ? 'bg-white text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                Lojas
              </button>
            </nav>
          )}

          {/* Ação única à direita */}
          <div className="flex items-center gap-2 shrink-0">
            {isVitrine ? (
              <a
                href={vipInviteUrl || SITE_CONFIG.defaultVipInviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-4 py-2 text-xs sm:text-sm font-bold transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Grupo VIP</span>
              </a>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onOpenQuoteModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition-colors"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Nova Cotação</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenProductModal}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border border-white/20 text-slate-200 hover:bg-white/10 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#FF7A00]" />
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
