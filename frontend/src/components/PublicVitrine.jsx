import React, { useState, useEffect, useMemo } from 'react';
import { Search, ExternalLink, Flame, MessageCircle, ShoppingBag, Cpu, ChevronDown, ChevronUp } from 'lucide-react';

export default function PublicVitrine() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState('Todas');
  const [searchTerm, setSearchTerm] = useState('');
  const [showAllShopee, setShowAllShopee] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(24);

  useEffect(() => {
    let active = true;
    fetch('/api/vitrine')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && json) setData(json);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const categories = useMemo(() => {
    const counts = data?.terabyte?.categoryCounts || {};
    return ['Todas', ...Object.keys(counts)];
  }, [data]);

  const filteredTerabyte = useMemo(() => {
    const items = data?.terabyte?.items || [];
    const q = searchTerm.trim().toLowerCase();
    return items.filter((it) => {
      if (selectedCategory !== 'Todas' && it.category !== selectedCategory) return false;
      if (q && !`${it.title} ${it.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, selectedCategory, searchTerm]);

  const shopeeList = useMemo(() => {
    const all = data?.shopeeCategories?.categories || [];
    return showAllShopee ? all : all.filter((c) => c.featured);
  }, [data, showAllShopee]);

  if (loading) {
    return (
      <div className="py-16 text-center text-slate-500 text-sm">
        Carregando Vitrine VIP (TerabyteShop + Departamentos Shopee)...
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Hero Banner Link na Bio */}
      <section className="rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-orange-950 text-white p-6 sm:p-8 shadow-xl border border-orange-500/20">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-orange-500/20 text-orange-300 border border-orange-400/30 mb-3">
              <Flame className="w-3.5 h-3.5" /> Vitrine Oficial PreçoSmart
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Ofertas Reais de Hardware, Shopee, Mercado Livre e Amazon
            </h1>
            <p className="text-sm text-slate-300 mt-2">
              Links diretos verificados com desconto real à vista. Entre gratuitamente no Grupo VIP do WhatsApp para receber alertas antes do estoque acabar.
            </p>
          </div>
          {data?.vipInviteUrl && (
            <a
              href={data.vipInviteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-sm shadow-lg shadow-emerald-500/25 transition-all shrink-0"
            >
              <MessageCircle className="w-5 h-5" />
              <span>Entrar Grátis no Grupo VIP</span>
            </a>
          )}
        </div>
      </section>

      {/* 30 Departamentos Shopee */}
      <section className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Departamentos Shopee com Ofertas</h2>
              <p className="text-xs text-slate-500">
                {data?.shopeeCategories?.totalCategories || 0} categorias oficiais direto no app da Shopee com Frete Grátis
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowAllShopee((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            {showAllShopee ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>{showAllShopee ? 'Mostrar destaques' : `Ver todos os ${data?.shopeeCategories?.totalCategories || 30} departamentos`}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
          {shopeeList.map((cat) => (
            <a
              key={cat.key}
              href={cat.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 hover:border-orange-400 hover:bg-orange-50/50 transition-all"
            >
              <span className="text-xs font-semibold text-slate-800 group-hover:text-orange-700 truncate">
                {cat.emoji} {cat.label}
              </span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-orange-600 shrink-0" />
            </a>
          ))}
        </div>
      </section>

      {/* Catálogo TerabyteShop (269 Produtos) */}
      <section className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-orange-400 flex items-center justify-center">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Hardware & PC Gamer — TerabyteShop ({filteredTerabyte.length})
              </h2>
              <p className="text-xs text-slate-500">
                Preços à vista no PIX/Boleto • Links oficiais de parceiro TerabyteShop
              </p>
            </div>
          </div>

          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setVisibleLimit(24);
              }}
              placeholder="Buscar RTX, Ryzen, monitor, cadeira..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
            />
          </div>
        </div>

        {/* Filtros de categoria */}
        <div className="flex flex-wrap gap-2 mb-6">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => {
                setSelectedCategory(cat);
                setVisibleLimit(24);
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
                selectedCategory === cat
                  ? 'bg-orange-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {cat}
              {cat !== 'Todas' && data?.terabyte?.categoryCounts?.[cat] ? ` (${data.terabyte.categoryCounts[cat]})` : ''}
            </button>
          ))}
        </div>

        {/* Grid de cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {filteredTerabyte.slice(0, visibleLimit).map((item) => (
            <div
              key={item.productId || item.title}
              className="flex flex-col rounded-2xl border border-slate-200 overflow-hidden hover:shadow-md hover:border-orange-300 transition-all bg-white"
            >
              <div className="relative aspect-square bg-white flex items-center justify-center p-4 border-b border-slate-100">
                {item.discountPercent >= 10 && (
                  <span className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full text-xs font-extrabold bg-gradient-to-r from-orange-500 to-rose-600 text-white shadow-sm">
                    -{item.discountPercent}% OFF
                  </span>
                )}
                {item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    loading="lazy"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <Cpu className="w-12 h-12 text-slate-300" />
                )}
              </div>
              <div className="p-4 flex flex-col flex-1 justify-between">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-orange-600">
                    {item.category}
                  </span>
                  <h3 className="text-sm font-bold text-slate-900 line-clamp-2 mt-1">
                    {item.title}
                  </h3>
                </div>
                <div className="mt-4">
                  {item.oldPrice && (
                    <div className="text-xs text-slate-400 line-through">De {item.oldPrice}</div>
                  )}
                  <div className="text-xl font-extrabold text-emerald-600">
                    {item.price || 'Ver preço'}
                  </div>
                  <a
                    href={item.affiliateUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-orange-600 text-white text-xs font-bold transition-colors"
                  >
                    <span>Ver na Terabyte</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>

        {filteredTerabyte.length > visibleLimit && (
          <div className="mt-6 text-center">
            <button
              onClick={() => setVisibleLimit((v) => v + 24)}
              className="px-5 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Carregar mais ofertas ({filteredTerabyte.length - visibleLimit} restantes)
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
