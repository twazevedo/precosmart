import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';

/**
 * Aviso legal clean e transparente de programas de afiliados.
 * Mantém conformidade total (Amazon Associates, Terabyte Regras 8.3/8.4, Shopee, AWIN, ML, Magalu, Boticário)
 * sem pesar visualmente o rodapé da loja.
 */
export default function ComplianceFooter({ linkAudit, updatedAt }) {
  const { legal } = SITE_CONFIG;

  const formattedDate = updatedAt
    ? new Date(updatedAt).toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : null;

  return (
    <section
      id="transparencia"
      aria-label="Aviso Legal e Transparência de Afiliados"
      className="rounded-2xl bg-slate-50 border border-slate-200/80 p-6 sm:p-8 text-xs text-slate-600 leading-relaxed"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="inline-flex items-center gap-2 font-bold text-slate-900 text-sm">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>Transparência &amp; Aviso Legal</span>
        </div>
        {linkAudit && (
          <span className="text-[11px] font-medium text-slate-500">
            {linkAudit.validLinks}/{linkAudit.totalLinks} links verificados
            {formattedDate ? ` • ${formattedDate}` : ''}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <p>
          <strong className="text-slate-800">Curadoria independente.</strong>{' '}
          {legal.independenceNotice}{' '}
          <strong className="text-slate-800">{legal.amazonDisclosure}</strong>
        </p>
        <p>
          <strong className="text-slate-800">Imagens oficiais.</strong>{' '}
          {legal.imagesNotice}
        </p>
        <p>
          <strong className="text-slate-800">Preços e estoque.</strong>{' '}
          {legal.pricesNotice}
        </p>
      </div>
    </section>
  );
}
