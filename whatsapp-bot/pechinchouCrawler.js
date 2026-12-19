/**
 * @file pechinchouCrawler.js — Extrator e Espião de Promoções Pechinchou.com.br
 * @description Coleta ofertas em tempo real com concorrência controlada (pool de 4),
 * parser monetário BRL correto (imune ao bug de milhar 1.299,00 -> 1,30),
 * injeção correta do slug Magalu via AFFILIATE.magalu e expansão de tidd.ly/encurtadores.
 */
'use strict';

const axios = require('axios');
const { AFFILIATE } = require('./catalog');
const { replaceAffiliateTags, expandUrl, cleanCompetitorArtifacts, isCompetitorUrl, extractCanonicalId } = require('./mirror');
const { cleanText, cleanProductTitle, isForeignOrIncompatibleProduct } = require('./textSanitizer');
const { shortenUrl } = require('./linkShortener');
const { getPechinchouStoreSlugs, getActivePromoEvent } = require('./configLoader');
const { buildShopeeCategoryFooter } = require('./shopeeCategories');

const HOT_1212_STORES_RX = /(?:shopee|mercado\s*livre|amazon|aliexpress|magalu|magazine\s*luiza|kabum|terabyte|nike|puma|stanley|olympikus)/i;

// Itens "tapa-buraco" de baixíssimo desejo/comissão que queimam vagas preciosas na fila do Grupo VIP
const LOW_DESIRE_FILLER_RX = /\b(fita\s+dupla[\s-]*face|fita\s+adesiva|fita\s+crepe|fita\s+isolante|jogo\s+d[ae]\s+mem[oó]ria|papel\s+sulfite|papel\s+higi[eê]nico|sabonete\s+em\s+barra|detergente\s+l[ií]quido|esponja\s+de\s+a[cç]o|palito\s+de\s+dente|borracha\s+escolar|apontador\s+escolar|l[aá]pis\s+preto\s+hb|clipe\s+de\s+papel|grampo\s+para\s+grampeador|bucha\s+pl[aá]stica|parafuso\s+philips|prego\s+com\s+cabe[cç]a)\b/i;

function isLowDesireFillerProduct(title, priceNum = null, discountPercent = 0, hasCoupon = false) {
  const norm = String(title || '').trim();
  if (!norm) return true;
  if (LOW_DESIRE_FILLER_RX.test(norm)) {
    // Só passa se for kit grande / valor relevante (>= R$ 45) com super desconto ou cupom
    if (!(Number.isFinite(priceNum) && priceNum >= 45 && (discountPercent >= 45 || hasCoupon))) {
      return true;
    }
  }
  // Itens muito baratinhos (< R$ 14,90) sem cupom e sem desconto forte (< 35%) queimam limite horário por centavos
  if (Number.isFinite(priceNum) && priceNum > 0 && priceNum < 14.90 && !hasCoupon && (Number(discountPercent) || 0) < 35) {
    return true;
  }
  return false;
}

/**
 * Pontua prioridade de uma oferta ao vivo com foco em MAIORES DESCONTOS REAIS + CUPONS + lojas 12.12.
 */
function scoreLiveDiscountDeal(deal, promoActive = false) {
  const disc = Number(deal?.discountPercent || deal?.discPct) || 0;
  const hasCoupon = Boolean(deal?.coupon);
  const hotStore = HOT_1212_STORES_RX.test(String(deal?.store || ''));
  const price = parsePriceBRL(deal?.priceCurrent) || 9999;
  let score = disc * 1.6;
  if (disc >= 40) score += 20;
  else if (disc >= 25) score += 10;
  if (hasCoupon) score += 18;
  if (promoActive && hotStore) score += 14;
  if (price >= 14.90 && price <= 250) score += 10;
  return score;
}

const PECHINCHOU_URL = 'https://pechinchou.com.br/';

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
];

function getRandomUserAgent() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

const AFFILIATED_STORE_SLUGS = getPechinchouStoreSlugs();

/**
 * Converte string ou número de preço para float seguro (suporta "1.299,00", "1299,00", "1299.90", 1299.9).
 */
function parsePriceBRL(val) {
  if (val === null || val === undefined || val === '') return NaN;
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  const cleaned = String(val).replace(/[^0-9.,]/g, '').trim();
  if (!cleaned) return NaN;

  // Padrão brasileiro com vírgula decimal (ex: "1.299,00" ou "199,90")
  if (cleaned.includes(',')) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    return parseFloat(normalized);
  }
  // Padrão com múltiplos pontos como separador de milhar sem centavos (ex: "1.299")
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    return parseFloat(cleaned.replace(/\./g, ''));
  }
  return parseFloat(cleaned);
}

function formatPriceBRL(val) {
  const num = parsePriceBRL(val);
  if (isNaN(num) || num <= 0) return null;
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function convertAwinLink(rawUrl) {
  try {
    if (rawUrl.includes('awin1.com')) {
      const u = new URL(rawUrl);
      const affId = process.env.AFFILIATE_AWIN || AFFILIATE.awin || '3077915';
      if (u.searchParams.has('id')) u.searchParams.set('id', affId);
      if (u.searchParams.has('awinaffid')) u.searchParams.set('awinaffid', affId);
      if (!u.searchParams.has('id') && !u.searchParams.has('awinaffid')) u.searchParams.set('awinaffid', affId);
      u.searchParams.set('clickref', 'precosmart');
      return u.toString();
    }
  } catch (_) {}
  return rawUrl;
}

function convertMagaluLink(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const magaluAff = process.env.AFFILIATE_MAGALU || AFFILIATE.magalu || 'precosmartvip';
    const storeSlug = 'magazine' + magaluAff.toLowerCase().replace(/^magazine/, '');
    if (host.includes('influenciadormagalu.com.br') || host.includes('magazinevoce.com.br')) {
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length > 0) {
        parts[0] = storeSlug;
        return `https://www.magazinevoce.com.br/${parts.join('/')}`;
      }
    }
    if (host.includes('magazineluiza.com.br')) {
      const cleanPath = u.pathname.replace(/^\/+/, '');
      return `https://www.magazinevoce.com.br/${storeSlug}/${cleanPath}`;
    }
  } catch (_) {}
  return rawUrl;
}

async function formatSinglePromo(p, storeOverride) {
  const rawTargetUrl = p.long_url || p.short_url;
  if (!rawTargetUrl) return null;

  const storeName = cleanText(storeOverride || p.store?.name || 'Loja Parceira');
  const title = cleanProductTitle((p.title || 'Oferta').trim());
  if (!title || isForeignOrIncompatibleProduct(title)) return null;

  let cleanUrl = rawTargetUrl;
  try {
    if (
      cleanUrl.includes('meli.la/') ||
      cleanUrl.includes('bit.ly/') ||
      cleanUrl.includes('amzn.to/') ||
      cleanUrl.includes('tidd.ly/') ||
      cleanUrl.includes('maga.lu/') ||
      cleanUrl.includes('shope.ee/') ||
      cleanUrl.includes('shp.ee/') ||
      (cleanUrl.includes('s.shopee.com.br/') && !cleanUrl.includes('an_redir'))
    ) {
      cleanUrl = await expandUrl(cleanUrl);
    }
  } catch (_) {}

  if (!cleanUrl || isCompetitorUrl(cleanUrl)) return null;

  // Injeta tag oficial PreçoSmart (nunca mantém afiliado concorrente)
  let affiliateUrl = '';
  try {
    if (cleanUrl.includes('awin1.com')) {
      affiliateUrl = convertAwinLink(cleanUrl);
    } else if (cleanUrl.includes('influenciadormagalu.com.br') || cleanUrl.includes('magazinevoce.com.br')) {
      affiliateUrl = convertMagaluLink(cleanUrl);
    } else {
      affiliateUrl = await replaceAffiliateTags(cleanUrl, title);
    }
  } catch (_) {
    affiliateUrl = '';
  }

  // Se não converteu para nenhuma loja parceira afiliada, descarta para não postar link sem comissão ou concorrente
  if (!affiliateUrl || isCompetitorUrl(affiliateUrl)) return null;

  const productCanonicalId = extractCanonicalId(cleanUrl) || extractCanonicalId(affiliateUrl);

  if (affiliateUrl.length > 80 && !affiliateUrl.includes('amazon.com.br/dp/') && !affiliateUrl.includes('terabyteshop.com')) {
    try {
      const short = await shortenUrl(affiliateUrl);
      if (short) affiliateUrl = short;
    } catch (_) {}
  }

  const priceNum = parsePriceBRL(p.price);
  const oldPriceNum = parsePriceBRL(p.old_price);
  const priceCurrent = formatPriceBRL(priceNum);
  const priceOld = (oldPriceNum && priceNum && oldPriceNum > priceNum) ? formatPriceBRL(oldPriceNum) : null;
  const discountPercent = oldPriceNum && priceNum && oldPriceNum > priceNum
    ? Math.round(((oldPriceNum - priceNum) / oldPriceNum) * 100)
    : null;

  const rawCoupons = Array.isArray(p.coupons) ? p.coupons.filter(Boolean) : [];
  const coupons = rawCoupons.map((cp) => cleanText(String(cp))).filter(Boolean);
  const couponCode = coupons.length > 0 ? coupons.join(' ou ') : null;

  if (isLowDesireFillerProduct(title, priceNum, discountPercent || 0, Boolean(couponCode))) {
    return null;
  }

  let imageUrl = p.image || null;
  if (imageUrl && imageUrl.startsWith('//')) {
    imageUrl = 'https:' + imageUrl;
  }

  const savingsNum = (oldPriceNum && priceNum && oldPriceNum > priceNum) ? Number((oldPriceNum - priceNum).toFixed(2)) : 0;
  const savingsFmt = savingsNum >= 1 ? formatPriceBRL(savingsNum) : null;

  const promoEvent = getActivePromoEvent();
  const evTag = promoEvent.active ? `${promoEvent.tag} • ` : '';

  let header = `🔥 *${evTag}OFERTA IMPERDÍVEL • ${storeName.toUpperCase()}!* ⚡`;
  if (discountPercent && discountPercent >= 45) {
    header = `🚨 *${evTag}PREÇO DESPENCOU (-${discountPercent}% OFF) • ${storeName.toUpperCase()}!* 💥`;
  } else if (discountPercent && discountPercent >= 25) {
    header = `💥 *${evTag}DESCONTÃO (-${discountPercent}% OFF) NA ${storeName.toUpperCase()}!* ⚡`;
  } else if (couponCode && promoEvent.active) {
    header = `🎟️ *CUPOM ${promoEvent.tag} ATIVO • ${storeName.toUpperCase()}!* 🔥`;
  } else if (priceNum && priceNum <= 29.90) {
    header = `🪙 *${evTag}ACHADINHO POR R$ ${priceCurrent} • ${storeName.toUpperCase()}!* 🔥`;
  }

  let copy = `${header}\n\n🛒 *${title}*\n\n`;
  if (priceOld && priceCurrent) {
    copy += `📉 De ~R$ ${priceOld}~ → 🔥 *POR R$ ${priceCurrent}*`;
    if (discountPercent) copy += ` *(-${discountPercent}% OFF)*`;
    copy += `\n`;
    if (savingsFmt) copy += `💰 *Economia na hora: R$ ${savingsFmt}*\n`;
  } else if (priceCurrent) {
    copy += `🔥 *POR APENAS: R$ ${priceCurrent}*\n`;
  }
  copy += `🏪 ${storeName}\n`;
  if (couponCode) {
    copy += `🎟️ *Cupom:* \`${couponCode}\` _(toque para copiar e usar no carrinho)_\n`;
  }
  if (p.author_commentary) {
    let dica = cleanText(String(p.author_commentary).trim());
    dica = dica.replace(/pechinchou(?:\.com(?:\.br)?)?/gi, 'PreçoSmart');
    dica = cleanCompetitorArtifacts(dica);
    if (dica && dica.length > 10 && !isCompetitorUrl(dica)) {
      copy += `💡 _${dica}_\n`;
    }
  }
  copy += `\n👇 *GARANTA O SEU AGORA:*\n🔗 ${affiliateUrl}`;
  if (/shopee/i.test(storeName) || affiliateUrl.includes('shopee.com.br')) {
    const shpCatLine = buildShopeeCategoryFooter({ title });
    if (shpCatLine) copy += `\n\n${shpCatLine}`;
  }
  copy += `\n\n⏳ _Poucas unidades nesse preço — pode subir a qualquer minuto!_`;

  const canonicalIds = ['pechinchou_' + p.id];
  if (productCanonicalId) canonicalIds.push(productCanonicalId);

  return {
    id: p.id,
    canonicalId: productCanonicalId || ('pechinchou_' + p.id),
    canonicalIds,
    title,
    store: storeName,
    rawUrl: rawTargetUrl,
    affiliateUrl,
    priceCurrent,
    priceOld,
    discountPercent,
    coupon: couponCode,
    imageUrl,
    formattedText: copy
  };
}

async function fetchHtmlWithRetry(url, { timeoutMs = 15000, retries = 1, extraHeaders = {} } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await axios.get(url, {
        headers: {
          'User-Agent': getRandomUserAgent(),
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
          ...extraHeaders
        },
        timeout: timeoutMs
      });
      if (res.status >= 500 && attempt < retries) {
        lastErr = new Error(`HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      const status = err?.response?.status || 0;
      const retryable = !status || status >= 500 || status === 429 || err.code === 'ECONNABORTED' || err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT';
      if (attempt < retries && retryable) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error('Falha ao buscar página');
}

async function fetchPechinchouDeals(limit = 10) {
  try {
    const res = await fetchHtmlWithRetry(PECHINCHOU_URL, {
      timeoutMs: 15000,
      retries: 1,
      extraHeaders: { 'Cache-Control': 'no-cache' }
    });

    const html = res.data;
    if (typeof html !== 'string') return [];

    const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!match) return [];

    const nextData = JSON.parse(match[1]);
    const rawPromos = nextData?.props?.pageProps?.promos?.results || [];
    if (!Array.isArray(rawPromos) || rawPromos.length === 0) return [];

    const deals = [];
    for (const p of rawPromos.slice(0, limit * 4)) {
      if (deals.length >= limit * 2) break;
      if (p.status === 'closed' || p.status === 'paused') continue;
      const formatted = await formatSinglePromo(p);
      if (formatted) deals.push(formatted);
    }
    const promoEvent = getActivePromoEvent();
    deals.sort((a, b) => scoreLiveDiscountDeal(b, promoEvent.active) - scoreLiveDiscountDeal(a, promoEvent.active));
    return deals.slice(0, limit);
  } catch (err) {
    console.error('[Pechinchou] Erro no crawler:', err.message);
    return [];
  }
}

async function fetchStorePromos(store, limitPerStore) {
  const results = [];
  try {
    const url = `https://pechinchou.com.br/lojas/${store.slug}`;
    const res = await fetchHtmlWithRetry(url, { timeoutMs: 15000, retries: 1 });
    if (res.status !== 200 || typeof res.data !== 'string') return results;
    const m = res.data.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return results;

    const j = JSON.parse(m[1]);
    const productsObj = j.props?.pageProps?.products;
    const items = Array.isArray(productsObj) ? productsObj : (productsObj?.results || []);

    const activeItems = items.filter((p) => p && p.status !== 'closed' && p.status !== 'paused');
    const candidates = activeItems.slice(0, Math.min(activeItems.length, Math.max(limitPerStore * 2, limitPerStore + 4)));
    const concurrency = Math.min(5, candidates.length);
    let idx = 0;

    async function worker() {
      while (idx < candidates.length && results.length < limitPerStore) {
        const p = candidates[idx++];
        try {
          const formatted = await formatSinglePromo(p, store.name);
          if (formatted && results.length < limitPerStore) {
            results.push(formatted);
          }
        } catch (_) {}
      }
    }
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } catch (e) {
    console.warn(`[Pechinchou] Falha ao coletar loja ${store.name}:`, e.message);
  }
  const promoEvent = getActivePromoEvent();
  results.sort((a, b) => scoreLiveDiscountDeal(b, promoEvent.active) - scoreLiveDiscountDeal(a, promoEvent.active));
  return results;
}

/**
 * Coleta lojas afiliadas com concorrência controlada (pool de 4 em paralelo) para não bloquear nem estourar o intervalo.
 */
async function fetchAffiliatedStoresDeals(limitPerStore = 1, concurrency = 4) {
  const slugs = getPechinchouStoreSlugs();
  const allDeals = [];
  let cursor = 0;

  async function worker() {
    while (cursor < slugs.length) {
      const store = slugs[cursor++];
      const storeDeals = await fetchStorePromos(store, limitPerStore);
      allDeals.push(...storeDeals);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, slugs.length) }, () => worker());
  await Promise.all(workers);
  return allDeals;
}

const liveStorePoolCache = {
  amazon: { items: [], fetchedAt: 0, cursor: 0 },
  ml: { items: [], fetchedAt: 0, cursor: 0 }
};
const LIVE_STORE_POOL_TTL_MS = 20 * 60 * 1000;

/**
 * Busca ofertas ao vivo da Amazon Brasil (priorizando itens de giro rápido / ticket baixo com Prime
 * para acelerar aprovação e a meta de 10 vendas/30d da Amazon Creators API).
 */
async function fetchLiveAmazonDeals({ limit = 12, maxFastTicket = 120, forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && liveStorePoolCache.amazon.items.length > 0 && (now - liveStorePoolCache.amazon.fetchedAt) < LIVE_STORE_POOL_TTL_MS) {
    return liveStorePoolCache.amazon.items.slice(0, limit);
  }
  const raw = await fetchStorePromos({ slug: 'amazon', name: 'Amazon' }, Math.max(limit, 14));
  const sorted = [...raw].sort((a, b) => {
    const pA = parsePriceBRL(a.priceCurrent) || 9999;
    const pB = parsePriceBRL(b.priceCurrent) || 9999;
    const fastA = pA >= 14.90 && pA <= maxFastTicket ? 0 : 1;
    const fastB = pB >= 14.90 && pB <= maxFastTicket ? 0 : 1;
    if (fastA !== fastB) return fastA - fastB;
    return (b.discountPercent || 0) - (a.discountPercent || 0);
  });
  if (sorted.length > 0) {
    liveStorePoolCache.amazon = { items: sorted, fetchedAt: now, cursor: 0 };
  }
  return sorted.slice(0, limit);
}

/**
 * Busca ofertas ao vivo do Mercado Livre (já convertidas com matt_word=azs5603820 & matt_tool=12773754).
 * Prioriza ofertas oficiais via API OpenPlatform do Mercado Livre quando autenticada e mescla com Pechinchou.
 */
async function fetchLiveMlDeals({ limit = 12, forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && liveStorePoolCache.ml.items.length > 0 && (now - liveStorePoolCache.ml.fetchedAt) < LIVE_STORE_POOL_TTL_MS) {
    return liveStorePoolCache.ml.items.slice(0, limit);
  }

  let apiDeals = [];
  try {
    const { isMlApiConfigured, huntAggressiveMlDeals } = require('./mlApi');
    if (isMlApiConfigured()) {
      apiDeals = await huntAggressiveMlDeals({ limit: Math.min(limit, 8), minDiscount: 20, forceRefresh });
    }
  } catch (_) {}

  const raw = await fetchStorePromos({ slug: 'mercado-livre', name: 'Mercado Livre' }, Math.max(limit, 14));
  const seen = new Set();
  const merged = [];
  for (const item of [...apiDeals, ...raw]) {
    const key = String(item.canonicalId || item.id || item.affiliateUrl || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }

  const promoEvent = getActivePromoEvent();
  merged.sort((a, b) => scoreLiveDiscountDeal(b, promoEvent.active) - scoreLiveDiscountDeal(a, promoEvent.active));

  if (merged.length > 0) {
    liveStorePoolCache.ml = { items: merged, fetchedAt: now, cursor: 0 };
  }
  return merged.slice(0, limit);
}

/**
 * Retorna a próxima oferta ao vivo rotativa da Amazon ou Mercado Livre no formato padrão do bot.
 */
async function getNextLiveStoreDeal(storeKey, explicitIndex = null) {
  const isAmz = storeKey === 'amazon';
  const items = isAmz
    ? await fetchLiveAmazonDeals({ limit: 15 })
    : await fetchLiveMlDeals({ limit: 15 });
  if (!items || items.length === 0) return null;

  const cache = liveStorePoolCache[isAmz ? 'amazon' : 'ml'];
  const idx = (explicitIndex !== null && explicitIndex !== undefined && explicitIndex >= 0)
    ? (explicitIndex % items.length)
    : ((cache.cursor++) % items.length);
  const picked = items[idx];
  if (!picked) return null;

  return {
    type: 'product',
    id: picked.canonicalId || `${storeKey}_live_${picked.id}`,
    store: isAmz ? 'Amazon Brasil (Ao Vivo)' : 'Mercado Livre (Ao Vivo)',
    title: picked.title,
    price: picked.priceCurrent ? `R$ ${picked.priceCurrent}` : null,
    url: picked.affiliateUrl,
    rawUrl: picked.rawUrl,
    imageUrl: picked.imageUrl,
    text: picked.formattedText
  };
}

module.exports = {
  fetchPechinchouDeals,
  fetchAffiliatedStoresDeals,
  fetchStorePromos,
  fetchLiveAmazonDeals,
  fetchLiveMlDeals,
  getNextLiveStoreDeal,
  scoreLiveDiscountDeal,
  isLowDesireFillerProduct,
  formatSinglePromo,
  parsePriceBRL,
  formatPriceBRL,
  convertMagaluLink,
  fetchHtmlWithRetry,
  AFFILIATED_STORE_SLUGS
};
