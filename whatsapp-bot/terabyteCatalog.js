/**
 * @file terabyteCatalog.js — Catálogo Oficial de Parceiro TerabyteShop PreçoSmart
 * @description Gerencia os 269 links individuais criados no Painel de Parceiros Terabyte
 * (com código ?p=2043261, etiqueta &tag=precosterabyte e rastreio individual &pl=<id>),
 * rotação inteligente intercalada entre categorias, busca rápida e conversor de URLs
 * 100% em conformidade com o Regulamento do Programa de Parceiros (zero scraping na loja).
 */
'use strict';

const path = require('path');
const { readJsonSafeSync, writeJsonAtomicSync } = require('./atomicFile');
const { cleanProductTitle } = require('./textSanitizer');
const { getActivePromoEvent } = require('./configLoader');

const CATALOG_PATH = path.join(__dirname, 'terabyteCatalog.json');
const ROTATION_STATE_PATH = path.join(__dirname, 'terabyteRotationState.json');

const OWN_BRANDS_RX = /\b(superframe|gamer\s*ninja|spectrum|leonidas|prohome|dr\.?\s*office|doutor\s*office|pure\s*power|terabyte)\b/i;

// Itens de baixo desejo/comissão na rotação automática (continuam acessíveis via busca /terabyte <termo> e lookup de &pl=)
const LOW_DESIRE_HARDWARE_RX = /\b(geforce\s+g\s*210|gt\s*210|gt\s*610|gt\s*710|gt\s*730|ddr3\s+1gb|ddr3\s+2gb|fonte\s+.*(?:150w|200w|230w|250w)\b|mouse\s+.*office\b|ssd\s+.*(?:120gb|128gb)\b)\b/i;
const HIGH_DESIRE_HARDWARE_RX = /\b(rtx|rx\s*[6789]\d{2,3}|ryzen\s*[579]|core\s+i[579]|core\s+ultra|144hz|165hz|180hz|240hz|nvme|m\.2|1tb|2tb|water\s*cooler|80\s*plus|cadeira\s+gamer|superframe|gamer\s*ninja|ddr5|am5|b550|b650|x670)\b/i;

function isLowDesireHardware(item) {
  if (!item) return true;
  const title = String(item.title || '');
  const priceNum = parseBRL(item.price);
  if (LOW_DESIRE_HARDWARE_RX.test(title)) return true;
  if (Number.isFinite(priceNum) && priceNum > 0 && priceNum < 35) return true;
  return false;
}

function scoreTerabyteDesire(item) {
  const title = String(item?.title || '');
  const priceNum = parseBRL(item?.price) || 0;
  let score = 0;
  if (isLowDesireHardware(item)) score -= 100;
  if (isTerabyteOwnBrand(title)) score += 30;
  if (HIGH_DESIRE_HARDWARE_RX.test(title)) score += 25;
  if (item?.category === 'Cadeiras') score += 18;
  if (item?.category === 'Placas de Vídeo' || item?.category === 'Monitores' || item?.category === 'Processadores') score += 12;
  if (item?.imageUrl) score += 8;
  score += (Number(item?.discountPercent) || 0) * 0.6;
  if (priceNum >= 120 && priceNum <= 3500) score += 10;
  return score;
}

const CATEGORY_ORDER = [
  'Cadeiras',
  'Placas de Vídeo',
  'Monitores',
  'Processadores',
  'SSD',
  'Periféricos',
  'Placas-Mãe',
  'Gabinetes',
  'Fontes',
  'Coolers',
  'Memórias',
  'Notebooks'
];

const CATEGORY_EMOJI = {
  'SSD': '💾',
  'Placas de Vídeo': '🎮',
  'Coolers': '❄️',
  'Periféricos': '🖱️',
  'Cadeiras': '🪑',
  'Fontes': '⚡',
  'Placas-Mãe': '🧩',
  'Gabinetes': '🖥️',
  'Monitores': '🖥️',
  'Memórias': '🧠',
  'Processadores': '⚙️',
  'Notebooks': '💻'
};

let cachedCatalog = null;
let cachedIndexByProductId = null;
let cachedInterleaved = null;
let currentCursor = null;

function getTerabyteConfig(env = process.env) {
  return {
    partnerId: String(env.AFFILIATE_TERABYTE || '2043261').trim(),
    partnerTag: String(env.AFFILIATE_TERABYTE_TAG !== undefined ? env.AFFILIATE_TERABYTE_TAG : 'precosterabyte').trim()
  };
}

function parseBRL(val) {
  if (val === null || val === undefined || val === '') return NaN;
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  const cleaned = String(val).replace(/[^0-9.,]/g, '').trim();
  if (!cleaned) return NaN;
  if (cleaned.includes(',')) {
    return parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    return parseFloat(cleaned.replace(/\./g, ''));
  }
  return parseFloat(cleaned);
}

function formatBRL(num) {
  if (!Number.isFinite(num) || num <= 0) return null;
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function upgradeTerabyteImageUrl(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  const trimmed = imageUrl.trim();
  if (!trimmed) return null;
  if (trimmed.includes('img.terabyteshop.com.br/produto/m/')) {
    return trimmed.replace('/produto/m/', '/produto/g/');
  }
  return trimmed;
}

function normalizeStr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function isTerabyteOwnBrand(title) {
  return OWN_BRANDS_RX.test(String(title || ''));
}

function buildInterleavedOrder(items) {
  const buckets = new Map();
  for (const cat of CATEGORY_ORDER) buckets.set(cat, []);

  for (const item of items) {
    const cat = item.category || 'Hardware';
    if (!buckets.has(cat)) buckets.set(cat, []);
    buckets.get(cat).push(item);
  }

  // Dentro de cada categoria, prioriza itens de alto desejo (RTX/RX, Cadeiras, 144Hz+, NVMe, Marcas Próprias)
  // e rebaixa itens genéricos de baixo valor/conversão
  for (const arr of buckets.values()) {
    arr.sort((a, b) => scoreTerabyteDesire(b) - scoreTerabyteDesire(a));
  }

  // Intercala 1 item por categoria por rodada (variedade real no Grupo VIP)
  const result = [];
  const keys = Array.from(buckets.keys());
  let remaining = true;
  let round = 0;
  while (remaining) {
    remaining = false;
    for (const k of keys) {
      const arr = buckets.get(k);
      if (round < arr.length) {
        result.push(arr[round]);
        remaining = true;
      }
    }
    round++;
  }
  return result;
}

function loadTerabyteCatalog(reload = false) {
  if (!reload && cachedCatalog) return cachedCatalog;
  const loaded = readJsonSafeSync(CATALOG_PATH, null);
  const items = Array.isArray(loaded?.items) ? loaded.items : (Array.isArray(loaded) ? loaded : []);

  cachedCatalog = {
    generatedAt: loaded?.generatedAt || null,
    partnerId: String(loaded?.partnerId || getTerabyteConfig().partnerId),
    tag: String(loaded?.tag || getTerabyteConfig().partnerTag),
    sourceUrl: loaded?.sourceUrl || 'https://www.terabyteshop.com.br/ofertas',
    categoryCounts: loaded?.categoryCounts || {},
    items
  };

  cachedIndexByProductId = new Map();
  for (const it of items) {
    if (it.productId) {
      cachedIndexByProductId.set(String(it.productId), it);
    }
  }
  cachedInterleaved = buildInterleavedOrder(items);
  return cachedCatalog;
}

function findTerabyteProductById(productId) {
  if (!productId) return null;
  loadTerabyteCatalog();
  return cachedIndexByProductId.get(String(productId)) || null;
}

function extractTerabyteProductId(rawUrl) {
  const m = String(rawUrl || '').match(/terabyteshop\.com(?:\.br)?\/produto\/(\d+)(?:\/|$|\?)/i);
  return m ? m[1] : null;
}

function findTerabyteProductByUrl(rawUrl) {
  const id = extractTerabyteProductId(rawUrl);
  return id ? findTerabyteProductById(id) : null;
}

/**
 * Converte qualquer URL da TerabyteShop para o formato oficial de parceiro:
 * - Reaproveita o link exato com `&pl=<id>` quando o produto está no catálogo salvo no painel
 * - Remove `p`, `tag`, `pl` e UTMs de terceiros (nunca vaza comissão)
 * - Preserva query params funcionais (ex.: Monte seu PC -> usa `&p=XXXXX&tag=...`)
 */
function buildTerabyteAffiliateUrl(rawUrl, env = process.env) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const cleanInput = rawUrl.trim().replace(/[.,;:!?*_~)\]}>]+$/, '');
  let urlObj;
  try {
    urlObj = new URL(cleanInput);
  } catch (_) {
    return '';
  }

  const host = urlObj.hostname.toLowerCase();
  if (!host.includes('terabyteshop.com')) return '';

  const { partnerId, partnerTag } = getTerabyteConfig(env);
  if (!partnerId) return '';

  // Se o produto já foi salvo individualmente no Painel de Parceiros com o mesmo partnerId/tag, usa o link com &pl=
  const prodId = extractTerabyteProductId(cleanInput);
  if (prodId) {
    const saved = findTerabyteProductById(prodId);
    if (saved && saved.affiliateUrl && saved.pl) {
      try {
        const savedObj = new URL(saved.affiliateUrl);
        if (
          savedObj.searchParams.get('p') === partnerId &&
          (!partnerTag || savedObj.searchParams.get('tag') === partnerTag)
        ) {
          return saved.affiliateUrl;
        }
      } catch (_) {}
    }
  }

  // Limpa qualquer afiliado anterior e parâmetros de rastreio concorrentes
  [
    'p', 'tag', 'pl',
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'gclid', 'fbclid', 'srsltid', 'clickref', 'ref'
  ].forEach((k) => urlObj.searchParams.delete(k));

  // URLSearchParams adiciona `?p=` quando vazio ou `&p=` quando já existem parâmetros (ex.: Monte seu PC)
  urlObj.searchParams.set('p', partnerId);
  if (partnerTag) {
    urlObj.searchParams.set('tag', partnerTag);
  }
  urlObj.hash = '';

  return urlObj.toString();
}

function buildTerabyteOfferMessage(item, env = process.env) {
  if (!item) return '';
  const cleanTitle = cleanProductTitle(item.title || 'Oferta TerabyteShop', { maxLength: 105 });
  const affiliateUrl = buildTerabyteAffiliateUrl(item.affiliateUrl || item.cleanUrl, env);
  const priceNum = parseBRL(item.price);
  const oldPriceNum = parseBRL(item.oldPrice);
  const priceFmt = formatBRL(priceNum);
  const oldPriceFmt = (Number.isFinite(oldPriceNum) && Number.isFinite(priceNum) && oldPriceNum > priceNum)
    ? formatBRL(oldPriceNum)
    : null;
  const discountPercent = (Number.isFinite(oldPriceNum) && Number.isFinite(priceNum) && oldPriceNum > priceNum)
    ? Math.round(((oldPriceNum - priceNum) / oldPriceNum) * 100)
    : (Number(item.discountPercent) || null);
  const savingsNum = (Number.isFinite(oldPriceNum) && Number.isFinite(priceNum) && oldPriceNum > priceNum)
    ? Number((oldPriceNum - priceNum).toFixed(2))
    : 0;
  const savingsFmt = savingsNum >= 1 ? formatBRL(savingsNum) : null;

  const emoji = CATEGORY_EMOJI[item.category] || '🖥️';
  const promoEvent = getActivePromoEvent();
  const evTag = promoEvent.active ? `${promoEvent.tag} • ` : '';

  let header = `${emoji} *${evTag}OFERTA HARDWARE • TERABYTE SHOP!* 🔥`;
  if (discountPercent && discountPercent >= 35) {
    header = `🚨 *${evTag}PREÇO DESPENCOU (-${discountPercent}% OFF) • TERABYTE!* 💥`;
  } else if (item.category === 'Cadeiras') {
    header = `🪑 *${evTag}OFERTA CADEIRA GAMER • TERABYTE!* 🔥`;
  } else if (item.category === 'Placas de Vídeo') {
    header = `🎮 *${evTag}PLACA DE VÍDEO EM OFERTA • TERABYTE!* ⚡`;
  } else if (item.category === 'Monitores') {
    header = `🖥️ *${evTag}MONITOR GAMER EM OFERTA • TERABYTE!* ⚡`;
  }

  let copy = `${header}\n\n🛒 *${cleanTitle}*\n`;
  if (item.category) {
    copy += `📂 Categoria: ${item.category}${isTerabyteOwnBrand(cleanTitle) ? ' • ⭐ *Destaque Terabyte*' : ''}\n`;
  }
  copy += '\n';

  if (oldPriceFmt && priceFmt) {
    copy += `📉 De ~R$ ${oldPriceFmt}~ → 🔥 *POR R$ ${priceFmt}*`;
    if (discountPercent) copy += ` *(-${discountPercent}% OFF)*`;
    copy += '\n';
    if (savingsFmt) copy += `💰 *Economia no PIX/Boleto: R$ ${savingsFmt}*\n`;
  } else if (priceFmt) {
    copy += `🔥 *POR APENAS: R$ ${priceFmt}* _(à vista no PIX/Boleto)_\n`;
  }

  copy += '🏪 TerabyteShop\n';
  copy += `\n👇 *GARANTA O SEU NO SITE OFICIAL:*\n🔗 ${affiliateUrl}\n\n`;
  copy += '⏳ _Preço promocional à vista sujeito a alteração e estoque!_\n\n';
  copy += '🧡 *Parceiro TerabyteShop • PreçoSmart*';

  return copy;
}

function loadCursor() {
  if (currentCursor !== null) return currentCursor;
  const st = readJsonSafeSync(ROTATION_STATE_PATH, { index: 0 });
  currentCursor = Number.isInteger(st?.index) && st.index >= 0 ? st.index : 0;
  return currentCursor;
}

function saveCursor(idx) {
  currentCursor = idx;
  try {
    writeJsonAtomicSync(ROTATION_STATE_PATH, { index: idx, updatedAt: new Date().toISOString() }, 0);
  } catch (_) {}
}

function formatDealObject(item, env = process.env) {
  if (!item) return null;
  const affiliateUrl = buildTerabyteAffiliateUrl(item.affiliateUrl || item.cleanUrl, env);
  if (!affiliateUrl) return null;
  return {
    type: 'product',
    id: item.productId ? `tera_${item.productId}` : `tera_${Date.now()}`,
    productId: item.productId || null,
    pl: item.pl || null,
    store: 'TerabyteShop',
    category: item.category || 'Hardware',
    title: cleanProductTitle(item.title || 'Oferta TerabyteShop', { maxLength: 105 }),
    price: item.price || null,
    oldPrice: item.oldPrice || null,
    discountPercent: item.discountPercent || null,
    url: affiliateUrl,
    rawUrl: item.cleanUrl || affiliateUrl,
    imageUrl: upgradeTerabyteImageUrl(item.imageUrl),
    text: buildTerabyteOfferMessage(item, env)
  };
}

/**
 * Retorna a próxima oferta TerabyteShop em rotação intercalada por categoria.
 * Aceita filtro opcional de categoria (ex.: 'cadeiras', 'ssd', 'monitores').
 */
function getSpecificTerabyteDeal(categoryFilter = null, env = process.env) {
  loadTerabyteCatalog();
  const fullPool = cachedInterleaved || [];
  if (fullPool.length === 0) return null;

  // Na rotação automática, filtra itens de baixo desejo (ex.: GT 210, fonte 200W, mouse R$ 6,99)
  const curatedPool = fullPool.filter((it) => !isLowDesireHardware(it));
  const pool = curatedPool.length > 0 ? curatedPool : fullPool;

  if (categoryFilter) {
    const normFilter = normalizeStr(categoryFilter);
    const matching = pool.filter((it) => normalizeStr(it.category).includes(normFilter));
    const fallbackMatch = matching.length > 0 ? matching : fullPool.filter((it) => normalizeStr(it.category).includes(normFilter));
    if (fallbackMatch.length === 0) return null;
    const picked = fallbackMatch[Math.floor(Math.random() * Math.min(fallbackMatch.length, 6))];
    return formatDealObject(picked, env);
  }

  let idx = loadCursor();
  if (idx >= pool.length) idx = 0;
  const picked = pool[idx];
  saveCursor((idx + 1) % pool.length);
  return formatDealObject(picked, env);
}

/**
 * Pesquisa produtos no catálogo Terabyte (por nome, categoria ou marca).
 */
function searchTerabyteCatalog(query, limit = 5, env = process.env) {
  loadTerabyteCatalog();
  const pool = cachedInterleaved || [];
  const normQ = normalizeStr(query);
  if (!normQ) return [];

  const tokens = normQ.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];

  const scored = [];
  for (const item of pool) {
    const hay = normalizeStr(`${item.title} ${item.category}`);
    const matchedTokens = tokens.filter((t) => hay.includes(t));
    if (matchedTokens.length === 0) continue;

    let score = matchedTokens.length * 10;
    if (matchedTokens.length === tokens.length) score += 20;
    if (normalizeStr(item.category).includes(normQ)) score += 15;
    if (isTerabyteOwnBrand(item.title)) score += 5;
    score += (Number(item.discountPercent) || 0) * 0.2;
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => formatDealObject(s.item, env)).filter(Boolean);
}

function getTerabyteCatalogStats() {
  const cat = loadTerabyteCatalog();
  const { partnerId, partnerTag } = getTerabyteConfig();
  return {
    totalProducts: cat.items.length,
    totalWithLinkId: cat.items.filter((i) => Boolean(i.pl)).length,
    ownBrandCount: cat.items.filter((i) => isTerabyteOwnBrand(i.title)).length,
    categories: cat.categoryCounts,
    partnerId,
    partnerTag,
    generatedAt: cat.generatedAt,
    cursor: loadCursor()
  };
}

module.exports = {
  loadTerabyteCatalog,
  getTerabyteConfig,
  getTerabyteCatalogStats,
  findTerabyteProductById,
  findTerabyteProductByUrl,
  extractTerabyteProductId,
  buildTerabyteAffiliateUrl,
  buildTerabyteOfferMessage,
  getSpecificTerabyteDeal,
  searchTerabyteCatalog,
  upgradeTerabyteImageUrl,
  isTerabyteOwnBrand,
  isLowDesireHardware,
  scoreTerabyteDesire
};
