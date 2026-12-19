import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';

/**
 * Faixa minimalista e horizontal com TODAS as lojas e marcas parceiras do grupo.
 * Usa tipografia limpa (sem copiar logomarcas registradas de terceiros) e mantém
 * um visual bem arejado com opção de expandir todas as marcas.
 */
export default function PartnerStoresStrip({ stores = [] }) {
  const [showAll, setShowAll] = useState(false);
  if (!stores.length) return null;

  const visible = showAll ? stores : stores.slice(0, 8);

  return (
    <section
      aria-label="Lojas e marcas parceiras"
      className="border-y border-slate-100 py-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-6">
        <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400 shrink-0 sm:pt-0.5">
          Lojas parceiras
        </span>

        <div className="flex-1 flex items-center gap-x-5 gap-y-2.5 flex-wrap">
          {visible.map((store) => (
            <a
              key={store.id}
              href={store.url}
              target="_blank"
              rel="noopener noreferrer sponsored"
              data-affiliate-network={store.network}
              className="group inline-flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-slate-950 transition-colors"
            >
              <span>{store.name}</span>
              <ExternalLink className="w-3 h-3 text-slate-300 group-hover:text-[#FF7A00] transition-colors" />
            </a>
          ))}

          {stores.length > 8 && (
            <button
              type="button"
              onClick={() => setShowAll((prev) => !prev)}
              className="text-xs font-semibold text-[#FF7A00] hover:text-orange-700 underline underline-offset-4"
            >
              {showAll ? 'Mostrar menos' : `+${stores.length - 8} marcas`}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
