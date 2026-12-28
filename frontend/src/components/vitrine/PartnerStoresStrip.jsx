import React, { useState } from 'react';
import { ExternalLink, Filter } from 'lucide-react';

/**
 * Faixa minimalista de Lojas Parceiras:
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
        <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400 shrink-0 sm:pt-1.5">
          Lojas parceiras
        </span>

        <div className="flex-1 flex items-center gap-2 flex-wrap">
          {visible.map((store) => {
            const targetCatalogName = store.catalogStoreName || store.name;
            const hasCatalog = Number(store.catalogCount || 0) > 0 && typeof onSelectStore === 'function';
            const isActive = hasCatalog && activeStore === targetCatalogName;

            if (hasCatalog) {
              return (
                <button
                  key={store.id}
                  type="button"
                  onClick={() => onSelectStore(isActive ? 'Todas' : targetCatalogName)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors border ${
                    isActive
                      ? 'bg-[#090D1A] text-white border-[#090D1A]'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400 hover:text-slate-950'
                  }`}
                >
                  <Filter className={`w-3 h-3 ${isActive ? 'text-[#FF7A00]' : 'text-slate-400'}`} />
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
                className="group inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold bg-slate-50 text-slate-700 border border-slate-200/70 hover:border-[#FF7A00] hover:text-slate-950 transition-colors"
              >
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
