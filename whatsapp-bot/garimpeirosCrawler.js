/**
 * @file garimpeirosCrawler.js — Extrator de Promoções de Garimpeiros.com.br
 * Coleta promoções ativas de todas as categorias do portal Garimpeiros.com.br,
 * desempacota links originais das lojas e injeta afiliados locais do PreçoSmart.
 */
'use strict';

const axios = require('axios');
const { expandUrl, replaceAffiliateTags, isCompetitorUrl, extractCanonicalId } = require('./mirror');
const { cleanText, cleanProductTitle, isForeignOrIncompatibleProduct } = require('./textSanitizer');
const { shortenUrl } = require('./linkShortener');

async function fetchJson(url) {
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Accept': 'application/json' },
      timeout: 10000
    });
    return { status: res.status, data: res.data };
  } catch (e) {
    return { status: e.response?.status || 500, error: e.message };
  }
}

/**
 * Desempacota links de redes de afiliados de terceiros (ex: Awin ued=, Lomadee, etc)
 * para obter o link limpo da loja de destino antes de injetar a tag do PreçoSmart.
 */
function unpackRawStoreUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has('origin_link')) {
      return decodeURIComponent(parsed.searchParams.get('origin_link'));
    }
    if (parsed.searchParams.has('ued')) {
      return decodeURIComponent(parsed.searchParams.get('ued'));
    }
    if (parsed.searchParams.has('url')) {
      return decodeURIComponent(parsed.searchParams.get('url'));
    }
    if (parsed.searchParams.has('dest')) {
      return decodeURIComponent(parsed.searchParams.get('dest'));
    }
    return rawUrl;
  } catch (e) {
    return rawUrl;
  }
}

/**
 * Busca todas as categorias disponíveis na API do Garimpeiros
 */
async function fetchCategories() {
  try {
    const res = await fetchJson('https://api.garimpeiros.com.br/v3/categories');
    if (res.data?.success && Array.isArray(res.data.data)) {
      return res.data.data;
    }
    return [];
  } catch (err) {
    return [];
  }
}

/**
 * Coleta todas as promoções de todas as categorias de Garimpeiros.com.br
 * @param {number} limitPerCategory - Máximo de itens por categoria
 */
async function fetchAllGarimpeirosDeals(limitPerCategory = 5) {
  const deals = [];
  const seenIds = new Set();

  try {
    // 1. Coleta itens recentes e em destaque globais
    const [recentsRes, featuredRes] = await Promise.all([
      fetchJson('https://api.garimpeiros.com.br/v3/products/recents'),
      fetchJson('https://api.garimpeiros.com.br/v3/products/featured')
    ]);

    const globalProducts = [
      ...(recentsRes.data?.data?.products || []),
      ...(featuredRes.data?.data?.products || [])
    ];

    for (const p of globalProducts) {
      if (p.id && !seenIds.has(p.id)) {
        seenIds.add(p.id);
        deals.push(p);
      }
    }

    // 2. Coleta das principais categorias que têm ofertas ativas
    const categories = await fetchCategories();
    const activeCategories = categories.filter(c => c.qnt_ofertas > 0);

    for (const cat of activeCategories.slice(0, 15)) {
      try {
        const catDealsRes = await fetchJson(`https://api.garimpeiros.com.br/v3/products/featured?category=${cat.id}&per_page=${limitPerCategory}`);
        const catProducts = catDealsRes.data?.data?.products || [];
        for (const p of catProducts) {
          if (p.id && !seenIds.has(p.id)) {
            seenIds.add(p.id);
            deals.push(p);
          }
        }
      } catch (e) {
        console.error('Crawler error:', e.message);
      }
    }
  } catch (err) {
    console.error('Erro ao coletar promoções do Garimpeiros:', err.message);
  }

  // 3. Formata cada promoção para a estrutura oficial do PreçoSmart (com expansão e tag de afiliado obrigatória)
  const formattedDeals = [];

  for (const item of deals) {
    const rawTitle = String(item.nome || '').trim();
    const title = cleanProductTitle(rawTitle);
    if (!title || isForeignOrIncompatibleProduct(title)) continue;

    let storeUrl = unpackRawStoreUrl(item.link);
    if (!storeUrl) continue;

    try {
      if (/(?:meli\.la|bit\.ly|amzn\.to|tidd\.ly|maga\.lu|shope\.ee|shp\.ee|s\.shopee\.com\.br\/(?!an_redir))/i.test(storeUrl)) {
        storeUrl = await expandUrl(storeUrl);
      }
    } catch (_) {}

    if (!storeUrl || isCompetitorUrl(storeUrl)) continue;

    let affiliateUrl = '';
    try {
      affiliateUrl = await replaceAffiliateTags(storeUrl, title);
    } catch (_) {
      affiliateUrl = '';
    }
    if (!affiliateUrl || isCompetitorUrl(affiliateUrl)) continue;

    const canonicalId = extractCanonicalId(storeUrl) || extractCanonicalId(affiliateUrl);
    if (affiliateUrl.length > 80 && !affiliateUrl.includes('amazon.com.br/dp/')) {
      try {
        const short = await shortenUrl(affiliateUrl);
        if (short) affiliateUrl = short;
      } catch (_) {}
    }

    const storeName = cleanText(item.loja?.nome || item.loja || 'Loja Parceira');
    const priceCurrent = item.preco_novo ? Number(item.preco_novo).toFixed(2).replace('.', ',') : null;
    const priceOld = item.preco_original && Number(item.preco_original) > 0 ? Number(item.preco_original).toFixed(2).replace('.', ',') : null;
    const couponCode = cleanText((item.cupom || item.cupom2 || item.cupom3 || '').trim());
    const imageUrl = item.gcs_imagem_600 || item.gcs_imagem_300 || item.gcs_imagem_1080 || null;

    const payMethod = cleanText(typeof item.pagamento === 'string' ? item.pagamento : (item.pagamento?.nome || 'Pix / Cartão'));
    const curVal = Number(item.preco_novo) || 0;
    const oldVal = Number(item.preco_original) || 0;
    const hasDisc = oldVal > curVal && curVal > 0;
    const discPct = hasDisc ? Math.round(((oldVal - curVal) / oldVal) * 100) : 0;
    const savingsFmt = hasDisc && (oldVal - curVal) >= 1 ? (oldVal - curVal).toFixed(2).replace('.', ',') : null;

    const header = discPct >= 35
      ? `🚨 *PREÇO DESPENCOU (-${discPct}% OFF) • ${storeName.toUpperCase()}!* 💥`
      : `🔥 *ACHADO IMPERDÍVEL • ${storeName.toUpperCase()}!* ⚡`;

    let messageDraft = `${header}\n\n🛒 *${title}*\n\n`;
    if (hasDisc && priceCurrent) {
      messageDraft += `📉 De ~R$ ${priceOld}~ → 🔥 *POR R$ ${priceCurrent}* (${payMethod})\n`;
      if (savingsFmt) messageDraft += `💰 *Economia imediata: R$ ${savingsFmt}*\n`;
    } else if (priceCurrent) {
      messageDraft += `🔥 *POR APENAS: R$ ${priceCurrent}* (${payMethod})\n`;
    }
    messageDraft += `🏪 ${storeName}\n`;
    if (couponCode) {
      messageDraft += `🎟️ *Cupom:* \`${couponCode}\` _(toque para copiar)_\n`;
    }
    messageDraft += `\n👇 *GARANTA O SEU AGORA:*\n🔗 ${affiliateUrl}\n\n`;
    messageDraft += `⏳ _Estoque limitado — aproveite antes que o preço suba!_`;

    formattedDeals.push({
      id: item.id,
      canonicalId,
      title,
      store: storeName,
      rawUrl: storeUrl,
      affiliateUrl,
      priceCurrent,
      priceOld,
      coupon: couponCode,
      imageUrl,
      formattedText: messageDraft
    });
  }

  return formattedDeals;
}

module.exports = {
  fetchCategories,
  fetchAllGarimpeirosDeals,
  unpackRawStoreUrl
};
