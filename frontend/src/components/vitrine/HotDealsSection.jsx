import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Clock, Flame, MessageCircle } from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';
import {
  enhanceVitrineImageUrl,
  isGenericPlaceholderImage,
} from '../../utils/imageEnhance';

const ROUND_WINDOW_MS = 15 * 60 * 1000;

function parseBRLValue(str) {
  if (typeof str === 'number') return Number.isFinite(str) ? str : 0;
  const cleaned = String(str || '').replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  if (cleaned.includes(',')) {
    return parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
  }
  return parseFloat(cleaned) || 0;
}

function formatSavingsBRL(item) {
  const oldVal = parseBRLValue(item?.oldPrice);
  const curVal = Number(item?.priceNum) || parseBRLValue(item?.price);
  if (!(oldVal > curVal && curVal > 0)) return null;
  const diff = oldVal - curVal;
  if (diff < 5) return null;
  return diff.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function getCountdownToNextRound() {
  const now = Date.now();
  const remMs = ROUND_WINDOW_MS - (now % ROUND_WINDOW_MS);
  const totalSec = Math.max(0, Math.floor(remMs / 1000));
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/**
 * Faixa horizontal "Ofertas Quentes da Virada" (Ao vivo + maiores descontos verificados).
 * Cada card entrega o link oficial do produto + o link direto da comunidade WhatsApp daquela categoria.
 */
export default function HotDealsSection({ items = [], searchTerm = '' }) {
  const scrollerRef = useRef(null);
  const [failedIds, setFailedIds] = useState(() => new Set());
  const [loadedIds, setLoadedIds] = useState(() => new Set());
  const [countdown, setCountdown] = useState(() => getCountdownToNextRound());

  useEffect(() => {
    const id = setInterval(() => {
      setCountdown(getCountdownToNextRound());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  if (searchTerm.trim()) return null;
  const visible = items.filter(
    (it) =>
      Boolean(it?.imageUrl) &&
      !isGenericPlaceholderImage(it.imageUrl) &&
      !failedIds.has(it.id)
  );
  if (!visible.length) return null;

  const scrollByCards = (dir) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 320, behavior: 'smooth' });
  };

  return (
    <section id="destaques" aria-label="Ofertas quentes da Virada" className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#FF7A00]">
            <Flame className="w-4 h-4" />
            <span>Saldão em tempo real</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 mt-0.5">
              Ofertas quentes da Virada
            </h2>
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[11px] font-bold text-amber-900 tabular-nums"
              title="Ciclo real de verificação automática da vitrine a cada 15 minutos"
            >
              <Clock className="w-3.5 h-3.5 text-[#FF7A00] shrink-0" />
              <span>Próxima rodada em {countdown}</span>
            </span>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => scrollByCards(-1)}
            aria-label="Ver ofertas anteriores"
            className="w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollByCards(1)}
            aria-label="Ver próximas ofertas"
            className="w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="flex gap-4 overflow-x-auto snap-x snap-mandatory no-scrollbar horizontal-fade-scroller pb-2"
      >
        {visible.map((item, idx) => {
          const groupUrl = item.communityInviteUrl || SITE_CONFIG.defaultVipInviteUrl;
          const groupLabel = item.communityShortName || 'Grupo VIP';
          const savingsLabel = formatSavingsBRL(item);
          const enhancedSrc = enhanceVitrineImageUrl(item.imageUrl);
          const isLoaded = loadedIds.has(item.id);

          return (
            <article
              key={item.id}
              className="snap-start shrink-0 w-[235px] sm:w-[255px] flex flex-col bg-white rounded-2xl border border-amber-200/70 shadow-xs hover:shadow-md hover:border-amber-300 overflow-hidden transition-all"
            >
              <a
                href={item.affiliateUrl}
                target="_blank"
                rel="noopener noreferrer sponsored"
                data-affiliate-network={item.network}
                className="relative block w-full pt-[92%] bg-slate-50/90 overflow-hidden"
                aria-label={`Ver oferta quente: ${item.title}`}
              >
                {item.isLive && (
                  <span className="absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2.5 py-0.5 text-[10px] font-bold uppercase">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-200 animate-pulse" />
                    Ao vivo
                  </span>
                )}
                {item.discountPercent >= 10 && (
                  <span className="absolute top-2.5 right-2.5 z-10 rounded-full bg-[#FF7A00] text-white px-2.5 py-0.5 text-[11px] font-extrabold">
                    -{item.discountPercent}%
                  </span>
                )}
                <div className="absolute inset-0 p-2.5">
                  <div
                    className={`relative w-full h-full rounded-xl ring-1 ring-slate-200/60 flex items-center justify-center p-3 overflow-hidden transition-colors duration-300 ${
                      isLoaded ? 'bg-white' : 'img-skeleton-shimmer'
                    }`}
                  >
                    <img
                      src={enhancedSrc}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      fetchpriority={idx >= 4 ? 'low' : undefined}
                      referrerPolicy="no-referrer"
                      ref={(el) => {
                        if (el && el.complete && el.naturalWidth > 0 && !isLoaded) {
                          setLoadedIds((prev) => {
                            if (prev.has(item.id)) return prev;
                            const next = new Set(prev);
                            next.add(item.id);
                            return next;
                          });
                        }
                      }}
                      onLoad={() =>
                        setLoadedIds((prev) => {
                          if (prev.has(item.id)) return prev;
                          const next = new Set(prev);
                          next.add(item.id);
                          return next;
                        })
                      }
                      onError={() =>
                        setFailedIds((prev) => {
                          const next = new Set(prev);
                          next.add(item.id);
                          return next;
                        })
                      }
                      className="w-full h-full object-contain hover:scale-[1.04] transition-transform duration-300"
                    />
                  </div>
                </div>
              </a>

              <div className="flex flex-1 flex-col justify-between p-3.5 border-t border-slate-100">
                <div>
                  <p className="text-[11px] font-semibold text-slate-400 truncate">
                    {item.store}
                  </p>
                  <h3 className="mt-1 text-xs sm:text-sm font-semibold text-slate-800 line-clamp-2 leading-snug min-h-[2.35rem]">
                    {item.title}
                  </h3>
                </div>

                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-base font-extrabold text-slate-950 whitespace-nowrap">
                      {item.price || 'Ver preço'}
                    </span>
                    {item.oldPrice && (
                      <span className="text-[11px] text-slate-400 line-through whitespace-nowrap">
                        {item.oldPrice}
                      </span>
                    )}
                  </div>
                  {savingsLabel && (
                    <span className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800 whitespace-nowrap">
                      Economize {savingsLabel}
                    </span>
                  )}

                  <a
                    href={item.affiliateUrl}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    data-affiliate-network={item.network}
                    className="w-full inline-flex items-center justify-center gap-1 rounded-xl bg-[#090D1A] hover:bg-[#FF7A00] text-white py-2 px-3 text-xs font-bold transition-colors"
                  >
                    <span>Ver oferta</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>

                  <a
                    href={groupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/80 py-1.5 px-2.5 text-[11px] font-bold transition-colors"
                  >
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Grupo {groupLabel}</span>
                  </a>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
