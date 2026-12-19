import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, AlertCircle } from 'lucide-react';
import { SITE_CONFIG } from '../config/siteConfig';
import VitrineHero from './vitrine/VitrineHero';
import PartnerStoresStrip from './vitrine/PartnerStoresStrip';
import ActiveCouponsSection from './vitrine/ActiveCouponsSection';
import ShopeeDepartmentsSection from './vitrine/ShopeeDepartmentsSection';
import MultiStoreCatalogSection from './vitrine/MultiStoreCatalogSection';
import ComplianceFooter from './vitrine/ComplianceFooter';

/**
 * Página principal da Vitrine Web Pública PreçoSmart.
 * Consome `/api/vitrine` de forma independente (não depende do SQLite de comparação),
 * e orquestra os módulos reutilizáveis em `src/components/vitrine/`.
 */
export default function PublicVitrine({ onShowToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  const loadVitrine = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/vitrine');
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      setData(json);
    } catch {
      setError('Não foi possível carregar a Vitrine agora. Verifique se o servidor backend está ativo.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVitrine();
  }, [loadVitrine]);

  if (loading && !data) {
    return (
      <div className="py-24 text-center">
        <RefreshCw className="w-10 h-10 text-[#FF7A00] animate-spin mx-auto mb-4" />
        <h2 className="text-lg font-extrabold text-slate-900">
          Carregando ofertas verificadas...
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          Validando links oficiais das lojas parceiras e cupons ativos
        </p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="my-8 p-6 rounded-3xl bg-amber-50 border border-amber-200 text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <AlertCircle className="w-6 h-6 text-amber-600 shrink-0" />
          <div>
            <p className="text-sm font-bold">{error}</p>
            <p className="text-xs text-amber-700 mt-0.5">
              Rode o backend na porta 3001 para carregar os dados atualizados.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadVitrine}
          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 text-xs font-bold transition-colors shrink-0"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Tentar Novamente</span>
        </button>
      </div>
    );
  }

  const terabyteItems = data?.terabyte?.items || [];
  const awinItems = data?.awinDeals?.items || [];
  const coupons = data?.coupons?.items || [];
  const partnerStores = data?.partnerStores || [];
  const shopeeCategories = data?.shopeeCategories?.categories || [];

  const heroStats = {
    totalOffers: terabyteItems.length + awinItems.length,
    totalCoupons: coupons.length,
    totalStores: new Set([
      ...partnerStores.map((s) => s.name),
      ...awinItems.map((i) => i.store),
    ]).size,
    validLinks: data?.linkAudit?.validLinks || 0,
    totalLinks: data?.linkAudit?.totalLinks || 0,
  };

  return (
    <div className="space-y-8">
      <VitrineHero
        vipInviteUrl={data?.vipInviteUrl}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        stats={heroStats}
      />

      {SITE_CONFIG.sections.partnerStores && (
        <PartnerStoresStrip stores={partnerStores} />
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
          commissionRate={data?.shopeeCategories?.commissionRate || '3%'}
          searchTerm={searchTerm}
        />
      )}

      {SITE_CONFIG.sections.multiStoreCatalog && (
        <MultiStoreCatalogSection
          terabyteItems={terabyteItems}
          awinItems={awinItems}
          searchTerm={searchTerm}
        />
      )}

      {SITE_CONFIG.sections.complianceFooter && (
        <ComplianceFooter linkAudit={data?.linkAudit} updatedAt={data?.updatedAt} />
      )}
    </div>
  );
}
