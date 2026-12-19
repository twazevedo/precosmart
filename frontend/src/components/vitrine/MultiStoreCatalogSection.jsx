import React, { useState, useMemo } from 'react';
import {
  Cpu,
  ExternalLink,
  ArrowUpDown,
  Package,
  Sparkles,
  ImageOff,
} from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';

function ProductCard({ item }) {
  const [imgFailed, setImgFailed] = useState(false);

  const savings =
    item.oldPriceNum > item.priceNum && item.priceNum > 0
      ? item.oldPriceNum - item.priceNum
      : 0;

  return (
    <article className="group flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden hover:shadow-lg hover:border-[#FF7A00]/70 transition-all">
      {/* Área da imagem oficial (sem alteração do produto, com fallback limpo) */}
      <div className="relative aspect-square bg-white flex items-center justify-center p-4 border-b border-slate-100">
        {item.discountPercent >= 10 && (
          <span
            className={`absolute top-2.5 right-2.5 z-10 rounded-full px-2.5 py-1 text-[11px] font-extrabold text-white shadow-sm ${
              item.discountPercent >= 45
                ? 'bg-gradient-to-r from-red-600 to-rose-700'
                : 'bg-gradient-to-r from-[#FF7A00] to-rose-600'
            }`}
          >
            -{item.discountPercent}% OFF
          </span>
        )}

        <span className="absolute top-2.5 left-2.5 z-10 rounded-full bg-[#0B1220]/90 text-white px-2.5 py-0.5 text-[10px] font-bold tracking-wide">
          {item.store}
        </span>

        {item.imageUrl && !imgFailed ? (
          <img
            src={item.imageUrl}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="max-h-full max-w-full object-contain group-hover:scale-[1.03] transition-transform duration-300"
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-slate-300 gap-2">
            {item.storeKey === 'terabyte' ? (
              <Cpu className="w-12 h-12" />
            ) : (
              <ImageOff className="w-10 h-10" />
            )}
            <span className="text-[11px] font-medium text-slate-400">
              Imagem na loja oficial
            </span>
          </div>
        )}
      </div>

      {/* Conteúdo */}
      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wide text-[#FF7A00]">
            {item.category}
          </span>
          <h3 className="mt-1 text-sm font-bold text-slate-900 line-clamp-2 leading-snug">
            {item.title}
          </h3>
        </div>

        <div className="mt-4">
          {item.oldPrice && (
            <div className="text-xs text-slate-400 line-through">
              De {item.oldPrice}
            </div>
          )}

          <div className="text-xl font-extrabold text-emerald-600 tracking-tight">
            {item.price || 'Ver na loja'}
          </div>

          {savings >= 5 && (
            <div className="text-[11px] font-semibold text-emerald-700 mt-0.5">
              Economia de R${' '}
              {savings.toLocaleString('pt-BR', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </div>
          )}

          <a
            href={item.affiliateUrl}
            target="_blank"
            rel="noopener noreferrer sponsored"
            data-affiliate-network={item.network}
            className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0B1220] hover:bg-[#FF7A00] text-white px-3 py-2.5 text-xs font-extrabold transition-colors"
          >
            <span>Ver Oferta Oficial</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </article>
  );
}

/**
 * Catálogo unificado multi-loja (TerabyteShop + ofertas curadas AWIN)
 * com filtros por loja, categoria, ordenação e paginação.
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
    const sorted = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
    return [{ name: 'Todas', count: allItems.length }, ...sorted];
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
    const sorted = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 14)
      .map(([name, count]) => ({ name, count }));
    return [{ name: 'Todas', count: base.length }, ...sorted];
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
      // Destaques: rebaixa itens de baixo apelo e prioriza maior desconto + diversidade
      sorted.sort((a, b) => {
        if (Boolean(a.isLowDesire) !== Boolean(b.isLowDesire)) {
          return a.isLowDesire ? 1 : -1;
        }
        const imgScoreA = a.imageUrl ? 1 : 0;
        const imgScoreB = b.imageUrl ? 1 : 0;
        if (imgScoreA !== imgScoreB) return imgScoreB - imgScoreA;
        return (b.discountPercent || 0) - (a.discountPercent || 0);
      });
    }
    return sorted;
  }, [allItems, storeFilter, categoryFilter, searchTerm, sortBy]);

  const resetPaging = () => setVisibleLimit(SITE_CONFIG.catalog.initialPageSize);

  return (
    <section
      id="catalogo-ofertas"
      aria-label="Catálogo de Ofertas Multi-Loja"
      className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm"
    >
      {/* Cabeçalho + Seletor de Ordenação */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0B1220] text-[#FF7A00] flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Ofertas Verificadas ({filteredItems.length})
            </h2>
            <p className="text-xs text-slate-500">
              Hardware TerabyteShop + seleções com desconto real nas marcas parceiras AWIN
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ArrowUpDown className="w-4 h-4 text-slate-400" />
          <label htmlFor="vitrine-sort" className="text-xs font-semibold text-slate-600">
            Ordenar:
          </label>
          <select
            id="vitrine-sort"
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value);
              resetPaging();
            }}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF7A00]/30 focus:border-[#FF7A00]"
          >
            <option value="featured">Destaques</option>
            <option value="discount">Maior Desconto %</option>
            <option value="price_asc">Menor Preço</option>
            <option value="price_desc">Maior Preço</option>
          </select>
        </div>
      </div>

      {/* Filtros por Loja */}
      <div className="flex flex-wrap gap-2 pb-3 border-b border-slate-100">
        {storeOptions.map((st) => (
          <button
            key={st.name}
            type="button"
            onClick={() => {
              setStoreFilter(st.name);
              setCategoryFilter('Todas');
              resetPaging();
            }}
            className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all ${
              storeFilter === st.name
                ? 'bg-[#0B1220] text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {st.name} ({st.count})
          </button>
        ))}
      </div>

      {/* Filtros por Categoria */}
      <div className="flex flex-wrap gap-1.5 pt-3 pb-5">
        {categoryOptions.map((cat) => (
          <button
            key={cat.name}
            type="button"
            onClick={() => {
              setCategoryFilter(cat.name);
              resetPaging();
            }}
            className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${
              categoryFilter === cat.name
                ? 'bg-[#FF7A00] text-white shadow-sm'
                : 'bg-orange-50/70 text-slate-700 hover:bg-orange-100'
            }`}
          >
            {cat.name} ({cat.count})
          </button>
        ))}
      </div>

      {/* Grade de Produtos */}
      {filteredItems.length === 0 ? (
        <div className="py-16 text-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/50">
          <Package className="w-10 h-10 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-700">
            Nenhuma oferta encontrada para os filtros selecionados.
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Tente limpar a busca ou selecionar &ldquo;Todas&rdquo; as lojas.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {filteredItems.slice(0, visibleLimit).map((item) => (
              <ProductCard key={item.id} item={item} />
            ))}
          </div>

          {filteredItems.length > visibleLimit && (
            <div className="mt-8 text-center">
              <button
                type="button"
                onClick={() => setVisibleLimit((v) => v + SITE_CONFIG.catalog.pageStep)}
                className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-6 py-3 text-sm font-bold text-slate-800 shadow-sm transition-all"
              >
                Carregar mais ofertas ({filteredItems.length - visibleLimit} restantes)
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
