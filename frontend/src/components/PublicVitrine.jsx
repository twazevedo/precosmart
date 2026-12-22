import React, { useState, useEffect, useCallback, useRef } from 'react';
import { RefreshCw, AlertCircle } from 'lucide-react';
import { SITE_CONFIG } from '../config/siteConfig';
import VitrineHero from './vitrine/VitrineHero';
import PartnerStoresStrip from './vitrine/PartnerStoresStrip';
import ActiveCouponsSection from './vitrine/ActiveCouponsSection';
import ShopeeDepartmentsSection from './vitrine/ShopeeDepartmentsSection';
import MultiStoreCatalogSection from './vitrine/MultiStoreCatalogSection';
import ComplianceFooter from './vitrine/ComplianceFooter';

const AUTO_POLL_MS = 3 * 60 * 1000; // Atualiza as ofertas silenciosamente a cada 3 minutos

/**
 * Vitrine Web Clean do PreçoSmart — ordem pensada como loja real com auto-atualização silenciosa:
 * Banner -> Lojas Parceiras -> Ofertas Selecionadas -> Cupons -> Shopee -> Transparência
 */
export default function PublicVitrine({ onShowToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const lastFetchedRef = useRef(0);

  const loadVitrine = useCallback(async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      setError(null);
      const res = await fetch('/api/vitrine');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json);
      lastFetchedRef.current = Date.now();
    } catch {
      if (!silent) {
        setError('Não foi possível carregar as ofertas agora. Verifique se o servidor está ativo.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVitrine();

    // Auto-atualização silenciosa em segundo plano (3 min) + ao voltar para a aba do site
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
  const coupons = data?.coupons?.items || [];
  const partnerStores = data?.partnerStores || [];
  const shopeeCategories = data?.shopeeCategories?.categories || [];

  const totalCatalogCount =
    data?.catalogMeta?.totalProducts ?? terabyteItems.length + awinItems.length;

  return (
    <div className="space-y-12 sm:space-y-14">
      <VitrineHero
        vipInviteUrl={data?.vipInviteUrl}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        totalOffers={totalCatalogCount}
      />

      {SITE_CONFIG.sections.partnerStores && (
        <PartnerStoresStrip stores={partnerStores} />
      )}

      {SITE_CONFIG.sections.multiStoreCatalog && (
        <MultiStoreCatalogSection
          terabyteItems={terabyteItems}
          awinItems={awinItems}
          catalogMeta={data?.catalogMeta}
          searchTerm={searchTerm}
          refreshKey={refreshKey}
          lastUpdatedAt={data?.freshness?.liveSyncedAt || data?.updatedAt}
        />
      )}

      {SITE_CONFIG.sections.activeCoupons && (
        <ActiveCouponsSection
          coupons={coupons}
          searchTerm={searchTerm}
          onCopyNotify={(msg) => onShowToast && onShowToast(msg)}
        />
      )}

      {SITE_CONFIG.sections.shopeeDepartments && (
        <ShopeeDepartmentsSection
          categories={shopeeCategories}
          searchTerm={searchTerm}
        />
      )}

      {SITE_CONFIG.sections.complianceFooter && (
        <ComplianceFooter linkAudit={data?.linkAudit} updatedAt={data?.updatedAt} />
      )}
    </div>
  );
}
