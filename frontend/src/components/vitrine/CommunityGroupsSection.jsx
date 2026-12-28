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
  hardware_gamer: {
    Icon: Cpu,
    banner: '/images/categories/cat-hardware.jpg',
    pill: 'bg-indigo-500/90 text-white',
    ring: 'hover:border-indigo-300',
  },
  moda_calcados: {
    Icon: Shirt,
    banner: '/images/categories/cat-moda.jpg',
    pill: 'bg-orange-500/90 text-white',
    ring: 'hover:border-orange-300',
  },
  casa_eletro: {
    Icon: Home,
    banner: '/images/categories/cat-casa.jpg',
    pill: 'bg-amber-500/90 text-slate-950',
    ring: 'hover:border-amber-300',
  },
  beleza_cuidados: {
    Icon: Sparkles,
    banner: '/images/categories/cat-beleza.jpg',
    pill: 'bg-rose-500/90 text-white',
    ring: 'hover:border-rose-300',
  },
  shopee_cupons: {
    Icon: Tag,
    banner: '/images/categories/cat-shopee.jpg',
    pill: 'bg-emerald-500/90 text-slate-950',
    ring: 'hover:border-emerald-300',
  },
};

/**
 * Hub oficial dos 5 Grupos por Categoria da Comunidade PreçoSmart no WhatsApp + Card Grupo VIP Geral (grade 3×2 equilibrada).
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

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {list.map((g) => {
          const vis = GROUP_VISUAL[g.id] || GROUP_VISUAL.shopee_cupons;
          const Icon = vis.Icon;
          return (
            <div
              key={g.id}
              className={`group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white overflow-hidden hover:shadow-lg transition-all ${vis.ring}`}
            >
              <div>
                {/* Banner 16:9 Studio exclusivo da categoria */}
                <div className="relative h-36 sm:h-40 w-full bg-[#090D1A] overflow-hidden">
                  <img
                    src={vis.banner}
                    alt={`Banner da categoria ${g.name}`}
                    loading="lazy"
                    decoding="async"
                    width="960"
                    height="540"
                    className="w-full h-full object-cover object-center group-hover:scale-[1.04] transition-transform duration-500"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-[#090D1A]/85 via-[#090D1A]/20 to-transparent"
                  />
                  <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full backdrop-blur-sm px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide shadow-xs bg-[#090D1A]/75 text-white border border-white/15">
                    <Icon className="w-3 h-3 text-[#FF7A00]" />
                    <span>WhatsApp Grátis</span>
                  </div>
                  {Number(g.count) > 0 && (
                    <span className="absolute top-3 right-3 rounded-full bg-white/90 text-slate-900 px-2.5 py-0.5 text-[10px] font-bold shadow-xs">
                      {Number(g.count).toLocaleString('pt-BR')} ofertas
                    </span>
                  )}
                  <h3 className="absolute bottom-3 left-4 right-4 text-base font-extrabold text-white drop-shadow-xs">
                    {g.name}
                  </h3>
                </div>

                <div className="px-4 pt-3.5">
                  <p className="text-xs text-slate-600 leading-relaxed min-h-[2.5rem]">
                    {g.description}
                  </p>
                </div>
              </div>

              <div className="mt-4 px-4 pb-4 pt-3 border-t border-slate-100 flex items-center gap-2">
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

        {/* 6º Card — Grupo VIP Geral fechando a grade 3×2 sem espaços vazios */}
        <div className="group flex flex-col justify-between rounded-2xl border border-emerald-200 bg-gradient-to-b from-white to-emerald-50/35 overflow-hidden hover:shadow-lg hover:border-emerald-300 transition-all">
          <div>
            <div className="relative h-36 sm:h-40 w-full bg-[#070B16] overflow-hidden">
              <img
                src="/images/categories/cat-vip.jpg"
                alt="Banner Grupo VIP Geral PreçoSmart"
                loading="lazy"
                decoding="async"
                width="960"
                height="540"
                className="w-full h-full object-cover object-center group-hover:scale-[1.04] transition-transform duration-500"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#070B16]/90 via-[#070B16]/25 to-transparent"
              />
              <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-amber-400 text-slate-950 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide shadow-xs">
                <Crown className="w-3 h-3" />
                <span>Destaque VIP</span>
              </div>
              <span className="absolute top-3 right-3 rounded-full bg-emerald-500 text-slate-950 px-2.5 py-0.5 text-[10px] font-extrabold shadow-xs">
                24h ao vivo
              </span>
              <h3 className="absolute bottom-3 left-4 right-4 text-base font-extrabold text-white drop-shadow-xs">
                Grupo VIP Geral • Todas as Ofertas
              </h3>
            </div>

            <div className="px-4 pt-3.5">
              <p className="text-xs text-slate-600 leading-relaxed min-h-[2.5rem]">
                Quer receber as melhores quedas de preço, cupons relâmpago e bugs de todas as lojas em um único lugar? Entre no VIP principal!
              </p>
            </div>
          </div>

          <div className="mt-4 px-4 pb-4 pt-3 border-t border-emerald-100 flex items-center gap-2">
            <a
              href={mainVip}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#090D1A] hover:bg-emerald-600 text-white py-2 px-3 text-xs font-bold transition-colors"
            >
              <Crown className="w-3.5 h-3.5 text-amber-300" />
              <span>Entrar no Grupo VIP Geral</span>
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
