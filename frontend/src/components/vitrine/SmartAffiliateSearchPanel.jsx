import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Copy,
  Check,
  MessageCircle,
  ShieldCheck,
  Search,
  RefreshCw,
  Link2,
} from 'lucide-react';
import {
  extractUrlFromInput,
  needsShortlinkExpansion,
  convertToOwnAffiliateLink,
  buildAffiliateStoreSearches,
} from '../../utils/affiliateSearchEngine';

/**
 * Painel de Busca Inteligente com Afiliado & Substituição Anti-Concorrente:
 * 1) Se o usuário colar QUALQUER link (inclusive de afiliado concorrente ou encurtado),
 *    desembrulha via /api/resolve-link (quando encurtado), remove o código do concorrente,
 *    aplica o link oficial PreçoSmart e exibe botão da loja + botão do grupo da categoria.
 * 2) Se o usuário pesquisar por NOME do produto, exibe botões de busca direta nas lojas
 *    oficiais JÁ com o link de afiliado PreçoSmart embutido + link da comunidade da categoria.
 */
export default function SmartAffiliateSearchPanel({
  searchTerm = '',
  communityGroups = [],
  onCopyNotify,
}) {
  const trimmed = String(searchTerm || '').trim();
  const pastedUrl = useMemo(() => extractUrlFromInput(trimmed), [trimmed]);
  const [resolving, setResolving] = useState(false);
  const [expandedUrl, setExpandedUrl] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
    setExpandedUrl(null);
    if (!pastedUrl || !needsShortlinkExpansion(pastedUrl)) {
      setResolving(false);
      return;
    }

    const ctrl = new AbortController();
    setResolving(true);

    fetch(`/api/resolve-link?url=${encodeURIComponent(pastedUrl)}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!ctrl.signal.aborted && json?.resolvedUrl) {
          setExpandedUrl(json.resolvedUrl);
        }
      })
      .catch(() => {
        // Fallback silencioso: tenta converter a URL original
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setResolving(false);
      });

    return () => ctrl.abort();
  }, [pastedUrl]);

  const convertedLink = useMemo(() => {
    if (!pastedUrl) return null;
    const candidate = expandedUrl || pastedUrl;
    return convertToOwnAffiliateLink(candidate, communityGroups);
  }, [pastedUrl, expandedUrl, communityGroups]);

  const storeSearchPack = useMemo(() => {
    if (!trimmed || pastedUrl || trimmed.length < 2) return null;
    return buildAffiliateStoreSearches(trimmed, communityGroups);
  }, [trimmed, pastedUrl, communityGroups]);

  if (!trimmed || (!pastedUrl && trimmed.length < 2)) return null;

  const handleCopyLink = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    if (onCopyNotify) onCopyNotify('Link oficial PreçoSmart copiado!');
    setTimeout(() => setCopied(false), 2200);
  };

  // MODO A: Link colado na barra de pesquisa (com substituição automática de afiliado concorrente)
  if (pastedUrl) {
    return (
      <section
        id="conversor-link"
        aria-label="Link oficial PreçoSmart convertido"
        className="rounded-2xl border border-amber-200/80 bg-gradient-to-r from-slate-950 via-slate-900 to-[#111827] text-white p-5 sm:p-6 shadow-lg"
      >
        {resolving ? (
          <div className="flex items-center gap-3 text-sm text-amber-200">
            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
            <span>Identificando a loja e gerando seu link oficial PreçoSmart...</span>
          </div>
        ) : convertedLink?.supported ? (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Link oficial {convertedLink.store}
                </span>
                {convertedLink.competitorReplaced && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 border border-amber-300/30 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                    Link atualizado com afiliado PreçoSmart
                  </span>
                )}
              </div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                Produto pronto para abrir com o link oficial do PreçoSmart
              </h2>
              <p className="text-xs text-slate-300 truncate max-w-2xl font-mono">
                {convertedLink.affiliateUrl}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <a
                href={convertedLink.affiliateUrl}
                target="_blank"
                rel="noopener noreferrer sponsored"
                data-affiliate-network={convertedLink.network}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#FF7A00] hover:bg-orange-500 text-white px-5 py-2.5 text-xs sm:text-sm font-bold shadow-md transition-colors"
              >
                <span>Abrir oferta na {convertedLink.store}</span>
                <ArrowUpRight className="w-4 h-4" />
              </a>

              <button
                type="button"
                onClick={() => handleCopyLink(convertedLink.affiliateUrl)}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 px-4 py-2.5 text-xs font-semibold transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copiado!' : 'Copiar link'}</span>
              </button>

              {convertedLink.communityGroup && (
                <a
                  href={convertedLink.communityGroup.inviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-4 py-2.5 text-xs font-bold transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Grupo {convertedLink.communityGroup.shortName}</span>
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-200">
              <Link2 className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>
                Esse link não é de uma das nossas lojas parceiras (ou é um encurtador fechado).
                Digite o <strong>nome do produto</strong> na busca acima para encontrar nas lojas oficiais com nosso link!
              </span>
            </div>
          </div>
        )}
      </section>
    );
  }

  // MODO B: Pesquisa por nome — atalhos diretos nas lojas parceiras JÁ com seu link de afiliado
  if (!storeSearchPack || !storeSearchPack.searches.length) return null;

  return (
    <section
      aria-label="Pesquisar direto nas lojas parceiras com link oficial"
      className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-900">
          <Search className="w-4 h-4 text-[#FF7A00] shrink-0" />
          <span>
            Pesquisar <span className="text-[#FF7A00]">“{trimmed}”</span> direto nas lojas oficiais:
          </span>
        </div>

        {storeSearchPack.communityGroup && (
          <a
            href={storeSearchPack.communityGroup.inviteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 px-3 py-1 text-xs font-bold transition-colors self-start sm:self-auto"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>Receber alertas em {storeSearchPack.communityGroup.shortName}</span>
          </a>
        )}
      </div>

      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar horizontal-fade-scroller pb-0.5">
        {storeSearchPack.searches.map((s) => (
          <a
            key={s.id}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer sponsored"
            data-affiliate-network={s.network}
            className="group inline-flex items-center gap-1.5 rounded-full bg-white border border-slate-200 hover:border-[#FF7A00] hover:bg-orange-50/40 px-3.5 py-2 text-xs font-bold text-slate-800 whitespace-nowrap transition-colors shadow-xs"
          >
            <span>Buscar na {s.store}</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#FF7A00] transition-colors" />
          </a>
        ))}
      </div>
    </section>
  );
}
