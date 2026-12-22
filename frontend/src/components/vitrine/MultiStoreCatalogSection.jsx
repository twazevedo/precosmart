import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';

/**
 * Card de produto estilo loja moderna (clean):
 * - Foto limpa em proporção 1:1 fixa (zero esticamento entre lojas 3:4 e 1:1)
 * - Apenas um badge discreto de desconto no canto superior direito quando >= 10%
 * - Se a imagem falhar em tempo de execução, avisa o catálogo para ocultar o card sem buracos
 */
function ProductCard({ item, onImageError }) {
  if (!item?.imageUrl) return null;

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
        {item.isLive && (
          <span className="absolute top-3 left-3 z-10 inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2.5 py-0.5 text-[10px] font-bold tracking-wide uppercase">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-200 animate-pulse" />
            Ao vivo
          </span>
        )}
        {item.discountPercent >= 10 && (
          <span
            className={`absolute top-3 right-3 z-10 rounded-full text-white px-2.5 py-0.5 text-[11px] font-bold ${
              SITE_CONFIG.theme === 'natal' ? 'bg-[#991B1B]' : 'bg-[#090D1A]'
            }`}
          >
            -{item.discountPercent}%
          </span>
        )}

        <div className="absolute inset-0 flex items-center justify-center p-5">
          <img
            src={item.imageUrl}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => onImageError?.(item.id)}
            className="w-full h-full object-contain group-hover:scale-[1.04] transition-transform duration-300"
          />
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
          {item.couponCode && (
            <span className="mt-1.5 inline-block rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800 font-mono">
              Cupom: {item.couponCode}
            </span>
          )}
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
            className={`mt-3 w-full inline-flex items-center justify-center gap-1 rounded-xl text-white py-2.5 px-3 text-xs font-bold transition-colors ${
              SITE_CONFIG.theme === 'natal'
                ? 'bg-[#0F172A] hover:bg-[#991B1B]'
                : 'bg-slate-900 hover:bg-[#FF7A00]'
            }`}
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
 * Catálogo unificado clean paginado no backend (exibe 100% dos produtos válidos de todas as lojas
 * sem carregar milhares de registros de uma vez no navegador).
 */
export default function MultiStoreCatalogSection({
  terabyteItems = [],
  awinItems = [],
  catalogMeta = null,
  searchTerm = '',
  refreshKey = 0,
  lastUpdatedAt = null,
}) {
  const [storeFilter, setStoreFilter] = useState('Todas');
  const [categoryFilter, setCategoryFilter] = useState('Todas');
  const [sortBy, setSortBy] = useState('featured');
  const [debouncedSearch, setDebouncedSearch] = useState(searchTerm);
  const [serverItems, setServerItems] = useState(null);
  const [serverTotal, setServerTotal] = useState(null);
  const [serverHasMore, setServerHasMore] = useState(false);
  const [serverStoreCounts, setServerStoreCounts] = useState(null);
  const [serverCategoryCounts, setServerCategoryCounts] = useState(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failedImageIds, setFailedImageIds] = useState(() => new Set());

  const handleImageError = useCallback((id) => {
    setFailedImageIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 200);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Busca inicial / ao trocar filtros no catálogo completo paginado (/api/vitrine/products)
  useEffect(() => {
    const ctrl = new AbortController();
    const params = new URLSearchParams({
      store: storeFilter,
      category: categoryFilter,
      q: debouncedSearch,
      sort: sortBy,
      offset: '0',
      limit: String(SITE_CONFIG.catalog.initialPageSize),
    });

    const loadFirstPage = async () => {
      setLoadingPage(true);
      try {
        const res = await fetch(`/api/vitrine/products?${params.toString()}`, {
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        setServerItems(Array.isArray(json.items) ? json.items : []);
        setServerTotal(Number(json.total) || 0);
        setServerHasMore(Boolean(json.hasMore));
        setServerStoreCounts(Array.isArray(json.storeCounts) ? json.storeCounts : []);
        setServerCategoryCounts(Array.isArray(json.categoryCounts) ? json.categoryCounts : []);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setServerItems(null);
        }
      } finally {
        if (!ctrl.signal.aborted) setLoadingPage(false);
      }
    };

    loadFirstPage();
    return () => ctrl.abort();
  }, [storeFilter, categoryFilter, debouncedSearch, sortBy, refreshKey]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !serverItems) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({
        store: storeFilter,
        category: categoryFilter,
        q: debouncedSearch,
        sort: sortBy,
        offset: String(serverItems.length),
        limit: String(SITE_CONFIG.catalog.pageStep),
      });
      const res = await fetch(`/api/vitrine/products?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const extra = Array.isArray(json.items) ? json.items : [];
      setServerItems((prev) => {
        const seen = new Set((prev || []).map((p) => p.id));
        const merged = [...(prev || [])];
        for (const it of extra) {
          if (!seen.has(it.id)) merged.push(it);
        }
        return merged;
      });
      setServerTotal(Number(json.total) || 0);
      setServerHasMore(Boolean(json.hasMore));
    } catch {
      // mantém itens já carregados se houver falha momentânea
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, serverItems, storeFilter, categoryFilter, debouncedSearch, sortBy]);

  const fallbackItems = useMemo(
    () =>
      [...terabyteItems, ...awinItems].filter(
        (it) => Boolean(it?.imageUrl) && !failedImageIds.has(it.id)
      ),
    [terabyteItems, awinItems, failedImageIds]
  );

  const visibleItems = useMemo(() => {
    const base = serverItems ?? fallbackItems.slice(0, SITE_CONFIG.catalog.initialPageSize);
    return base.filter((it) => Boolean(it?.imageUrl) && !failedImageIds.has(it.id));
  }, [serverItems, fallbackItems, failedImageIds]);

  const totalCount =
    serverTotal ?? catalogMeta?.totalProducts ?? fallbackItems.length;

  const storeOptions = useMemo(() => {
    const source = serverStoreCounts ?? catalogMeta?.stores ?? [];
    const totalAll = source.reduce((s, r) => s + (r.count || 0), 0) || totalCount;
    return [
      { name: 'Todas', count: totalAll },
      ...source,
    ];
  }, [serverStoreCounts, catalogMeta, totalCount]);

  const categoryOptions = useMemo(() => {
    const source = serverCategoryCounts ?? catalogMeta?.categories ?? [];
    return [
      { name: 'Todas', count: totalCount },
      ...source.slice(0, 14),
    ];
  }, [serverCategoryCounts, catalogMeta, totalCount]);

  const remainingCount = Math.max(0, totalCount - (serverItems?.length || visibleItems.length));

  return (
    <section id="ofertas" aria-label="Ofertas em destaque" className="space-y-5">
      {/* Cabeçalho clean + filtros discretos em linha */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Ofertas selecionadas
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {totalCount.toLocaleString('pt-BR')} produtos disponíveis com link oficial
            {lastUpdatedAt && !Number.isNaN(Date.parse(lastUpdatedAt))
              ? ` • Atualizado às ${new Date(lastUpdatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <select
            aria-label="Filtrar por loja"
            value={storeFilter}
            onChange={(e) => {
              setStoreFilter(e.target.value);
              setCategoryFilter('Todas');
            }}
            className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
          >
            {storeOptions.map((st) => (
              <option key={st.name} value={st.name}>
                {st.name === 'Todas' ? 'Todas as lojas' : st.name} ({Number(st.count).toLocaleString('pt-BR')})
              </option>
            ))}
          </select>

          <select
            id="vitrine-sort"
            aria-label="Ordenar ofertas"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
          >
            <option value="featured">Destaques</option>
            <option value="recent">Mais recentes (Ao vivo)</option>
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
            onClick={() => setCategoryFilter(cat.name)}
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
      {loadingPage && !serverItems ? (
        <div className="py-16 text-center">
          <RefreshCw className="w-6 h-6 text-[#FF7A00] animate-spin mx-auto mb-2" />
          <p className="text-xs text-slate-500">Carregando catálogo completo...</p>
        </div>
      ) : visibleItems.length === 0 ? (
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
          <div
            className={`grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5 transition-opacity ${
              loadingPage ? 'opacity-60' : 'opacity-100'
            }`}
          >
            {visibleItems.map((item) => (
              <ProductCard key={item.id} item={item} onImageError={handleImageError} />
            ))}
          </div>

          {serverHasMore && remainingCount > 0 && (
            <div className="pt-4 text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="inline-flex items-center justify-center gap-2 rounded-full border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 px-7 py-2.5 text-sm font-semibold text-slate-800 transition-colors"
              >
                {loadingMore && <RefreshCw className="w-4 h-4 animate-spin" />}
                <span>
                  Ver mais ofertas ({remainingCount.toLocaleString('pt-BR')})
                </span>
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
