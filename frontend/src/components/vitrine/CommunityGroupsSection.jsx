import React from 'react';
import {
  Cpu,
  Shirt,
  Home,
  Sparkles,
  Tag,
  MessageCircle,
  Filter,
  Crown,
} from 'lucide-react';
import { SITE_CONFIG } from '../../config/siteConfig';

const GROUP_VISUAL = {
  hardware_gamer: { Icon: Cpu, accent: 'bg-indigo-50 text-indigo-700 border-indigo-200/70' },
  moda_calcados: { Icon: Shirt, accent: 'bg-orange-50 text-orange-700 border-orange-200/70' },
  casa_eletro: { Icon: Home, accent: 'bg-amber-50 text-amber-800 border-amber-200/70' },
  beleza_cuidados: { Icon: Sparkles, accent: 'bg-rose-50 text-rose-700 border-rose-200/70' },
  shopee_cupons: { Icon: Tag, accent: 'bg-emerald-50 text-emerald-800 border-emerald-200/70' },
};

/**
 * Hub oficial dos 5 Grupos por Categoria da Comunidade PreçoSmart no WhatsApp + Grupo VIP Principal.
 */
export default function CommunityGroupsSection({
  groups = [],
  vipInviteUrl,
  onFilterCategory,
}) {
  const list = groups.length ? groups : SITE_CONFIG.communityGroups;
  const mainVip = vipInviteUrl || SITE_CONFIG.defaultVipInviteUrl;

  return (
    <section
      id="comunidade"
      aria-label="Comunidade PreçoSmart no WhatsApp por categoria"
      className="vitrine-below-fold space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-emerald-600">
            Comunidade Oficial no WhatsApp
          </span>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 mt-0.5">
            Escolha o grupo da sua categoria
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Receba apenas as promoções que você realmente quer comprar — 100% grátis e sem spam
          </p>
        </div>

        <a
          href={mainVip}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-2 rounded-full bg-[#090D1A] hover:bg-slate-800 text-white px-5 py-2.5 text-xs font-bold transition-colors shrink-0 self-start sm:self-auto"
        >
          <Crown className="w-3.5 h-3.5 text-amber-300" />
          <span>Entrar no Grupo VIP Geral</span>
        </a>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {list.map((g) => {
          const vis = GROUP_VISUAL[g.id] || GROUP_VISUAL.shopee_cupons;
          const Icon = vis.Icon;
          return (
            <div
              key={g.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 hover:shadow-md hover:border-slate-300 transition-all"
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <div className={`w-10 h-10 rounded-xl border flex items-center justify-center ${vis.accent}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                  {Number(g.count) > 0 && (
                    <span className="text-[11px] font-semibold text-slate-400">
                      {Number(g.count).toLocaleString('pt-BR')} ofertas no site
                    </span>
                  )}
                </div>

                <h3 className="mt-3.5 text-base font-extrabold text-slate-900">
                  {g.name}
                </h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  {g.description}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-2">
                <a
                  href={g.inviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 py-2 px-3 text-xs font-bold transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Entrar no grupo</span>
                </a>

                {typeof onFilterCategory === 'function' && (
                  <button
                    type="button"
                    onClick={() => onFilterCategory(g.name)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 hover:border-slate-400 bg-slate-50 hover:bg-white text-slate-700 py-2 px-3 text-xs font-semibold transition-colors"
                  >
                    <Filter className="w-3.5 h-3.5" />
                    <span>Ver produtos</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
