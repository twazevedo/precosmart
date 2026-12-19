import React, { useState } from 'react';
import { Search, MessageCircle, X } from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';

/**
 * Banner principal clean e minimalista (estilo loja moderna):
 * - Usa o banner widescreen gerado em `/images/hero-banner.jpg` como fundo sutil
 * - Título direto, subtítulo curto, busca única e botão principal Grupo VIP
 * - Zero caixas de contadores ou badges competindo por atenção
 */
export default function VitrineHero({
  vipInviteUrl,
  searchTerm,
  onSearchChange,
  totalOffers = 0,
}) {
  const { hero, logoUrl, heroBannerUrl, defaultVipInviteUrl } = SITE_CONFIG;
  const [bannerError, setBannerError] = useState(false);

  return (
    <section
      aria-label="Banner Principal PreçoSmart"
      className="relative overflow-hidden rounded-3xl bg-[#090D1A] text-white"
    >
      {/* Imagem de fundo widescreen gerada sob medida */}
      {!bannerError && (
        <img
          src={heroBannerUrl}
          alt=""
          aria-hidden="true"
          onError={() => setBannerError(true)}
          className="absolute inset-0 w-full h-full object-cover object-right opacity-85"
        />
      )}

      {/* Gradiente suave à esquerda garantindo leitura impecável */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#090D1A] via-[#090D1A]/85 to-[#090D1A]/25"
      />

      <div className="relative z-10 px-6 py-10 sm:px-10 sm:py-14 lg:py-16 max-w-2xl">
        <div className="flex items-center gap-2.5 text-xs font-semibold tracking-wider uppercase text-orange-300">
          <img
            src={logoUrl}
            alt=""
            className="w-5 h-5 rounded-full object-cover ring-1 ring-white/25"
          />
          <span>{hero.eyebrow}</span>
        </div>

        <h1 className="mt-4 text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.12] text-white">
          {hero.title}
        </h1>

        <p className="mt-3 text-sm sm:text-base text-slate-300 max-w-xl leading-relaxed">
          {hero.subtitle}
        </p>

        {/* Busca limpa integrada + CTA */}
        <div className="mt-7 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="vitrine-global-search"
              type="text"
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={hero.searchPlaceholder}
              aria-label="Buscar ofertas, cupons e departamentos"
              className="w-full rounded-full bg-white text-slate-900 placeholder-slate-400 pl-11 pr-9 py-3 text-sm shadow-lg focus:outline-none focus:ring-2 focus:ring-[#FF7A00]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Limpar busca"
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <a
            href={vipInviteUrl || defaultVipInviteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-6 py-3 text-sm font-bold shadow-lg transition-colors shrink-0"
          >
            <MessageCircle className="w-4 h-4" />
            <span>{hero.ctaLabel}</span>
          </a>
        </div>

        {totalOffers > 0 && (
          <p className="mt-4 text-xs text-slate-400">
            {totalOffers} ofertas verificadas • Links oficiais de afiliado
          </p>
        )}
      </div>
    </section>
  );
}
