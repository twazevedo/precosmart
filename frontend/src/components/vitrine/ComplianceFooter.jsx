import React from 'react';
import { ShieldCheck, Info, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';

/**
 * Seção de transparência legal e conformidade com os programas de afiliados
 * (Amazon Associates, TerabyteShop Regras 8.3/8.4, Shopee, AWIN, ML, Magalu e Boticário).
 */
export default function ComplianceFooter({ linkAudit, updatedAt }) {
  const { legal } = SITE_CONFIG;

  const formattedDate = updatedAt
    ? new Date(updatedAt).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <section
      id="transparencia-afiliados"
      aria-label="Aviso de Transparência e Conformidade Legal"
      className="rounded-3xl bg-[#0B1220] text-slate-300 p-6 sm:p-8 border border-slate-800 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
          <h2 className="text-sm sm:text-base font-extrabold text-white">
            Transparência &amp; Aviso Legal de Afiliados
          </h2>
        </div>

        {linkAudit && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-full px-3 py-1">
            <RefreshCw className="w-3 h-3" />
            {linkAudit.validLinks}/{linkAudit.totalLinks} links auditados
            {formattedDate ? ` • ${formattedDate}` : ''}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-5 text-xs leading-relaxed">
        <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
          <div className="flex items-center gap-1.5 text-orange-300 font-bold mb-1.5">
            <Info className="w-4 h-4 shrink-0" />
            <span>Curadoria Independente</span>
          </div>
          <p>{legal.independenceNotice}</p>
          <p className="mt-2 font-semibold text-white">{legal.amazonDisclosure}</p>
        </div>

        <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
          <div className="flex items-center gap-1.5 text-sky-300 font-bold mb-1.5">
            <ImageIcon className="w-4 h-4 shrink-0" />
            <span>Uso de Imagens Oficiais</span>
          </div>
          <p>{legal.imagesNotice}</p>
        </div>

        <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
          <div className="flex items-center gap-1.5 text-emerald-300 font-bold mb-1.5">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Preços &amp; Segurança</span>
          </div>
          <p>{legal.pricesNotice}</p>
        </div>
      </div>
    </section>
  );
}
