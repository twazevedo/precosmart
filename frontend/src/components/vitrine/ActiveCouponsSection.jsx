import React, { useState, useMemo } from 'react';
import { Copy, Check, ArrowUpRight } from 'lucide-react';
import { getStoreBrandMeta } from '../../utils/imageEnhance';

/**
 * Seção clean de cupons ativos AWIN — bordas leves, cópia em 1 clique e botão discreto.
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

  const visible = showAll || searchTerm.trim() ? filtered : filtered.slice(0, 6);

  if (!coupons.length || (searchTerm.trim() && filtered.length === 0)) {
    return null;
  }

  const handleCopy = async (coupon) => {
    try {
      await navigator.clipboard.writeText(coupon.code);
    } catch {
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
    <section id="cupons" aria-label="Cupons Ativos" className="space-y-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Cupons ativos
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Copie o código e aplique direto no carrinho da loja
          </p>
        </div>

        {!searchTerm.trim() && filtered.length > 6 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="text-xs font-semibold text-slate-700 hover:text-slate-950 underline underline-offset-4 shrink-0"
          >
            {showAll ? 'Mostrar menos' : `Ver todos (${filtered.length})`}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {visible.map((coupon) => {
          const isCopied = copiedId === coupon.id;
          const brand = getStoreBrandMeta(coupon.store);
          return (
            <div
              key={coupon.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/50 p-5 hover:bg-white hover:shadow-sm transition-all"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className="w-6 h-6 rounded-lg inline-flex items-center justify-center text-[10px] font-black shrink-0 shadow-xs"
                      style={{ backgroundColor: brand.bg, color: brand.fg }}
                    >
                      {brand.abbr}
                    </span>
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {coupon.store}
                    </span>
                  </div>
                  {coupon.expiryLabel && (
                    <span className="text-[11px] text-slate-400">
                      até {coupon.expiryLabel}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-slate-600 line-clamp-2 leading-relaxed">
                  {coupon.description}
                </p>
              </div>

              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(coupon)}
                  className={`flex-1 inline-flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs font-bold border transition-colors ${
                    isCopied
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-900 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  <span className="font-mono tracking-wider truncate">{coupon.code}</span>
                  {isCopied ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                </button>

                <a
                  href={coupon.affiliateUrl}
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                  data-affiliate-network="awin"
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-900 hover:bg-[#FF7A00] text-white px-3.5 py-2 text-xs font-bold transition-colors shrink-0"
                >
                  <span>Usar</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
