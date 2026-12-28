import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { getStoreBrandMeta } from '../../utils/imageEnhance';

/**
 * Faixa de Lojas Parceiras com selo/monograma colorido na identidade oficial de cada marca:
 * - Lojas presentes no catálogo filtram diretamente `#ofertas` ao clicar (com scroll suave)
 * - Lojas exclusivas de portal/hub (ex.: Shopee, O Boticário) abrem direto no link oficial de afiliado
 */
export default function PartnerStoresStrip({
  stores = [],
  activeStore = 'Todas',
  onSelectStore,
}) {
  const [showAll, setShowAll] = useState(false);
  if (!stores.length) return null;

  const visible = showAll ? stores : stores.slice(0, 10);

  return (
    <section
      aria-label="Lojas e marcas parceiras"
      className="border-y border-slate-100 py-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-6">
        <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400 shrink-0 sm:pt-2">
          Lojas parceiras
        </span>

        <div className="flex-1 flex items-center gap-2 flex-wrap">
          {visible.map((store) => {
            const targetCatalogName = store.catalogStoreName || store.name;
            const hasCatalog =
              Number(store.catalogCount || 0) > 0 && typeof onSelectStore === 'function';
            const isActive = hasCatalog && activeStore === targetCatalogName;
            const brand = getStoreBrandMeta(store.name);

            const avatar = (
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[9px] font-black tracking-tight shrink-0 shadow-xs"
                style={{ backgroundColor: brand.bg, color: brand.fg }}
              >
                {brand.abbr}
              </span>
            );

            if (hasCatalog) {
              return (
                <button
                  key={store.id}
                  type="button"
                  onClick={() => onSelectStore(isActive ? 'Todas' : targetCatalogName)}
                  className={`inline-flex items-center gap-1.5 rounded-full pl-1.5 pr-3 py-1 text-xs font-semibold transition-all border ${
                    isActive
                      ? 'bg-[#090D1A] text-white border-[#090D1A] shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400 hover:text-slate-950 hover:shadow-xs'
                  }`}
                >
                  {avatar}
                  <span>{store.name}</span>
                  <span className={`text-[10px] ${isActive ? 'text-amber-300' : 'text-slate-400'}`}>
                    ({Number(store.catalogCount).toLocaleString('pt-BR')})
                  </span>
                </button>
              );
            }

            return (
              <a
                key={store.id}
                href={store.url}
                target="_blank"
                rel="noopener noreferrer sponsored"
                data-affiliate-network={store.network}
                className="group inline-flex items-center gap-1.5 rounded-full pl-1.5 pr-3 py-1 text-xs font-semibold bg-slate-50 text-slate-700 border border-slate-200/80 hover:border-[#FF7A00] hover:bg-white hover:text-slate-950 transition-all"
              >
                {avatar}
                <span>{store.name}</span>
                <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-[#FF7A00] transition-colors" />
              </a>
            );
          })}

          {stores.length > 10 && (
            <button
              type="button"
              onClick={() => setShowAll((prev) => !prev)}
              className="px-2 py-1 text-xs font-semibold text-[#FF7A00] hover:text-orange-700 underline underline-offset-4"
            >
              {showAll ? 'Mostrar menos' : `+${stores.length - 10} marcas`}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
