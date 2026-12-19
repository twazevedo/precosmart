import React, { useState, useMemo } from 'react';
import { ShoppingBag, ExternalLink, ChevronDown, ChevronUp } from 'lucide-react';

/**
 * Grade dos 30 departamentos oficiais da Shopee (`https://s.shopee.com.br/...`),
 * alternando entre os 12 destaques e a lista completa de 30 categorias.
 */
export default function ShopeeDepartmentsSection({
  categories = [],
  commissionRate = '3%',
  searchTerm = '',
}) {
  const [showAll, setShowAll] = useState(false);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((c) => {
      const kws = Array.isArray(c.keywords) ? c.keywords.join(' ') : '';
      return `${c.label} ${c.key} ${kws}`.toLowerCase().includes(q);
    });
  }, [categories, searchTerm]);

  const list = useMemo(() => {
    if (searchTerm.trim() || showAll) return filtered;
    return filtered.filter((c) => c.featured);
  }, [filtered, searchTerm, showAll]);

  if (!categories.length || (searchTerm.trim() && filtered.length === 0)) {
    return null;
  }

  return (
    <section
      id="departamentos-shopee"
      aria-label="Departamentos Oficiais Shopee"
      className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Departamentos Shopee ({filtered.length})
            </h2>
            <p className="text-xs text-slate-500">
              Links diretos oficiais no app da Shopee • Frete Grátis e cupons diários (ref. {commissionRate})
            </p>
          </div>
        </div>

        {!searchTerm.trim() && filtered.length > 12 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            {showAll ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>
              {showAll ? 'Mostrar destaques' : `Ver todos os ${categories.length} departamentos`}
            </span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
        {list.map((cat) => (
          <a
            key={cat.key}
            href={cat.url}
            target="_blank"
            rel="noopener noreferrer sponsored"
            data-affiliate-network="shopee"
            className="group flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/40 px-3.5 py-3 hover:border-[#FF7A00] hover:bg-orange-50/50 transition-all"
          >
            <span className="text-xs font-semibold text-slate-800 group-hover:text-orange-700 truncate">
              {cat.emoji} {cat.label}
            </span>
            <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#FF7A00] shrink-0" />
          </a>
        ))}
      </div>
    </section>
  );
}
