/**
 * @file instantSearch.js — Motor de Busca Instantânea Multi-Loja (!quero / /quero)
 * @description Permite que membros do Grupo VIP (com proteção anti-spam) ou o admin
 * busquem qualquer produto e recebam em segundos as melhores ofertas reais da:
 *   • TerabyteShop (269 links individuais com &pl=)
 *   • AWIN (12.500+ produtos de KaBuM, Nike, Olympikus, Stanley, LG, AliExpress, etc.)
 *   • Shopee Open API + Link oficial de Categoria Shopee (3%)
 *   • Mercado Livre API / Afiliado oficial
 * Sempre com links 100% monetizados com as tags do PreçoSmart.
 */
'use strict';

const path = require('path');
const { readJsonSafeSync } = require('./atomicFile');
const { searchTerabyteCatalog } = require('./terabyteCatalog');
const { findShopeeCategory } = require('./shopeeCategories');
const { isShopeeApiConfigured, fetchExtraCommissionOffers, generateShortLink: generateShopeeShortLink } = require('./shopeeApi');
const { isMlApiConfigured, searchMlProductDeals } = require('./mlApi');
const { getAwinMerchants } = require('./configLoader');
const { cleanProductTitle } = require('./textSanitizer');
const { AFFILIATE } = require('./catalog');

const AWIN_DATA_PATH = path.join(__dirname, 'awinDealsData.json');

let awinIndexCache = null;
let awinLoadedAt = 0;
const AWIN_CACHE_TTL_MS = 10 * 60 * 1000;

const userCooldowns = new Map();
let lastGlobalGroupSearchAt = 0;

function normalizeText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseBRL(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const n = parseFloat(String(val).replace(/[^0-9.,]/g, '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function fmtBRL(val) {
  const n = parseBRL(val);
  if (n <= 0) return null;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
}

function checkSearchCooldown(senderId, { isOwner = false, isGroup = true, userCooldownMs = 45000, globalGroupCooldownMs = 10000 } = {}) {
  if (isOwner) return { allowed: true, waitSec: 0 };
  const now = Date.now();
  if (isGroup && now - lastGlobalGroupSearchAt < globalGroupCooldownMs) {
    return { allowed: false, waitSec: Math.ceil((globalGroupCooldownMs - (now - lastGlobalGroupSearchAt)) / 1000) };
  }
  const key = String(senderId || 'anon');
  const lastUser = userCooldowns.get(key) || 0;
  if (now - lastUser < userCooldownMs) {
    return { allowed: false, waitSec: Math.ceil((userCooldownMs - (now - lastUser)) / 1000) };
  }
  userCooldowns.set(key, now);
  if (isGroup) lastGlobalGroupSearchAt = now;
  if (userCooldowns.size > 500) {
    for (const [k, ts] of userCooldowns.entries()) {
      if (now - ts > userCooldownMs * 2) userCooldowns.delete(k);
    }
  }
  return { allowed: true, waitSec: 0 };
}

function loadAwinFlatProducts() {
  const now = Date.now();
  if (awinIndexCache && now - awinLoadedAt < AWIN_CACHE_TTL_MS) return awinIndexCache;
  const raw = readJsonSafeSync(AWIN_DATA_PATH, null);
  if (!raw || typeof raw !== 'object') {
    awinIndexCache = [];
    awinLoadedAt = now;
    return awinIndexCache;
  }

  const merchants = getAwinMerchants().filter((m) => {
    if (m.enabled === false) return false;
    return m.approvedEnvVar ? process.env[m.approvedEnvVar] === 'true' : m.approved !== false;
  });

  const awinId = String(process.env.AFFILIATE_AWIN || AFFILIATE.awin || '3077915');
  const flat = [];
  const seen = new Set();

  for (const m of merchants) {
    const arr = Array.isArray(raw[m.dataKey]) ? raw[m.dataKey] : [];
    for (const it of arr) {
      if (!it || !it.title) continue;
      const url = it.deeplinkTracking || (it.deeplink ? `https://www.awin1.com/cread.php?awinmid=${m.mid}&awinaffid=${awinId}&clickref=quero&ued=${encodeURIComponent(it.deeplink)}` : '');
      if (!url || !url.includes(`awinaffid=${awinId}`)) continue;
      const key = `${m.brandKey}:${it.id || it.title.slice(0, 40)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      flat.push({
        store: m.name,
        brandKey: m.brandKey,
        title: cleanProductTitle(it.title, { maxLength: 92 }),
        normTitle: normalizeText(`${it.title} ${m.name} ${it.categories || ''}`),
        priceNum: parseBRL(it.priceCurrent || it.price),
        priceText: fmtBRL(it.priceCurrent || it.price),
        discountPercent: parseInt(String(it.discount || '').replace(/[^0-9]/g, ''), 10) || 0,
        url
      });
    }
  }

  awinIndexCache = flat;
  awinLoadedAt = now;
  return awinIndexCache;
}

function searchAwinCatalog(query, limit = 3) {
  const normQ = normalizeText(query);
  const tokens = normQ.split(' ').filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];

  const products = loadAwinFlatProducts();
  const matches = [];
  for (const p of products) {
    let hitCount = 0;
    for (const tok of tokens) {
      if (p.normTitle.includes(tok)) hitCount++;
    }
    if (hitCount === 0) continue;
    if (tokens.length >= 2 && hitCount < Math.ceil(tokens.length * 0.6)) continue;

    let score = hitCount * 15;
    if (hitCount === tokens.length) score += 25;
    if (p.normTitle.includes(normQ)) score += 20;
    score += Math.min(20, (p.discountPercent || 0) * 0.4);
    matches.push({ ...p, score });
  }

  matches.sort((a, b) => b.score - a.score || (a.priceNum || 99999) - (b.priceNum || 99999));

  // Diversifica lojas
  const picked = [];
  const usedStores = new Set();
  for (const m of matches) {
    if (picked.length >= limit) break;
    if (!usedStores.has(m.store) || matches.length <= limit) {
      picked.push(m);
      usedStores.add(m.store);
    }
  }
  return picked;
}

/**
 * Executa busca multi-loja (Terabyte + AWIN + Shopee + Mercado Livre).
 */
async function searchMultiStoreOffers(rawQuery, { limit = 4, includeLiveApis = true } = {}) {
  const query = String(rawQuery || '').replace(/https?:\/\/\S+/gi, '').trim().slice(0, 80);
  if (query.length < 2) return { query, results: [], fallbackLinks: [] };

  const results = [];

  // 1. TerabyteShop (local instantâneo — 269 links com &pl=)
  try {
    const tera = searchTerabyteCatalog(query, 2);
    for (const t of tera) {
      results.push({
        store: 'TerabyteShop',
        emoji: '🧡',
        title: t.title,
        price: t.price || null,
        discountPercent: t.discountPercent || 0,
        url: t.url,
        priority: 30
      });
    }
  } catch (_) {}

  // 2. AWIN (local instantâneo — 12.500+ produtos de KaBuM, Nike, Stanley, LG, AliExpress, etc.)
  try {
    const awin = searchAwinCatalog(query, 2);
    for (const a of awin) {
      results.push({
        store: a.store,
        emoji: '🏷️',
        title: a.title,
        price: a.priceText,
        discountPercent: a.discountPercent || 0,
        url: a.url,
        priority: 22
      });
    }
  } catch (_) {}

  // 3. APIs ao vivo (Shopee Open API + Mercado Livre API) com timeout seguro
  if (includeLiveApis) {
    const liveTasks = [];

    if (isShopeeApiConfigured()) {
      liveTasks.push((async () => {
        try {
          const shpOffers = await Promise.race([
            fetchExtraCommissionOffers({ keyword: query, limit: 4, minCommissionRate: 0.03, minRating: 4.5, minSales: 5 }),
            new Promise((r) => setTimeout(() => r([]), 3500))
          ]);
          const top = Array.isArray(shpOffers) ? shpOffers[0] : null;
          if (top && top.productLink) {
            const short = (await generateShopeeShortLink(top.productLink, ['precosmart', 'quero'], { skipExpand: true })) || top.offerLink;
            if (short) {
              results.push({
                store: 'Shopee Oficial',
                emoji: '🛍️',
                title: cleanProductTitle(top.title, { maxLength: 92 }),
                price: fmtBRL(top.salePrice),
                discountPercent: top.discPct || 0,
                url: short,
                priority: 26
              });
            }
          }
        } catch (_) {}
      })());
    }

    if (isMlApiConfigured()) {
      liveTasks.push((async () => {
        try {
          const mlRes = await Promise.race([
            searchMlProductDeals(query, { limit: 2 }),
            new Promise((r) => setTimeout(() => r(null), 3500))
          ]);
          const top = mlRes?.deals?.[0];
          if (top && top.affiliateUrl) {
            results.push({
              store: 'Mercado Livre',
              emoji: '🟡',
              title: cleanProductTitle(top.title, { maxLength: 92 }),
              price: top.priceCurrent ? `R$ ${top.priceCurrent}` : null,
              discountPercent: top.discPct || 0,
              url: top.affiliateUrl,
              priority: 27
            });
          }
        } catch (_) {}
      })());
    }

    await Promise.all(liveTasks);
  }

  // Deduplica por URL e diversifica por loja
  const seenUrls = new Set();
  const finalList = [];
  results.sort((a, b) => (b.priority + (b.discountPercent || 0) * 0.4) - (a.priority + (a.discountPercent || 0) * 0.4));
  for (const r of results) {
    if (finalList.length >= limit) break;
    if (!r.url || seenUrls.has(r.url)) continue;
    seenUrls.add(r.url);
    finalList.push(r);
  }

  // Links de busca afiliados extras (Amazon + Mercado Livre + Categoria Shopee 3%)
  const amzTag = process.env.AFFILIATE_AMAZON || AFFILIATE.amazon || 'precosmartapp-20';
  const mlWord = process.env.AFFILIATE_ML || AFFILIATE.ml || 'azs5603820';
  const mlTool = process.env.AFFILIATE_ML_TOOL || AFFILIATE.mlTool || '12773754';
  const qEnc = encodeURIComponent(query);
  const mlSlug = encodeURIComponent(query.toLowerCase().replace(/\s+/g, '-'));

  const fallbackLinks = [
    { store: 'Amazon Brasil', emoji: '📦', url: `https://www.amazon.com.br/s?k=${qEnc}&tag=${amzTag}` },
    { store: 'Mercado Livre', emoji: '🟡', url: `https://lista.mercadolivre.com.br/${mlSlug}?matt_word=${mlWord}&matt_tool=${mlTool}` }
  ];

  const shpCat = findShopeeCategory({ title: query });
  if (shpCat && shpCat.url) {
    fallbackLinks.push({ store: `Shopee (${shpCat.label})`, emoji: shpCat.emoji || '🛍️', url: shpCat.url });
  }

  return { query, results: finalList, fallbackLinks };
}

function formatInstantSearchReply({ query, results, fallbackLinks }) {
  const safeQ = String(query || '').trim();
  if (!results || results.length === 0) {
    const fbLines = (fallbackLinks || []).map((f) => `${f.emoji} *${f.store}:* ${f.url}`).join('\n');
    return (
      `🔎 *BUSCA RÁPIDA PREÇOSMART — "${safeQ.toUpperCase()}"*\n\n` +
      `Não encontrei esse item exato nas ofertas fixadas agora, mas já separei a busca oficial com os melhores preços:\n\n` +
      `${fbLines}\n\n` +
      `💡 _Dica: tente também palavras mais curtas como \`!quero cadeira\`, \`!quero monitor\` ou \`!quero tenis\`._`
    );
  }

  const itemsText = results.map((r, i) => {
    const discTag = r.discountPercent >= 10 ? ` *(-${r.discountPercent}% OFF)*` : '';
    const priceLine = r.price ? `💥 *${r.price}*${discTag} • ` : '';
    return `*${i + 1}. ${r.title}*\n${priceLine}${r.emoji} ${r.store}\n🔗 ${r.url}`;
  }).join('\n\n');

  const extraLines = (fallbackLinks || []).slice(0, 2).map((f) => `${f.emoji} *Mais na ${f.store}:* ${f.url}`).join('\n');

  return (
    `🔎 *ACHADOS PREÇOSMART PARA "${safeQ.toUpperCase()}"* ⚡\n\n` +
    `${itemsText}\n\n` +
    `${extraLines ? `${extraLines}\n\n` : ''}` +
    `⏳ _Preços sujeitos a alteração de estoque!_`
  );
}

module.exports = {
  searchMultiStoreOffers,
  searchAwinCatalog,
  formatInstantSearchReply,
  checkSearchCooldown
};
