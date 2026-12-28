import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { ArrowUpRight, RefreshCw, MessageCircle, ExternalLink, X } from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';
import { fetchCatalogPage } from '../../utils/vitrineClient';
import { enhanceVitrineImageUrl, getStoreBrandMeta } from '../../utils/imageEnhance';

/**
 * Card de produto clean com DOIS links claros:
 * 1) Link oficial de afiliado do produto ("Ver oferta")
 * 2) Link direto para o grupo da Comunidade WhatsApp da categoria daquele produto
 */
function ProductCard({ item, onImageError }) {
  const [imgLoaded, setImgLoaded] = useState(false);
  if (!item?.imageUrl) return null;
  const communityUrl = item.communityInviteUrl || SITE_CONFIG.defaultVipInviteUrl;
  const communityShort = item.communityShortName || 'Grupo VIP';
  const enhancedSrc = enhanceVitrineImageUrl(item.imageUrl);
  const brand = getStoreBrandMeta(item.store);

  return (
    <article className="group flex flex-col bg-white rounded-2xl border border-slate-200/80 overflow-hidden hover:shadow-lg hover:border-slate-300 transition-all duration-200">
      <a
        href={item.affiliateUrl}
        target="_blank"
        rel="noopener noreferrer sponsored"
        data-affiliate-network={item.network}
        className="relative block w-full pt-[100%] bg-slate-50/90 overflow-hidden"
        aria-label={`Ver oferta: ${item.title}`}
      >
        {item.isLive && (
          <span className="absolute top-3 left-3 z-10 inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2.5 py-0.5 text-[10px] font-bold tracking-wide uppercase">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-200 animate-pulse" />
            Ao vivo
          </span>
        )}
        {item.discountPercent >= 10 && (
          <span className="absolute top-3 right-3 z-10 rounded-full bg-[#090D1A] text-white px-2.5 py-0.5 text-[11px] font-bold">
            -{item.discountPercent}%
          </span>
        )}

        <div className="absolute inset-0 p-2.5">
          <div
            className={`relative w-full h-full rounded-xl ring-1 ring-slate-200/60 flex items-center justify-center p-3.5 overflow-hidden transition-colors duration-300 ${
              imgLoaded ? 'bg-white' : 'img-skeleton-shimmer'
            }`}
          >
            <img
              src={enhancedSrc}
              alt={item.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              ref={(el) => {
                if (el && el.complete && el.naturalWidth > 0 && !imgLoaded) {
                  setImgLoaded(true);
                }
              }}
              onLoad={() => setImgLoaded(true)}
              onError={() => onImageError?.(item.id)}
              className="w-full h-full object-contain group-hover:scale-[1.04] transition-transform duration-300"
            />
          </div>
        </div>
      </a>

      <div className="flex flex-1 flex-col justify-between px-4 pb-4 pt-2.5 border-t border-slate-100">
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 truncate">
              <span
                aria-hidden="true"
                className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[8px] font-black shrink-0"
                style={{ backgroundColor: brand.bg, color: brand.fg }}
              >
                {brand.abbr}
              </span>
              <span className="truncate">{item.store}</span>
            </p>
            <span className="text-[10px] font-medium text-slate-400 truncate">
              {communityShort}
            </span>
          </div>
          <h3 className="mt-1 text-sm font-semibold text-slate-800 line-clamp-2 leading-snug min-h-[2.5rem]">
            {item.title}
          </h3>
          {item.couponCode && (
            <span className="mt-1.5 inline-block rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800 font-mono">
              Cupom: {item.couponCode}
            </span>
          )}
        </div>

        <div className="mt-3 pt-2 space-y-2">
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
            className="w-full inline-flex items-center justify-center gap-1 rounded-xl bg-[#090D1A] hover:bg-[#FF7A00] text-white py-2.5 px-3 text-xs font-bold transition-colors"
          >
            <span>Ver oferta</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </a>

          <a
            href={communityUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/80 py-1.5 px-2.5 text-[11px] font-bold transition-colors"
            title={`Entrar no grupo ${item.category || communityShort} no WhatsApp`}
          >
            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Grupo {communityShort}</span>
          </a>
        </div>
      </div>
    </article>
  );
}

/**
 * Catálogo unificado organizado nas 5 Categorias Oficiais da Comunidade (zero duplicatas),
 * sincronizado com a barra de Lojas Parceiras e a seção da Comunidade.
 */
export default function MultiStoreCatalogSection({
  terabyteItems = [],
  awinItems = [],
  catalogMeta = null,
  partnerStores = [],
  communityGroups = [],
  storeFilter = 'Todas',
  onStoreFilterChange,
  categoryFilter = 'Todas',
  onCategoryFilterChange,
  searchTerm = '',
  refreshKey = 0,
  lastUpdatedAt = null,
}) {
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

  useEffect(() => {
    const ctrl = new AbortController();

    const loadFirstPage = async () => {
      setLoadingPage(true);
      try {
        const json = await fetchCatalogPage({
          store: storeFilter,
          category: categoryFilter,
          q: debouncedSearch,
          sort: sortBy,
          offset: 0,
          limit: SITE_CONFIG.catalog.initialPageSize,
          signal: ctrl.signal,
        });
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
      const json = await fetchCatalogPage({
        store: storeFilter,
        category: categoryFilter,
        q: debouncedSearch,
        sort: sortBy,
        offset: serverItems.length,
        limit: SITE_CONFIG.catalog.pageStep,
      });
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
      // mantém itens carregados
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
    return [{ name: 'Todas', count: totalAll }, ...source];
  }, [serverStoreCounts, catalogMeta, totalCount]);

  const categoryOptions = useMemo(() => {
    const source = serverCategoryCounts ?? catalogMeta?.categories ?? [];
    const totalAll = source.reduce((s, r) => s + (r.count || 0), 0) || totalCount;
    return [{ name: 'Todas', count: totalAll }, ...source];
  }, [serverCategoryCounts, catalogMeta, totalCount]);

  const activeCommunityGroup = useMemo(() => {
    if (categoryFilter === 'Todas') return null;
    const list = communityGroups.length ? communityGroups : SITE_CONFIG.communityGroups;
    return list.find((g) => g.name === categoryFilter) || null;
  }, [categoryFilter, communityGroups]);

  const activePartnerStoreObj = useMemo(() => {
    if (storeFilter === 'Todas') return null;
    return partnerStores.find(
      (s) => s.catalogStoreName === storeFilter || s.name === storeFilter
    ) || null;
  }, [storeFilter, partnerStores]);

  const remainingCount = Math.max(0, totalCount - (serverItems?.length || visibleItems.length));

  return (
    <section id="ofertas" aria-label="Ofertas por categoria" className="space-y-5">
      {/* Cabeçalho + filtros de loja e ordenação */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Catálogo completo por categoria
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {totalCount.toLocaleString('pt-BR')} produtos verificados com link oficial + grupo da categoria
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
              onStoreFilterChange?.(e.target.value);
              onCategoryFilterChange?.('Todas');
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

      {/* Abas limpas das 5 Categorias Oficiais da Comunidade (zero duplicatas!) */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar horizontal-fade-scroller pb-1">
        {categoryOptions.map((cat) => {
          const isSelected = categoryFilter === cat.name;
          return (
            <button
              key={cat.name}
              type="button"
              onClick={() => onCategoryFilterChange?.(cat.name)}
              className={`px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                isSelected
                  ? 'bg-[#090D1A] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 hover:text-slate-950'
              }`}
            >
              <span>{cat.name === 'Todas' ? 'Todas as categorias' : cat.name}</span>
              {Number(cat.count) > 0 && (
                <span className={`text-[10px] ${isSelected ? 'text-amber-300' : 'text-slate-400'}`}>
                  {Number(cat.count).toLocaleString('pt-BR')}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Faixa contextual quando uma loja ou categoria está filtrada */}
      {(activeCommunityGroup || activePartnerStoreObj) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-700">
            {activePartnerStoreObj && (
              <span className="inline-flex items-center gap-1.5 font-semibold">
                Loja filtrada: <strong className="text-slate-950">{storeFilter}</strong>
                <button
                  type="button"
                  onClick={() => onStoreFilterChange?.('Todas')}
                  aria-label="Limpar filtro de loja"
                  className="p-0.5 rounded-full hover:bg-slate-200 text-slate-500"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            )}
            {activeCommunityGroup && (
              <span className="text-slate-600">
                Quer receber as melhores quedas de preço de{' '}
                <strong className="text-slate-900">{activeCommunityGroup.name}</strong> direto no celular?
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activePartnerStoreObj && (
              <a
                href={activePartnerStoreObj.url}
                target="_blank"
                rel="noopener noreferrer sponsored"
                data-affiliate-network={activePartnerStoreObj.network}
                className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-300 hover:border-[#FF7A00] text-slate-800 px-3.5 py-1.5 font-bold transition-colors"
              >
                <span>Ir para {activePartnerStoreObj.name}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {activeCommunityGroup && (
              <a
                href={activeCommunityGroup.inviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-3.5 py-1.5 font-bold transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Entrar no grupo {activeCommunityGroup.shortName}</span>
              </a>
            )}
          </div>
        </div>
      )}

      {/* Grade de produtos */}
      {loadingPage && !serverItems ? (
        <div className="py-16 text-center">
          <RefreshCw className="w-6 h-6 text-[#FF7A00] animate-spin mx-auto mb-2" />
          <p className="text-xs text-slate-500">Carregando catálogo completo...</p>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="py-14 text-center rounded-2xl border border-slate-200 bg-slate-50/50 px-4">
          <p className="text-sm font-semibold text-slate-700">
            Nenhum item exato no catálogo local para essa busca.
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Use os botões de busca direta nas lojas oficiais acima — todos já carregam o link oficial do PreçoSmart!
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
