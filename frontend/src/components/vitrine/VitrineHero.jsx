import React, { useState } from 'react';
import { Search, MessageCircle, X, Sparkles, Link2 } from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';
import { extractUrlFromInput } from '../../utils/affiliateSearchEngine';

const VIRADA_SPARKLES = [
  { left: '56%', top: '18%', size: 5, delay: '0s', dur: '3.2s' },
  { left: '66%', top: '34%', size: 4, delay: '0.9s', dur: '3.8s' },
  { left: '74%', top: '15%', size: 6, delay: '1.4s', dur: '2.9s' },
  { left: '82%', top: '42%', size: 4, delay: '0.4s', dur: '4.1s' },
  { left: '89%', top: '22%', size: 5, delay: '1.8s', dur: '3.4s' },
  { left: '92%', top: '65%', size: 4, delay: '2.1s', dur: '3.7s' },
  { left: '62%', top: '72%', size: 3.5, delay: '1.1s', dur: '4.3s' },
  { left: '79%', top: '78%', size: 5, delay: '0.6s', dur: '3.5s' },
];

/**
 * Banner principal clean (Especial Virada / Saldão de Ano Novo):
 * - LCP image com `fetchpriority="high"` (sem loading="lazy") seguindo Modern Web Guidance
 * - Busca inteligente única que aceita NOME do produto OU LINK colado (inclusive link de concorrente)
 */
export default function VitrineHero({
  vipInviteUrl,
  searchTerm,
  onSearchChange,
  onSearchSubmit,
  totalOffers = 0,
}) {
  const { hero, logoUrl, heroBannerUrl, defaultVipInviteUrl, theme } = SITE_CONFIG;
  const [bannerError, setBannerError] = useState(false);
  const isVirada = theme === 'virada';
  const hasUrlInSearch = Boolean(extractUrlFromInput(searchTerm));

  const handleSubmit = (e) => {
    e.preventDefault();
    if (onSearchSubmit) onSearchSubmit(searchTerm);
  };

  return (
    <section
      aria-label="Banner Principal PreçoSmart"
      className={`relative overflow-hidden rounded-3xl bg-[#090D1A] text-white ${
        isVirada ? 'ring-1 ring-amber-400/25 shadow-xl shadow-slate-950/20' : ''
      }`}
    >
      {/* Imagem de fundo widescreen — LCP prioritária */}
      {!bannerError && (
        <img
          src={heroBannerUrl}
          alt=""
          aria-hidden="true"
          fetchpriority="high"
          width="1920"
          height="1080"
          onError={() => setBannerError(true)}
          className="absolute inset-0 w-full h-full object-cover object-right opacity-90"
        />
      )}

      {/* Gradiente à esquerda garantindo contraste AA/AAA no texto */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 ${
          isVirada
            ? 'bg-gradient-to-r from-[#090D1A] via-[#0F172A]/88 to-[#090D1A]/20'
            : 'bg-gradient-to-r from-[#090D1A] via-[#090D1A]/85 to-[#090D1A]/25'
        }`}
      />

      {/* Brilhos dourados sutis do Especial Virada */}
      {isVirada && (
        <div aria-hidden="true" className="absolute inset-0 overflow-hidden pointer-events-none">
          {VIRADA_SPARKLES.map((s, idx) => (
            <span
              key={idx}
              className="virada-sparkle"
              style={{
                left: s.left,
                top: s.top,
                width: `${s.size}px`,
                height: `${s.size}px`,
                animationDelay: s.delay,
                animationDuration: s.dur,
              }}
            />
          ))}
        </div>
      )}

      <div className="relative z-10 px-6 py-10 sm:px-10 sm:py-14 lg:py-16 max-w-2xl">
        <div
          className={`flex items-center gap-2.5 text-xs font-semibold tracking-wider uppercase ${
            isVirada ? 'text-amber-300' : 'text-orange-300'
          }`}
        >
          <img
            src={logoUrl}
            alt=""
            width="20"
            height="20"
            className="w-5 h-5 rounded-full object-cover ring-1 ring-amber-300/50"
          />
          {isVirada && <Sparkles className="w-3.5 h-3.5 text-amber-300" />}
          <span>{hero.eyebrow}</span>
        </div>

        <h1 className="mt-4 text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.12] text-white">
          {hero.title}
        </h1>

        <p className="mt-3 text-sm sm:text-base text-slate-300 max-w-xl leading-relaxed">
          {hero.subtitle}
        </p>

        {/* Busca inteligente (nome ou link com substituição de afiliado) + CTA */}
        <form
          onSubmit={handleSubmit}
          className="mt-7 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
        >
          <div className="relative flex-1">
            {hasUrlInSearch ? (
              <Link2 className="w-4 h-4 text-[#FF7A00] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            ) : (
              <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
            <input
              id="vitrine-global-search"
              type="search"
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={hero.searchPlaceholder}
              aria-label="Pesquisar produtos por nome ou colar link de loja"
              className="w-full rounded-full bg-white text-slate-900 placeholder-slate-400 pl-11 pr-10 py-3 text-sm shadow-lg focus:outline-none focus:ring-2 focus:ring-[#FF7A00]"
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
        </form>

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
          {totalOffers > 0 && (
            <span>
              {Number(totalOffers).toLocaleString('pt-BR')} ofertas verificadas
            </span>
          )}
          <span>•</span>
          <span>Cole qualquer link de loja ou pesquise pelo nome</span>
        </div>
      </div>
    </section>
  );
}
