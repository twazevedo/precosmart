import React, { useState, useMemo } from 'react';
import { Cpu, ImageOff, ArrowUpRight } from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';

/**
 * Card de produto estilo loja moderna (clean):
 * - Foto limpa em proporção 1:1 fixa (zero esticamento entre lojas 3:4 e 1:1)
 * - Apenas um badge discreto de desconto no canto superior direito quando >= 10%
 * - Tipografia leve, preço em destaque e botão único minimalista
 */
function ProductCard({ item }) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <article className="group flex flex-col bg-white rounded-2xl border border-slate-200/80 overflow-hidden hover:shadow-lg hover:border-slate-300 transition-all duration-200">
      <a
        href={item.affiliateUrl}
        target="_blank"
        rel="noopener noreferrer sponsored"
        data-affiliate-network={item.network}
        className="relative block w-full pt-[100%] bg-white overflow-hidden"
        aria-label={`Ver oferta: ${item.title}`}
      >
        {item.discountPercent >= 10 && (
          <span className="absolute top-3 right-3 z-10 rounded-full bg-[#090D1A] text-white px-2.5 py-0.5 text-[11px] font-bold">
            -{item.discountPercent}%
          </span>
        )}

        <div className="absolute inset-0 flex items-center justify-center p-5">
          {item.imageUrl && !imgFailed ? (
            <img
              src={item.imageUrl}
              alt={item.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-contain group-hover:scale-[1.04] transition-transform duration-300"
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-slate-300 gap-1.5">
              {item.storeKey === 'terabyte' ? (
                <Cpu className="w-10 h-10" />
              ) : (
                <ImageOff className="w-9 h-9" />
              )}
              <span className="text-[11px] text-slate-400">Ver foto na loja</span>
            </div>
          )}
        </div>
      </a>

      <div className="flex flex-1 flex-col justify-between px-4 pb-4 pt-2 border-t border-slate-100">
        <div>
          <p className="text-[11px] font-medium text-slate-400 truncate">
            {item.store}
          </p>
          <h3 className="mt-1 text-sm font-semibold text-slate-800 line-clamp-2 leading-snug min-h-[2.5rem]">
            {item.title}
          </h3>
        </div>

        <div className="mt-3 pt-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-h-[1.75rem]">
            <span className="text-base sm:text-lg font-extrabold text-slate-950 tracking-tight whitespace-nowrap">
              {item.price || 'Ver preço'}
            </span>
            {item.oldPrice && (
              <span className="text-xs text-slate-400 line-through whitespace-nowrap">
                {item.oldPrice}
              </span>
            )}
          </div>

          <a
            href={item.affiliateUrl}
            target="_blank"
            rel="noopener noreferrer sponsored"
            data-affiliate-network={item.network}
            className="mt-3 w-full inline-flex items-center justify-center gap-1 rounded-xl bg-slate-900 hover:bg-[#FF7A00] text-white py-2.5 px-3 text-xs font-bold transition-colors"
          >
            <span>Ver oferta</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </article>
  );
}

/**
 * Catálogo unificado clean com filtros em barra única (loja, categoria e ordenação).
 */
export default function MultiStoreCatalogSection({
  terabyteItems = [],
  awinItems = [],
  searchTerm = '',
}) {
  const [storeFilter, setStoreFilter] = useState('Todas');
  const [categoryFilter, setCategoryFilter] = useState('Todas');
  const [sortBy, setSortBy] = useState('featured');
  const [visibleLimit, setVisibleLimit] = useState(SITE_CONFIG.catalog.initialPageSize);

  const allItems = useMemo(() => [...terabyteItems, ...awinItems], [terabyteItems, awinItems]);

  const storeOptions = useMemo(() => {
    const counts = new Map();
    for (const it of allItems) {
      counts.set(it.store, (counts.get(it.store) || 0) + 1);
    }
    return [
      { name: 'Todas', count: allItems.length },
      ...Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => ({ name, count })),
    ];
  }, [allItems]);

  const categoryOptions = useMemo(() => {
    const base =
      storeFilter === 'Todas'
        ? allItems
        : allItems.filter((it) => it.store === storeFilter);
    const counts = new Map();
    for (const it of base) {
      counts.set(it.category, (counts.get(it.category) || 0) + 1);
    }
    return [
      { name: 'Todas', count: base.length },
      ...Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([name, count]) => ({ name, count })),
    ];
  }, [allItems, storeFilter]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = allItems.filter((it) => {
      if (storeFilter !== 'Todas' && it.store !== storeFilter) return false;
      if (categoryFilter !== 'Todas' && it.category !== categoryFilter) return false;
      if (q && !`${it.title} ${it.category} ${it.store}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'discount') {
      sorted.sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));
    } else if (sortBy === 'price_asc') {
      sorted.sort((a, b) => (a.priceNum || 999999) - (b.priceNum || 999999));
    } else if (sortBy === 'price_desc') {
      sorted.sort((a, b) => (b.priceNum || 0) - (a.priceNum || 0));
    } else {
      sorted.sort((a, b) => {
        if (Boolean(a.isLowDesire) !== Boolean(b.isLowDesire)) {
          return a.isLowDesire ? 1 : -1;
        }
        const imgA = a.imageUrl ? 1 : 0;
        const imgB = b.imageUrl ? 1 : 0;
        if (imgA !== imgB) return imgB - imgA;
        return (b.discountPercent || 0) - (a.discountPercent || 0);
      });
    }
    return sorted;
  }, [allItems, storeFilter, categoryFilter, searchTerm, sortBy]);

  const resetPaging = () => setVisibleLimit(SITE_CONFIG.catalog.initialPageSize);

  return (
    <section id="ofertas" aria-label="Ofertas em destaque" className="space-y-5">
      {/* Cabeçalho clean + filtros discretos em linha */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Ofertas selecionadas
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {filteredItems.length} produtos disponíveis com link oficial
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <select
            aria-label="Filtrar por loja"
            value={storeFilter}
            onChange={(e) => {
              setStoreFilter(e.target.value);
              setCategoryFilter('Todas');
              resetPaging();
            }}
            className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
          >
            {storeOptions.map((st) => (
              <option key={st.name} value={st.name}>
                {st.name === 'Todas' ? 'Todas as lojas' : st.name} ({st.count})
              </option>
            ))}
          </select>

          <select
            id="vitrine-sort"
            aria-label="Ordenar ofertas"
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value);
              resetPaging();
            }}
            className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
          >
            <option value="featured">Destaques</option>
            <option value="discount">Maior desconto</option>
            <option value="price_asc">Menor preço</option>
            <option value="price_desc">Maior preço</option>
          </select>
        </div>
      </div>

      {/* Trilha única horizontal de categorias (clean, sem ocupar 3 linhas) */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {categoryOptions.map((cat) => (
          <button
            key={cat.name}
            type="button"
            onClick={() => {
              setCategoryFilter(cat.name);
              resetPaging();
            }}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
              categoryFilter === cat.name
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
            }`}
          >
            {cat.name}
          </button>
        ))}
      </div>

      {/* Grade de produtos com respiro generoso */}
      {filteredItems.length === 0 ? (
        <div className="py-16 text-center rounded-2xl border border-slate-200 bg-slate-50/50">
          <p className="text-sm font-semibold text-slate-700">
            Nenhum produto encontrado para essa busca.
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Tente outro termo ou mude o filtro de loja acima.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5">
            {filteredItems.slice(0, visibleLimit).map((item) => (
              <ProductCard key={item.id} item={item} />
            ))}
          </div>

          {filteredItems.length > visibleLimit && (
            <div className="pt-4 text-center">
              <button
                type="button"
                onClick={() => setVisibleLimit((v) => v + SITE_CONFIG.catalog.pageStep)}
                className="inline-flex items-center justify-center rounded-full border border-slate-300 bg-white hover:bg-slate-50 px-7 py-2.5 text-sm font-semibold text-slate-800 transition-colors"
              >
                Ver mais ofertas ({filteredItems.length - visibleLimit})
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
