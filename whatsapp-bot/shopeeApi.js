/**
 * @file shopeeApi.js — Cliente Oficial Completo Shopee Affiliate Open API (GraphQL + SHA256)
 * @description Conecta diretamente em https://open-api.affiliate.shopee.com.br/graphql usando
 * apenas axios + crypto nativo (zero dependências extras):
 *   1. generateShortLink   -> links curtos oficiais nativos https://s.shopee.com.br/XXXXXX (com expansão anti-vazamento)
 *   2. lookupShopeeItem    -> consulta instantânea por URL/itemId (preço real, desconto, nota, vendas, % Extra, foto HD)
 *   3. productOfferV2      -> caçador ao vivo de produtos com Comissão Extra alta (8%–30%+) + vendas reais
 *   4. shopOfferV2         -> lojas oficiais/preferidas com maior comissão extra
 *   5. conversionReport    -> relatório oficial de vendas e comissões (pendentes/concluídas/canceladas)
 *
 * Segurança: SHOPEE_APP_ID e SHOPEE_SECRET são lidos exclusivamente de process.env (.env local)
 * e NUNCA são logados ou expostos em respostas HTTP.
 */
'use strict';

require('./envLoader');

const crypto = require('crypto');
const axios = require('axios');
const LRUCache = require('./lruCache');
const { cleanText, cleanProductTitle, isForeignOrIncompatibleProduct } = require('./textSanitizer');
const { buildShopeeCategoryFooter } = require('./shopeeCategories');
const { getActivePromoEvent } = require('./configLoader');

const SHOPEE_GRAPHQL_ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql';

// Cache de links curtos nativos s.shopee.com.br (24h TTL) para evitar chamadas repetidas
const shortLinkCache = new LRUCache({ maxSize: 1500, ttlMs: 24 * 60 * 60 * 1000 });

// Buffer rotativo de ofertas ao vivo com Comissão Extra (renovado a cada 20 min)
const LIVE_POOL_TTL_MS = 20 * 60 * 1000;
let livePool = [];
let livePoolFetchedAt = 0;
let liveKeywordCursor = 0;
const recentlyServedItemIds = new LRUCache({ maxSize: 400, ttlMs: 24 * 60 * 60 * 1000 });

const HIGH_CONVERTING_KEYWORDS = [
  '', // Top vendidos gerais da Shopee com Comissão Extra
  'air fryer',
  'copo termico',
  'fone bluetooth',
  'parafusadeira',
  'cadeira gamer',
  'smartwatch',
  'aspirador de po',
  'liquidificador',
  'ventilador',
  'cafeteira',
  'kit skincare',
  'mochila notebook',
  'caixa de som bluetooth',
  'panela eletrica'
];

const BANNED_LOW_DESIRE = /\b(part number|peca de reposicao|amortecedor|virabrequim|embreagem|pastilha de freio|disco de freio|rolamento|cano pvc|tubo pvc|disjuntor|parafuso|porca sextavada|arruela|cabo flat|tela para notebook|carcaca notebook|acucar|arroz|feijao|papel higienico|capinha simples|pelicula 3d)\b/i;

const brl = (v) =>
  (!v || Number.isNaN(Number(v)))
    ? 'R$ 0,00'
    : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

/**
 * Verifica se as credenciais da Shopee Open API estão configuradas no ambiente.
 */
function isShopeeApiConfigured(env = process.env) {
  const appId = String(env.SHOPEE_APP_ID || '').trim();
  const secret = String(env.SHOPEE_SECRET || '').trim();
  return appId.length > 0 && secret.length > 0;
}

/**
 * Monta o cabeçalho oficial de autenticação SHA256 da Shopee Affiliate Open API.
 * Fórmula oficial: SHA256(AppId + Timestamp + Payload + Secret)
 */
function buildAuthHeader(appId, secret, payload, timestampSec = Math.floor(Date.now() / 1000)) {
  const ts = String(timestampSec);
  const sig = crypto
    .createHash('sha256')
    .update(`${appId}${ts}${payload}${secret}`)
    .digest('hex');
  return `SHA256 Credential=${appId}, Timestamp=${ts}, Signature=${sig}`;
}

/**
 * Extrai (shopId, itemId) de qualquer URL expandida da Shopee.
 */
function extractShopeeIds(url) {
  const clean = String(url || '').trim();
  const m = clean.match(/\/(?:product|opaanlp)\/(\d+)\/(\d+)/) || clean.match(/-i\.(\d+)\.(\d+)/);
  if (m) return { shopId: m[1], itemId: m[2] };
  return null;
}

/**
 * Detecta se a URL é um encurtador da Shopee que precisa ser expandido antes de gerar link próprio
 * (impede vazamento de comissão ao re-encurtar links de terceiros como br.shp.ee / shope.ee / s.shopee.com.br).
 */
function isShopeeShortUrl(url) {
  const s = String(url || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (host.endsWith('shp.ee') || host.endsWith('shope.ee')) return true;
    if (host === 's.shopee.com.br' && !u.pathname.includes('an_redir')) return true;
  } catch (_) {}
  return false;
}

/**
 * Expande redirects HTTP de encurtadores Shopee (br.shp.ee, shope.ee, s.shopee.com.br)
 * com limite de saltos e validação de host estrita (apenas domínios Shopee).
 */
async function expandShopeeShortUrl(rawUrl, opts = {}) {
  let current = String(rawUrl || '').trim().replace(/[.,;:!?*_~)\]}>]+$/, '');
  if (!current) return '';
  if (!isShopeeShortUrl(current)) return current;

  const httpClient = opts.httpClient || axios;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
  };

  for (let hop = 0; hop < 5; hop++) {
    try {
      const res = await httpClient.get(current, {
        headers,
        maxRedirects: 0,
        timeout: opts.timeoutMs || 6000,
        validateStatus: () => true
      });
      const loc = res?.headers?.location;
      if (!loc || res.status < 300 || res.status >= 400) break;
      const next = new URL(loc, current).toString();
      const nextHost = new URL(next).hostname.toLowerCase();
      if (!/(?:shopee\.com\.br|shp\.ee|shope\.ee)$/i.test(nextHost)) break;
      current = next;
      if (extractShopeeIds(current)) break;
    } catch (_) {
      break;
    }
  }
  return current;
}

/**
 * Normaliza uma URL da Shopee removendo parâmetros de rastreamento de terceiros.
 */
function normalizeShopeeOriginUrl(rawUrl) {
  const clean = String(rawUrl || '').trim().replace(/[.,;:!?*_~)\]}>]+$/, '');
  if (!clean) return '';

  // Se vier um an_redir, extrai o origin_link interno primeiro
  if (clean.includes('s.shopee.com.br/an_redir')) {
    try {
      const u = new URL(clean);
      const inner = u.searchParams.get('origin_link');
      if (inner) return normalizeShopeeOriginUrl(inner);
    } catch (_) {}
  }

  const ids = extractShopeeIds(clean);
  if (ids) {
    return `https://shopee.com.br/product/${ids.shopId}/${ids.itemId}`;
  }
  try {
    const u = new URL(clean);
    ['uls_trackid', 'utm_campaign', 'utm_content', 'utm_term', 'utm_source', 'utm_medium', 'mmp_pid', 'aff_id', 'd_id', 'share_channel_code', 'rModelId', 'extraParams', 'gads_t_sig'].forEach((p) => {
      u.searchParams.delete(p);
    });
    return u.toString();
  } catch (_) {
    return clean;
  }
}

/**
 * Executa uma consulta ou mutação GraphQL assinada na Shopee Affiliate Open API.
 */
async function graphqlRequest(query, variables = null, opts = {}) {
  const env = opts.env || process.env;
  const appId = String(env.SHOPEE_APP_ID || '').trim();
  const secret = String(env.SHOPEE_SECRET || '').trim();
  if (!appId || !secret) {
    throw new Error('SHOPEE_API_NOT_CONFIGURED');
  }

  const payload = JSON.stringify(variables ? { query, variables } : { query });
  const authHeader = buildAuthHeader(appId, secret, payload);
  const httpClient = opts.httpClient || axios;

  const res = await httpClient.post(SHOPEE_GRAPHQL_ENDPOINT, payload, {
    headers: {
      'Content-Type': 'application/json',
      'Authorization': authHeader
    },
    timeout: opts.timeoutMs || 12000,
    validateStatus: () => true
  });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Shopee GraphQL HTTP ${res.status}`);
  }
  if (res.data && Array.isArray(res.data.errors) && res.data.errors.length > 0) {
    const firstMsg = res.data.errors[0]?.message || 'GraphQL Error';
    throw new Error(`Shopee GraphQL: ${firstMsg}`);
  }
  return res.data?.data || {};
}

/**
 * Gera um link curto oficial nativo da Shopee (`https://s.shopee.com.br/XXXXXX`)
 * com subIds rastreáveis (padrão: ["precosmart"]).
 * Expande automaticamente encurtadores (br.shp.ee, shope.ee, s.shopee.com.br de terceiros)
 * para garantir 100% de atribuição na conta do afiliado.
 */
async function generateShortLink(originUrl, subIds = ['precosmart'], opts = {}) {
  if (!isShopeeApiConfigured(opts.env)) return null;

  let resolved = String(originUrl || '').trim();
  if (!resolved) return null;

  if (isShopeeShortUrl(resolved) && opts.skipExpand !== true) {
    resolved = await expandShopeeShortUrl(resolved, opts);
  }

  const normalized = normalizeShopeeOriginUrl(resolved);
  if (!normalized || !/shopee\.com\.br/i.test(normalized)) return null;

  const cleanSubIds = (Array.isArray(subIds) ? subIds : [subIds])
    .map((s) => String(s || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32))
    .filter(Boolean)
    .slice(0, 5);
  if (cleanSubIds.length === 0) cleanSubIds.push('precosmart');

  const cacheKey = `${normalized}|${cleanSubIds.join(',')}`;
  const cached = shortLinkCache.get(cacheKey);
  if (cached) return cached;

  try {
    const data = await graphqlRequest(
      `mutation($url: String!, $subs: [String!]) {
        generateShortLink(input: { originUrl: $url, subIds: $subs }) {
          shortLink
        }
      }`,
      { url: normalized, subs: cleanSubIds },
      opts
    );
    const shortLink = data?.generateShortLink?.shortLink || null;
    if (shortLink && /^https:\/\/s\.shopee\.com\.br\/[A-Za-z0-9]+/i.test(shortLink)) {
      shortLinkCache.set(cacheKey, shortLink);
      return shortLink;
    }
    return null;
  } catch (err) {
    console.warn(`[ShopeeAPI] Falha em generateShortLink (usando fallback an_redir): ${err.message}`);
    return null;
  }
}

/**
 * Normaliza e filtra um nó bruto retornado por `productOfferV2`.
 */
function normalizeOfferNode(node, { allowAnyTitle = false } = {}) {
  if (!node || !node.itemId || !node.productName || !node.imageUrl) return null;

  const title = cleanProductTitle(String(node.productName));
  if (!title || title.length < 4) return null;

  if (!allowAnyTitle) {
    const ascii = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (BANNED_LOW_DESIRE.test(ascii) || isForeignOrIncompatibleProduct(title)) return null;
  }

  const salePrice = parseFloat(node.priceMin) || 0;
  if (salePrice <= 0) return null;
  const priceMax = parseFloat(node.priceMax) || salePrice;

  const discPct = Math.max(0, Math.min(95, parseInt(node.priceDiscountRate, 10) || 0));
  const origPrice = discPct >= 5 && discPct < 95
    ? Number((salePrice / (1 - discPct / 100)).toFixed(2))
    : salePrice;

  const totalRate = parseFloat(node.commissionRate) || 0;
  const sellerRate = parseFloat(node.sellerCommissionRate) || 0;
  const shopeeRate = parseFloat(node.shopeeCommissionRate) || 0.03;
  const estCommission = parseFloat(node.commission) || Number((salePrice * totalRate).toFixed(2));
  const rating = parseFloat(node.ratingStar) || 0;
  const sales = parseInt(node.sales, 10) || 0;

  return {
    id: `shp_api_${node.shopId || '0'}_${node.itemId}`,
    shopId: String(node.shopId || ''),
    itemId: String(node.itemId),
    title,
    shopName: cleanText(node.shopName || 'Shopee Oficial'),
    salePrice,
    priceMax,
    origPrice,
    discPct,
    rating,
    sales,
    imageUrl: String(node.imageUrl),
    productLink: node.productLink || `https://shopee.com.br/product/${node.shopId}/${node.itemId}`,
    offerLink: node.offerLink || '',
    commissionRate: totalRate,
    sellerCommissionRate: sellerRate,
    shopeeCommissionRate: shopeeRate,
    commissionPct: Math.round(totalRate * 1000) / 10,
    extraCommissionPct: Math.round(sellerRate * 1000) / 10,
    estCommission: Number(estCommission.toFixed(2))
  };
}

/**
 * Consulta instantânea de qualquer produto Shopee por URL ou itemId:
 * - Expande br.shp.ee / shope.ee / s.shopee.com.br
 * - Busca título, preço real, desconto, nota, vendas, foto HD e % Comissão Extra via productOfferV2(itemId)
 * - Gera link curto nativo s.shopee.com.br rastreado com subIds
 */
async function lookupShopeeItemByUrl(rawUrl, subIds = ['precosmart'], opts = {}) {
  if (!isShopeeApiConfigured(opts.env)) return null;

  let resolved = String(rawUrl || '').trim();
  if (!resolved) return null;

  if (isShopeeShortUrl(resolved) && opts.skipExpand !== true) {
    resolved = await expandShopeeShortUrl(resolved, opts);
  }
  const normalized = normalizeShopeeOriginUrl(resolved);
  const ids = extractShopeeIds(normalized);
  const shortLink = await generateShortLink(normalized, subIds, { ...opts, skipExpand: true });

  if (!ids || !ids.itemId) {
    return shortLink ? { originUrl: normalized, shortLink, enriched: false } : null;
  }

  try {
    const query = `{
      productOfferV2(itemId: ${ids.itemId}, limit: 1) {
        nodes {
          itemId shopId productName priceMin priceMax priceDiscountRate
          commissionRate sellerCommissionRate shopeeCommissionRate commission
          sales ratingStar imageUrl shopName productLink offerLink
        }
      }
    }`;
    const data = await graphqlRequest(query, null, opts);
    const node = data?.productOfferV2?.nodes?.[0] || null;
    if (!node) {
      return {
        shopId: ids.shopId,
        itemId: ids.itemId,
        originUrl: normalized,
        shortLink: shortLink || '',
        enriched: false
      };
    }

    const item = normalizeOfferNode(node, { allowAnyTitle: true });
    if (!item) {
      return { shopId: ids.shopId, itemId: ids.itemId, originUrl: normalized, shortLink: shortLink || '', enriched: false };
    }
    const finalShort = shortLink || item.offerLink;
    return {
      ...item,
      originUrl: normalized,
      shortLink: finalShort,
      enriched: true,
      formattedCopy: buildLiveShopeeOfferCopy(item, finalShort)
    };
  } catch (err) {
    console.warn(`[ShopeeAPI] Falha em lookupShopeeItemByUrl (${ids.itemId}): ${err.message}`);
    return shortLink
      ? { shopId: ids.shopId, itemId: ids.itemId, originUrl: normalized, shortLink, enriched: false }
      : null;
  }
}

/**
 * Busca ofertas ao vivo na Shopee priorizando alta Comissão Extra, vendas reais e boa nota.
 */
async function fetchExtraCommissionOffers(options = {}) {
  if (!isShopeeApiConfigured(options.env)) return [];

  const keyword = typeof options.keyword === 'string' ? options.keyword.trim() : '';
  const limit = Math.min(50, Math.max(1, Number(options.limit) || 25));
  const fetchLimit = Math.min(50, Math.max(limit * 3, 25));
  const page = Math.max(1, Number(options.page) || 1);
  const minCommissionRate = options.minCommissionRate !== undefined ? Number(options.minCommissionRate) : 0.08;
  const minRating = options.minRating !== undefined ? Number(options.minRating) : 4.6;
  const minSales = options.minSales !== undefined ? Number(options.minSales) : 25;
  const minPrice = options.minPrice !== undefined ? Number(options.minPrice) : 14.90;

  // sortType: 2 = mais vendidos (evita produtos fantasma de 0 vendas que aparecem em sortType: 5)
  const args = [`sortType: 2`, `limit: ${fetchLimit}`, `page: ${page}`];
  if (keyword) {
    args.unshift(`keyword: ${JSON.stringify(keyword)}`);
    if (options.isAMSOffer !== false) args.push(`isAMSOffer: true`);
  }
  if (options.isKeySeller === true) {
    args.push(`isKeySeller: true`);
  }

  const query = `{
    productOfferV2(${args.join(', ')}) {
      nodes {
        itemId
        shopId
        productName
        priceMin
        priceMax
        priceDiscountRate
        commissionRate
        sellerCommissionRate
        shopeeCommissionRate
        commission
        sales
        ratingStar
        imageUrl
        shopName
        productLink
        offerLink
      }
      pageInfo { page limit hasNextPage }
    }
  }`;

  try {
    const data = await graphqlRequest(query, null, options);
    const nodes = data?.productOfferV2?.nodes || [];
    const filtered = [];

    for (const n of nodes) {
      const item = normalizeOfferNode(n);
      if (!item) continue;
      if (item.salePrice < minPrice) continue;
      if (item.rating < minRating) continue;
      if (item.sales < minSales) continue;
      if (item.commissionRate < minCommissionRate) continue;
      filtered.push(item);
    }

    // Durante mega-datas (12.12 / 11.11 / Black Friday), prioriza agressivamente maiores quedas reais (% OFF)
    const promoEvent = getActivePromoEvent(new Date(), options.env || process.env);
    const strongDiscountPool = promoEvent.active
      ? filtered.filter((it) => it.discPct >= 20)
      : [];
    const workingPool = strongDiscountPool.length >= Math.min(limit, 3) ? strongDiscountPool : filtered;

    // Ordena por score de conversão x comissão real (com turbo de desconto em mega-datas)
    workingPool.sort((a, b) => {
      const discMultA = promoEvent.active ? (1 + (a.discPct / 55) + (a.discPct >= 35 ? 0.45 : 0)) : (1 + a.discPct / 150);
      const discMultB = promoEvent.active ? (1 + (b.discPct / 55) + (b.discPct >= 35 ? 0.45 : 0)) : (1 + b.discPct / 150);
      const scoreA = a.commissionRate * Math.log10(a.sales + 10) * discMultA;
      const scoreB = b.commissionRate * Math.log10(b.sales + 10) * discMultB;
      return scoreB - scoreA;
    });

    return workingPool.slice(0, limit);
  } catch (err) {
    console.warn(`[ShopeeAPI] Falha ao buscar productOfferV2 (${keyword || 'geral'}): ${err.message}`);
    return [];
  }
}

/**
 * Consulta lojas oficiais/preferidas da Shopee com alta taxa de comissão (`shopOfferV2`).
 */
async function fetchTopCommissionShops(options = {}) {
  if (!isShopeeApiConfigured(options.env)) return [];

  const keyword = typeof options.keyword === 'string' ? options.keyword.trim() : '';
  const limit = Math.min(30, Math.max(1, Number(options.limit) || 15));
  const fetchLimit = Math.min(50, Math.max(limit * 3, 25));
  const minRating = options.minRating !== undefined ? Number(options.minRating) : 4.7;
  const minCommissionRate = options.minCommissionRate !== undefined ? Number(options.minCommissionRate) : 0.08;

  const args = [`sortType: 2`, `limit: ${fetchLimit}`, `page: 1`];
  if (keyword) args.unshift(`keyword: ${JSON.stringify(keyword)}`);

  const query = `{
    shopOfferV2(${args.join(', ')}) {
      nodes {
        shopId shopName commissionRate ratingStar imageUrl offerLink originalLink shopType sellerCommCoveRatio
      }
      pageInfo { page limit hasNextPage }
    }
  }`;

  try {
    const data = await graphqlRequest(query, null, options);
    const nodes = data?.shopOfferV2?.nodes || [];
    return nodes
      .map((s) => ({
        shopId: String(s.shopId || ''),
        shopName: cleanText(s.shopName || ''),
        commissionRate: parseFloat(s.commissionRate) || 0,
        commissionPct: Math.round((parseFloat(s.commissionRate) || 0) * 1000) / 10,
        rating: parseFloat(s.ratingStar) || 0,
        imageUrl: s.imageUrl || '',
        offerLink: s.offerLink || '',
        originalLink: s.originalLink || ''
      }))
      .filter((s) => s.shopName && s.rating >= minRating && s.commissionRate >= minCommissionRate && s.offerLink)
      .slice(0, limit);
  } catch (err) {
    console.warn(`[ShopeeAPI] Falha ao buscar shopOfferV2: ${err.message}`);
    return [];
  }
}

/**
 * Monta copy de alta conversão (direct-response para WhatsApp mobile) para ofertas ao vivo da Shopee Open API.
 * Estrutura curta para manter o link visível acima do "Ler mais" e maximizar cliques no App.
 */
function buildLiveShopeeOfferCopy(p, shortUrl) {
  const savings = Math.max(0, Number((p.origPrice - p.salePrice).toFixed(2)));
  const hasDiscount = savings >= 1 && p.discPct >= 5;
  const salesLabel = p.sales >= 1000
    ? `${(p.sales / 1000).toFixed(1).replace('.0', '').replace('.', ',')} mil`
    : String(p.sales);

  const promoEvent = getActivePromoEvent();
  const eventPrefix = promoEvent.active ? `${promoEvent.tag} ` : '';

  let header = `🔥 *ACHADINHO ${eventPrefix}SHOPEE QUE TÁ VALENDO MUITO!* ⚡`;
  if (p.discPct >= 50) {
    header = `🚨 *${eventPrefix}METADE DO PREÇO NA SHOPEE (-${p.discPct}% OFF)!* 💥`;
  } else if (p.discPct >= 30 && promoEvent.active) {
    header = `🔥 *ESPECIAL ${promoEvent.tag} SHOPEE (-${p.discPct}% OFF)!* 💥`;
  } else if (p.salePrice <= 29.90) {
    header = `🪙 *ACHADINHO ${eventPrefix}DE ${brl(p.salePrice)} NA SHOPEE!* 🔥`;
  } else if (p.sales >= 1000 && p.rating >= 4.8) {
    header = `🏆 *${eventPrefix}CAMPEÃO DE VENDAS (+${salesLabel}) • NOTA ${p.rating.toFixed(1)}!* ⭐`;
  } else if (p.discPct >= 30) {
    header = `💥 *PREÇO DESPENCOU NA SHOPEE (-${p.discPct}% OFF)!* ⚡`;
  }

  let installmentInline = '';
  if (p.salePrice >= 60) {
    const maxParcels = Math.min(12, Math.max(2, Math.floor(p.salePrice / 20)));
    installmentInline = ` • 💳 até ${maxParcels}x de ${brl(p.salePrice / maxParcels)}`;
  }

  let priceBlock = `🔥 *POR APENAS: ${brl(p.salePrice)}*${installmentInline}\n`;
  if (hasDiscount) {
    priceBlock =
      `📉 De ~${brl(p.origPrice)}~ → 🔥 *POR ${brl(p.salePrice)}* *(-${p.discPct}% OFF)*\n` +
      `💰 *Economia na hora: ${brl(savings)}*${installmentInline}\n`;
  }

  const proofParts = [];
  if (p.rating >= 4.5) proofParts.push(`⭐ *${p.rating.toFixed(1)}/5* (${salesLabel}+ vendidos)`);
  proofParts.push(`🏪 ${p.shopName}`);
  const proofLine = `${proofParts.join(' • ')}\n`;
  const couponTip = promoEvent.active
    ? `🎟️ _Ative os cupons ${promoEvent.tag} + Frete Grátis no App da Shopee!_`
    : `🎟️ _Ative o cupom de Frete Grátis no App da Shopee!_`;
  const catFooter = buildShopeeCategoryFooter({ category: p.category || '', title: p.title });

  return `${header}

🛒 *${p.title}*

${priceBlock}${proofLine}${couponTip}

👇 *PEGUE NO APP ANTES QUE ACABE:*
🔗 ${shortUrl}${catFooter ? `\n\n${catFooter}` : ''}

⏳ _Poucas unidades nesse valor — pode subir a qualquer minuto!_`;
}

/**
 * Retorna a próxima oferta ao vivo de alta Comissão Extra (8%–30%+) da Shopee Open API,
 * já com link curto oficial nativo (`https://s.shopee.com.br/XXXXXX`) rastreado com `precosmart`.
 */
async function getNextLiveExtraCommissionDeal(options = {}) {
  if (!isShopeeApiConfigured(options.env)) return null;

  const now = Date.now();
  if (livePool.length === 0 || (now - livePoolFetchedAt) > LIVE_POOL_TTL_MS) {
    const kw = HIGH_CONVERTING_KEYWORDS[liveKeywordCursor % HIGH_CONVERTING_KEYWORDS.length];
    liveKeywordCursor++;

    let fresh = await fetchExtraCommissionOffers({
      keyword: kw,
      limit: 30,
      minCommissionRate: 0.08,
      minRating: 4.6,
      minSales: 25,
      env: options.env,
      httpClient: options.httpClient
    });

    if (fresh.length < 3 && kw !== '') {
      const general = await fetchExtraCommissionOffers({
        keyword: '',
        limit: 30,
        minCommissionRate: 0.08,
        minRating: 4.6,
        minSales: 50,
        env: options.env,
        httpClient: options.httpClient
      });
      fresh = [...fresh, ...general];
    }

    const seen = new Set();
    livePool = fresh.filter((it) => {
      if (seen.has(it.itemId) || recentlyServedItemIds.has(it.itemId)) return false;
      seen.add(it.itemId);
      return true;
    });
    livePoolFetchedAt = now;
  }

  const picked = livePool.shift();
  if (!picked) return null;

  recentlyServedItemIds.set(picked.itemId, true);

  const shortUrl = (await generateShortLink(picked.productLink, ['precosmart'], { ...options, skipExpand: true })) || picked.offerLink;
  if (!shortUrl) return null;

  const text = buildLiveShopeeOfferCopy(picked, shortUrl);
  return {
    type: 'product',
    id: picked.id,
    store: 'Shopee Oficial (API)',
    title: picked.title,
    price: brl(picked.salePrice),
    rating: picked.rating,
    sales: picked.sales,
    commissionPct: Math.round(picked.commissionRate * 100),
    extraCommissionPct: Math.round(picked.sellerCommissionRate * 100),
    estCommission: picked.estCommission,
    url: shortUrl,
    rawUrl: picked.productLink,
    imageUrl: picked.imageUrl,
    text
  };
}

/**
 * Consulta o Relatório Oficial de Conversões e Comissões da Shopee nos últimos N dias.
 */
async function fetchConversionReport(options = {}) {
  if (!isShopeeApiConfigured(options.env)) {
    throw new Error('SHOPEE_API_NOT_CONFIGURED');
  }

  const days = Math.min(90, Math.max(1, Number(options.days) || 7));
  const limit = Math.min(100, Math.max(1, Number(options.limit) || 50));
  const nowSec = Math.floor(Date.now() / 1000);
  const startSec = nowSec - days * 86400;

  const query = `{
    conversionReport(purchaseTimeStart: ${startSec}, purchaseTimeEnd: ${nowSec}, limit: ${limit}) {
      nodes {
        conversionId
        purchaseTime
        conversionStatus
        totalCommission
        netCommission
        orders {
          orderId
          orderStatus
          items {
            itemName
            itemPrice
            qty
            itemTotalCommission
            itemSellerCommission
            itemCommission
            itemShopeeCommissionRate
            itemSellerCommissionRate
          }
        }
      }
      pageInfo { hasNextPage scrollId }
    }
  }`;

  const data = await graphqlRequest(query, null, options);
  const nodes = data?.conversionReport?.nodes || [];

  let pendingCommission = 0;
  let completedCommission = 0;
  let cancelledCount = 0;
  const orders = [];

  for (const conv of nodes) {
    const status = String(conv.conversionStatus || '').toUpperCase();
    const totalComm = parseFloat(conv.totalCommission) || 0;
    if (status === 'PENDING') pendingCommission += totalComm;
    else if (status === 'COMPLETED') completedCommission += totalComm;
    else if (status === 'CANCELLED') cancelledCount++;

    for (const ord of (conv.orders || [])) {
      orders.push({
        conversionId: String(conv.conversionId || ''),
        orderId: String(ord.orderId || ''),
        status: String(ord.orderStatus || status),
        purchaseDate: conv.purchaseTime ? new Date(conv.purchaseTime * 1000).toISOString() : null,
        totalCommission: Number(totalComm.toFixed(2)),
        items: (ord.items || []).map((it) => ({
          name: cleanText(it.itemName || ''),
          price: parseFloat(it.itemPrice) || 0,
          qty: parseInt(it.qty, 10) || 1,
          shopeeRate: it.itemShopeeCommissionRate || '',
          sellerExtraRate: it.itemSellerCommissionRate || '',
          totalCommission: parseFloat(it.itemTotalCommission) || 0
        }))
      });
    }
  }

  return {
    periodDays: days,
    totalConversions: nodes.length,
    pendingCommission: Number(pendingCommission.toFixed(2)),
    completedCommission: Number(completedCommission.toFixed(2)),
    cancelledCount,
    hasNextPage: Boolean(data?.conversionReport?.pageInfo?.hasNextPage),
    orders
  };
}

/**
 * Formata o resumo de comissões da Shopee para resposta rápida no WhatsApp (/comissoes).
 */
function formatShopeeCommissionSummaryText(report) {
  const totalAtivo = Number(((report.completedCommission || 0) + (report.pendingCommission || 0)).toFixed(2));
  let msg = `📊 *RELATÓRIO SHOPEE AFILIADOS (${report.periodDays} dias)*\n\n`;
  msg += `✅ *Concluídas:* ${brl(report.completedCommission)}\n`;
  msg += `⏳ *Pendentes:* ${brl(report.pendingCommission)}\n`;
  msg += `💰 *Total previsto:* *${brl(totalAtivo)}*\n`;
  if (report.cancelledCount > 0) {
    msg += `❌ *Canceladas:* ${report.cancelledCount}\n`;
  }

  const activeOrders = (report.orders || []).filter((o) => String(o.status).toUpperCase() !== 'CANCELLED').slice(0, 5);
  if (activeOrders.length > 0) {
    msg += `\n🧾 *Últimos pedidos ativos:*\n`;
    for (const o of activeOrders) {
      const firstItem = o.items?.[0];
      const itemLabel = firstItem ? firstItem.name.slice(0, 48) : o.orderId;
      const emoji = String(o.status).toUpperCase() === 'COMPLETED' ? '✅' : '⏳';
      msg += `${emoji} ${itemLabel} — *${brl(o.totalCommission)}*\n`;
    }
  }
  return msg.trim();
}

module.exports = {
  SHOPEE_GRAPHQL_ENDPOINT,
  isShopeeApiConfigured,
  buildAuthHeader,
  extractShopeeIds,
  isShopeeShortUrl,
  expandShopeeShortUrl,
  normalizeShopeeOriginUrl,
  graphqlRequest,
  generateShortLink,
  lookupShopeeItemByUrl,
  fetchExtraCommissionOffers,
  fetchTopCommissionShops,
  getNextLiveExtraCommissionDeal,
  fetchConversionReport,
  formatShopeeCommissionSummaryText,
  normalizeOfferNode,
  buildLiveShopeeOfferCopy
};
