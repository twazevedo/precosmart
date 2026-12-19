import React, { useState, useMemo } from 'react';
import { ArrowUpRight } from 'lucide-react';

/**
 * Atalhos clean para os 30 departamentos oficiais da Shopee (`s.shopee.com.br`).
 */
export default function ShopeeDepartmentsSection({
  categories = [],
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
    <section id="departamentos" aria-label="Departamentos Shopee" className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Departamentos Shopee
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Acesso direto às principais categorias oficiais
          </p>
        </div>

        {!searchTerm.trim() && filtered.length > 12 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="text-xs font-semibold text-slate-700 hover:text-slate-950 underline underline-offset-4 shrink-0"
          >
            {showAll ? 'Mostrar menos' : `Ver todos (${categories.length})`}
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {list.map((cat) => (
          <a
            key={cat.key}
            href={cat.url}
            target="_blank"
            rel="noopener noreferrer sponsored"
            data-affiliate-network="shopee"
            className="group inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:border-slate-900 hover:text-slate-950 transition-colors"
          >
            <span>{cat.label}</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#FF7A00] transition-colors" />
          </a>
        ))}
      </div>
    </section>
  );
}
