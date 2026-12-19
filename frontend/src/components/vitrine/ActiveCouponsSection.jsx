import React, { useState, useMemo } from 'react';
import { Ticket, Copy, Check, ExternalLink, Clock, ChevronDown, ChevronUp } from 'lucide-react';

/**
 * Grade de cupons ativos AWIN com código verificável, cópia em 1 clique
 * e botão direto para aplicar na loja com `rel="noopener noreferrer sponsored"`.
 */
export default function ActiveCouponsSection({ coupons = [], searchTerm = '', onCopyNotify }) {
  const [copiedId, setCopiedId] = useState(null);
  const [showAll, setShowAll] = useState(false);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return coupons;
    return coupons.filter((c) =>
      `${c.store} ${c.code} ${c.description}`.toLowerCase().includes(q)
    );
  }, [coupons, searchTerm]);

  const visible = showAll || searchTerm.trim() ? filtered : filtered.slice(0, 8);

  if (!coupons.length || (searchTerm.trim() && filtered.length === 0)) {
    return null;
  }

  const handleCopy = async (coupon) => {
    try {
      await navigator.clipboard.writeText(coupon.code);
    } catch {
      // Fallback para contextos sem Clipboard API
      const ta = document.createElement('textarea');
      ta.value = coupon.code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedId(coupon.id);
    if (onCopyNotify) onCopyNotify(`Cupom "${coupon.code}" copiado!`);
    setTimeout(() => setCopiedId((curr) => (curr === coupon.id ? null : curr)), 2200);
  };

  return (
    <section
      id="cupons-ativos"
      aria-label="Cupons Ativos Verificados"
      className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center">
            <Ticket className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Cupons Ativos Hoje ({filtered.length})
            </h2>
            <p className="text-xs text-slate-500">
              Copie o código em 1 clique e aplique no carrinho pelo link oficial da loja
            </p>
          </div>
        </div>

        {!searchTerm.trim() && filtered.length > 8 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            {showAll ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>{showAll ? 'Mostrar menos' : `Ver todos (${filtered.length})`}</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {visible.map((coupon) => {
          const isCopied = copiedId === coupon.id;
          return (
            <div
              key={coupon.id}
              className="flex flex-col justify-between rounded-2xl border border-dashed border-emerald-300 bg-emerald-50/35 p-4 hover:border-emerald-500 hover:shadow-sm transition-all"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 truncate">
                    {coupon.store}
                  </span>
                  {coupon.expiryLabel && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 shrink-0">
                      <Clock className="w-3 h-3" />
                      até {coupon.expiryLabel}
                    </span>
                  )}
                </div>

                <p className="mt-2 text-xs text-slate-600 line-clamp-2 leading-relaxed">
                  {coupon.description}
                </p>
              </div>

              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  onClick={() => handleCopy(coupon)}
                  className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-extrabold border transition-all ${
                    isCopied
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-900 border-emerald-300 hover:bg-emerald-50'
                  }`}
                >
                  <span className="font-mono tracking-wider truncate">{coupon.code}</span>
                  <span className="inline-flex items-center gap-1 shrink-0">
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-emerald-600" />
                        Copiar
                      </>
                    )}
                  </span>
                </button>

                <a
                  href={coupon.affiliateUrl}
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                  data-affiliate-network="awin"
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0B1220] hover:bg-[#FF7A00] text-white px-3 py-2 text-xs font-bold transition-colors"
                >
                  <span>Aplicar na Loja</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
