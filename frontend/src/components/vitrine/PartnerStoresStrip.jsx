import React from 'react';
import {
  Cpu,
  ShoppingBag,
  Package,
  Zap,
  Store,
  Monitor,
  Award,
  Sparkles,
  ExternalLink,
} from 'lucide-react';

const ICON_MAP = {
  terabyte: Cpu,
  shopee: ShoppingBag,
  amazon: Package,
  mercadolivre: Zap,
  magalu: Store,
  kabum: Monitor,
  nike: Award,
  boticario: Sparkles,
};

const ACCENT_CLASSES = {
  orange: 'bg-orange-50 text-orange-600 border-orange-200 group-hover:bg-orange-500 group-hover:text-white',
  rose: 'bg-rose-50 text-rose-600 border-rose-200 group-hover:bg-rose-500 group-hover:text-white',
  amber: 'bg-amber-50 text-amber-600 border-amber-200 group-hover:bg-amber-500 group-hover:text-white',
  yellow: 'bg-yellow-50 text-yellow-700 border-yellow-200 group-hover:bg-yellow-400 group-hover:text-slate-900',
  sky: 'bg-sky-50 text-sky-600 border-sky-200 group-hover:bg-sky-500 group-hover:text-white',
  indigo: 'bg-indigo-50 text-indigo-600 border-indigo-200 group-hover:bg-indigo-600 group-hover:text-white',
  slate: 'bg-slate-100 text-slate-800 border-slate-200 group-hover:bg-slate-900 group-hover:text-white',
  emerald: 'bg-emerald-50 text-emerald-600 border-emerald-200 group-hover:bg-emerald-500 group-hover:text-white',
};

/**
 * Faixa de acesso rápido às 8 lojas parceiras oficiais usando ícones Lucide e badges tipográficos
 * (sem copiar logomarcas registradas de terceiros).
 */
export default function PartnerStoresStrip({ stores = [] }) {
  if (!stores.length) return null;

  return (
    <section aria-label="Lojas Parceiras Verificadas" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">
            Lojas Parceiras Verificadas
          </h2>
          <p className="text-xs text-slate-500">
            Acesso direto com redirecionamento seguro e oficial para cada loja
          </p>
        </div>
        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
          Links de afiliado verificados
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {stores.map((store) => {
          const Icon = ICON_MAP[store.id] || Store;
          const accent = ACCENT_CLASSES[store.accent] || ACCENT_CLASSES.slate;
          return (
            <a
              key={store.id}
              href={store.url}
              target="_blank"
              rel="noopener noreferrer sponsored"
              data-affiliate-network={store.network}
              className="group flex flex-col justify-between rounded-2xl bg-white border border-slate-200 p-3.5 hover:border-[#FF7A00] hover:shadow-md transition-all"
            >
              <div className="flex items-start justify-between gap-2">
                <div
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors ${accent}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#FF7A00] transition-colors shrink-0" />
              </div>

              <div className="mt-3">
                <div className="text-xs font-extrabold text-slate-900 group-hover:text-[#FF7A00] transition-colors truncate">
                  {store.name}
                </div>
                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                  {store.subtitle}
                </div>
              </div>
            </a>
          );
        })}
      </div>
    </section>
  );
}
