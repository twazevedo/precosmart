import React from 'react';
import {
  Flame,
  Search,
  MessageCircle,
  ShieldCheck,
  Tag,
  Store,
  Package,
  X,
} from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';

/**
 * Cabeçalho principal (Hero) da Vitrine PreçoSmart com paleta Navy (#0B1220) + Laranja (#FF7A00),
 * busca global instantânea e contadores ao vivo das ofertas auditadas.
 */
export default function VitrineHero({
  vipInviteUrl,
  searchTerm,
  onSearchChange,
  stats,
}) {
  const { hero } = SITE_CONFIG;

  return (
    <section
      aria-label="Apresentação da Vitrine PreçoSmart"
      className="relative overflow-hidden rounded-3xl bg-[#0B1220] text-white shadow-2xl border border-orange-500/25"
    >
      {/* Decorações sutis em gradiente (puro CSS, sem imagens pesadas) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#FF7A00]/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-28 -left-20 h-72 w-72 rounded-full bg-emerald-500/15 blur-3xl"
      />

      <div className="relative z-10 p-6 sm:p-8 lg:p-10">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FF7A00]/15 border border-[#FF7A00]/40 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-orange-300">
              <Flame className="w-3.5 h-3.5 text-[#FF7A00]" />
              {hero.badge}
            </span>

            <h1 className="mt-4 text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight text-white">
              {hero.title}
            </h1>

            <p className="mt-3 text-sm sm:text-base text-slate-300 leading-relaxed">
              {hero.subtitle}
            </p>
          </div>

          <div className="flex flex-col items-stretch sm:items-start lg:items-end gap-3 shrink-0">
            <a
              href={vipInviteUrl || SITE_CONFIG.defaultVipInviteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] px-6 py-3.5 text-sm font-extrabold text-slate-950 shadow-lg shadow-emerald-500/25 transition-all"
            >
              <MessageCircle className="w-5 h-5" />
              <span>{hero.ctaLabel}</span>
            </a>

            <div className="inline-flex items-center justify-center gap-1.5 text-xs text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>
                {stats?.validLinks || 0}/{stats?.totalLinks || 0} links verificados
              </span>
            </div>
          </div>
        </div>

        {/* Barra de busca global (filtra ofertas, cupons e departamentos Shopee) */}
        <div className="mt-7 flex flex-col md:flex-row items-stretch md:items-center gap-4">
          <div className="relative flex-1">
            <Search className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="vitrine-global-search"
              type="text"
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={hero.searchPlaceholder}
              aria-label="Buscar ofertas, cupons e departamentos"
              className="w-full rounded-2xl bg-white/10 border border-white/15 pl-12 pr-10 py-3.5 text-sm text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#FF7A00] focus:border-[#FF7A00] focus:bg-white/15 transition-all"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Limpar busca"
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Contadores rápidos ao vivo */}
          <div className="grid grid-cols-3 gap-2.5 shrink-0">
            <div className="rounded-2xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-center">
              <div className="flex items-center justify-center gap-1 text-xs text-orange-300 font-semibold">
                <Package className="w-3.5 h-3.5" />
                <span>Ofertas</span>
              </div>
              <div className="text-lg font-extrabold text-white mt-0.5">
                {stats?.totalOffers || 0}
              </div>
            </div>
            <div className="rounded-2xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-center">
              <div className="flex items-center justify-center gap-1 text-xs text-emerald-300 font-semibold">
                <Tag className="w-3.5 h-3.5" />
                <span>Cupons</span>
              </div>
              <div className="text-lg font-extrabold text-white mt-0.5">
                {stats?.totalCoupons || 0}
              </div>
            </div>
            <div className="rounded-2xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-center">
              <div className="flex items-center justify-center gap-1 text-xs text-sky-300 font-semibold">
                <Store className="w-3.5 h-3.5" />
                <span>Lojas</span>
              </div>
              <div className="text-lg font-extrabold text-white mt-0.5">
                {stats?.totalStores || 0}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
