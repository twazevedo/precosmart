import React, { useState, useEffect, useCallback, useRef } from 'react';
import { RefreshCw, AlertCircle } from 'lucide-react';
import { SITE_CONFIG } from '../config/siteConfig';
import VitrineHero from './vitrine/VitrineHero';
import SmartAffiliateSearchPanel from './vitrine/SmartAffiliateSearchPanel';
import PartnerStoresStrip from './vitrine/PartnerStoresStrip';
import HotDealsSection from './vitrine/HotDealsSection';
import MultiStoreCatalogSection from './vitrine/MultiStoreCatalogSection';
import CommunityGroupsSection from './vitrine/CommunityGroupsSection';
import ActiveCouponsSection from './vitrine/ActiveCouponsSection';
import ShopeeDepartmentsSection from './vitrine/ShopeeDepartmentsSection';
import ComplianceFooter from './vitrine/ComplianceFooter';
import { fetchVitrinePayload } from '../utils/vitrineClient';
import { extractUrlFromInput } from '../utils/affiliateSearchEngine';

const AUTO_POLL_MS = 3 * 60 * 1000;

/**
 * Vitrine Web Organizada do PreçoSmart (Especial Virada / Saldão de Ano Novo):
 * Hero + Busca/Conversor de Links -> Lojas Parceiras (filtra catálogo) -> Ofertas Quentes
 * -> Catálogo nas 5 Categorias Oficiais -> Comunidade WhatsApp -> Cupons -> Shopee -> Transparência
 */
export default function PublicVitrine({ onShowToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [storeFilter, setStoreFilter] = useState('Todas');
  const [categoryFilter, setCategoryFilter] = useState('Todas');
  const [refreshKey, setRefreshKey] = useState(0);
  const lastFetchedRef = useRef(0);

  const loadVitrine = useCallback(async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      setError(null);
      const json = await fetchVitrinePayload();
      setData(json);
      lastFetchedRef.current = Date.now();
    } catch {
      if (!silent) {
        setError('Não foi possível carregar as ofertas agora. Tente atualizar a página.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVitrine();

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadVitrine({ silent: true });
        setRefreshKey((k) => k + 1);
      }
    }, AUTO_POLL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchedRef.current > 60 * 1000) {
        loadVitrine({ silent: true });
        setRefreshKey((k) => k + 1);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadVitrine]);

  const scrollToSection = useCallback((sectionId) => {
    const el = document.getElementById(sectionId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleSelectPartnerStore = useCallback(
    (storeName) => {
      setStoreFilter(storeName);
      setCategoryFilter('Todas');
      if (storeName !== 'Todas') scrollToSection('ofertas');
    },
    [scrollToSection]
  );

  const handleFilterCategoryFromCommunity = useCallback(
    (categoryName) => {
      setStoreFilter('Todas');
      setCategoryFilter(categoryName);
      scrollToSection('ofertas');
    },
    [scrollToSection]
  );

  const handleSearchSubmit = useCallback(
    (term) => {
      const t = String(term || '').trim();
      if (!t) return;
      if (extractUrlFromInput(t)) {
        scrollToSection('conversor-link');
      } else {
        scrollToSection('ofertas');
      }
    },
    [scrollToSection]
  );

  if (loading && !data) {
    return (
      <div className="py-28 text-center">
        <RefreshCw className="w-8 h-8 text-[#FF7A00] animate-spin mx-auto mb-3" />
        <p className="text-sm font-medium text-slate-500">Carregando ofertas...</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="my-10 p-6 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
          <p className="text-sm font-medium">{error}</p>
        </div>
        <button
          type="button"
          onClick={loadVitrine}
          className="inline-flex items-center gap-1.5 rounded-full bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 text-xs font-bold shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Tentar novamente</span>
        </button>
      </div>
    );
  }

  const terabyteItems = data?.terabyte?.items || [];
  const awinItems = data?.awinDeals?.items || [];
  const hotDealsItems = data?.liveDeals?.items || [];
  const coupons = data?.coupons?.items || [];
  const partnerStores = data?.partnerStores || [];
  const shopeeCategories = data?.shopeeCategories?.categories || [];
  const communityGroups =
    Array.isArray(data?.communityGroups) && data.communityGroups.length
      ? data.communityGroups
      : SITE_CONFIG.communityGroups;

  const totalCatalogCount =
    data?.catalogMeta?.totalProducts ?? terabyteItems.length + awinItems.length;

  // Se o usuário colou um link na busca, não deixa o catálogo vazio filtrando pela URL crua
  const catalogSearchTerm = extractUrlFromInput(searchTerm) ? '' : searchTerm;

  return (
    <div className="space-y-10 sm:space-y-12">
      <VitrineHero
        vipInviteUrl={data?.vipInviteUrl}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        onSearchSubmit={handleSearchSubmit}
        totalOffers={totalCatalogCount}
      />

      <SmartAffiliateSearchPanel
        searchTerm={searchTerm}
        communityGroups={communityGroups}
        onCopyNotify={(msg) => onShowToast && onShowToast(msg)}
      />

      {SITE_CONFIG.sections.partnerStores && (
        <PartnerStoresStrip
          stores={partnerStores}
          activeStore={storeFilter}
          onSelectStore={handleSelectPartnerStore}
        />
      )}

      {SITE_CONFIG.sections.hotDeals && (
        <HotDealsSection items={hotDealsItems} searchTerm={catalogSearchTerm} />
      )}

      {SITE_CONFIG.sections.multiStoreCatalog && (
        <MultiStoreCatalogSection
          terabyteItems={terabyteItems}
          awinItems={awinItems}
          catalogMeta={data?.catalogMeta}
          partnerStores={partnerStores}
          communityGroups={communityGroups}
          storeFilter={storeFilter}
          onStoreFilterChange={setStoreFilter}
          categoryFilter={categoryFilter}
          onCategoryFilterChange={setCategoryFilter}
          searchTerm={catalogSearchTerm}
          refreshKey={refreshKey}
          lastUpdatedAt={data?.freshness?.liveSyncedAt || data?.updatedAt}
        />
      )}

      {SITE_CONFIG.sections.communityGroups && (
        <CommunityGroupsSection
          groups={communityGroups}
          vipInviteUrl={data?.vipInviteUrl}
          onFilterCategory={handleFilterCategoryFromCommunity}
        />
      )}

      {SITE_CONFIG.sections.activeCoupons && (
        <div className="vitrine-below-fold">
          <ActiveCouponsSection
            coupons={coupons}
            searchTerm={catalogSearchTerm}
            onCopyNotify={(msg) => onShowToast && onShowToast(msg)}
          />
        </div>
      )}

      {SITE_CONFIG.sections.shopeeDepartments && (
        <div className="vitrine-below-fold">
          <ShopeeDepartmentsSection
            categories={shopeeCategories}
            searchTerm={catalogSearchTerm}
          />
        </div>
      )}

      {SITE_CONFIG.sections.complianceFooter && (
        <div className="vitrine-below-fold">
          <ComplianceFooter linkAudit={data?.linkAudit} updatedAt={data?.updatedAt} />
        </div>
      )}
    </div>
  );
}
