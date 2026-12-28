/**
 * @file vitrineService.js — Serviço de Dados Curados & Auditoria de Links da Vitrine Web
 * @description Carrega os catálogos oficiais do bot (`whatsapp-bot/`), decora e valida
 * 100% das URLs com `affiliateLinks.js`, descarta qualquer item sem link válido e
 * mantém cache em memória por 5 minutos para respostas rápidas no Render/local.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPartnerStoreDirectory,
  decorateAffiliateUrl,
  getAffiliateConfig,
  validateAffiliateUrl,
} from './affiliateLinks.js';
import {
  getAllBrandAgentLiveDeals,
  getBrandAgentsStatus,
} from './brandAgents.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_DATA_DIR = path.resolve(__dirname, '../../whatsapp-bot');

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedPayload = null;
let cachedAt = 0;
let cachedFingerprint = '';
let cachedFullCatalog = null;
let cachedStoreCounts = [];
let cachedCategoryCounts = [];

const WATCHED_BOT_FILES = [
  'awinDealsData.json',
  'terabyteCatalog.json',
  'shopeeCategories.json',
  'config/stores.json',
  'config/communityGroups.json',
];

const DEFAULT_COMMUNITY_GROUPS = [
  {
    id: 'hardware_gamer',
    name: 'Hardware & PC Gamer',
    shortName: 'Hardware & Gamer',
    description: 'Placas de vídeo, SSDs, monitores, periféricos, celulares e tech.',
    inviteUrl: 'https://chat.whatsapp.com/J4nrpYju4g7GafE54BNChO',
  },
  {
    id: 'moda_calcados',
    name: 'Moda & Calçados',
    shortName: 'Moda & Calçados',
    description: 'Tênis, roupas esportivas, calçados e acessórios das grandes marcas.',
    inviteUrl: 'https://chat.whatsapp.com/GOcKIThVX4U1ga2YN7Ka3Z',
  },
  {
    id: 'casa_eletro',
    name: 'Casa & Eletrodomésticos',
    shortName: 'Casa & Eletro',
    description: 'Stanley, eletrodomésticos, TVs, ar-condicionado, cozinha, LEGO e presentes.',
    inviteUrl: 'https://chat.whatsapp.com/LJe9FKiRGyx1JoCL6EOoml',
  },
  {
    id: 'beleza_cuidados',
    name: 'Beleza & Cuidados',
    shortName: 'Beleza & Cuidados',
    description: 'Perfumes, skincare, farmácia, suplementos e cuidados pessoais.',
    inviteUrl: 'https://chat.whatsapp.com/Ikso5PjCorH1ET14ZBh2XM',
  },
  {
    id: 'shopee_cupons',
    name: 'Achados Shopee & Cupons',
    shortName: 'Shopee & Cupons',
    description: 'Achadinhos virais, importados AliExpress, ofertas relâmpago e cupons.',
    inviteUrl: 'https://chat.whatsapp.com/KKvYBd7obsEB0pNDvF0UYs',
  },
];

const STORE_CANONICAL_MAP = new Map([
  ['aliexpress', 'AliExpress Brasil'],
  ['aliexpress brasil', 'AliExpress Brasil'],
  ['terabyte', 'TerabyteShop'],
  ['terabyteshop', 'TerabyteShop'],
  ['kabum', 'KaBuM! Brasil'],
  ['kabum!', 'KaBuM! Brasil'],
  ['kabum! brasil', 'KaBuM! Brasil'],
  ['nike', 'Nike Brasil'],
  ['nike brasil', 'Nike Brasil'],
  ['puma', 'Puma Brasil'],
  ['puma brasil', 'Puma Brasil'],
  ['mizuno', 'Mizuno Brasil'],
  ['mizuno brasil', 'Mizuno Brasil'],
  ['olympikus', 'Olympikus'],
  ['lacoste', 'Lacoste Brasil'],
  ['lacoste brasil', 'Lacoste Brasil'],
  ['havaianas', 'Havaianas Brasil'],
  ['havaianas brasil', 'Havaianas Brasil'],
  ['stanley', 'Stanley Brasil'],
  ['stanley brasil', 'Stanley Brasil'],
  ['lg', 'LG Brasil'],
  ['lg brasil', 'LG Brasil'],
  ['c&a', 'C&A Brasil'],
  ['c&a brasil', 'C&A Brasil'],
  ['amazon', 'Amazon Brasil'],
  ['amazon brasil', 'Amazon Brasil'],
  ['magalu', 'Magazine Luiza'],
  ['magazine luiza', 'Magazine Luiza'],
  ['mercado livre', 'Mercado Livre'],
  ['mercadolivre', 'Mercado Livre'],
  ['shopee', 'Shopee Brasil'],
  ['shopee brasil', 'Shopee Brasil'],
  ['drogaria venancio', 'Drogaria Venâncio'],
  ['drogaria venâncio', 'Drogaria Venâncio'],
  ['lego', 'LEGO Brasil'],
  ['lego brasil', 'LEGO Brasil'],
  ['shark-ninja', 'Shark-Ninja'],
  ['ninja', 'Shark-Ninja'],
]);

function normalizeStoreName(storeName) {
  const raw = String(storeName || '').trim();
  if (!raw) return 'Loja Parceira';
  return STORE_CANONICAL_MAP.get(raw.toLowerCase()) || raw;
}

function loadCommunityGroupsDirectory() {
  const cfg = readBotJsonSafe('config/communityGroups.json', null);
  const byId = new Map();
  for (const ag of Array.isArray(cfg?.categoryAgents) ? cfg.categoryAgents : []) {
    if (ag?.id) byId.set(ag.id, ag);
  }
  return DEFAULT_COMMUNITY_GROUPS.map((def) => {
    const live = byId.get(def.id);
    return {
      ...def,
      name: live?.name || def.name,
      inviteUrl:
        live?.inviteUrl && /^https:\/\/chat\.whatsapp\.com\//i.test(live.inviteUrl)
          ? live.inviteUrl
          : def.inviteUrl,
    };
  });
}

function resolveCommunityCategoryId({ store = '', title = '', rawCategory = '', network = '', couponCode = '' } = {}) {
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

  const lowStore = norm(store);
  const lowTitle = norm(title);
  const lowCat = norm(rawCategory);
  const lowNet = norm(network);
  const hay = `${lowTitle} ${lowCat}`;

  if (lowNet === 'shopee' || /\bshopee\b/.test(lowStore)) {
    return 'shopee_cupons';
  }
  if (/\b(terabyte|kabum|pichau)\b/.test(lowStore)) {
    return 'hardware_gamer';
  }
  if (/\b(nike|puma|mizuno|olympikus|under\s*armour|lacoste|c&a|havaianas|hope|clovis|decathlon|lauri|fossil)\b/.test(lowStore)) {
    return 'moda_calcados';
  }
  if (/\b(boticario|eudora|quem\s*disse|berenice|o\.?u\.?i|venancio|drogaria|farmacia)\b/.test(lowStore)) {
    return 'beleza_cuidados';
  }
  if (/\b(stanley|shark|ninja|giuliana|lego)\b/.test(lowStore)) {
    return 'casa_eletro';
  }
  if (/\blg\b/.test(lowStore)) {
    if (/\b(monitor|notebook|gram|ultragear)\b/.test(hay)) return 'hardware_gamer';
    return 'casa_eletro';
  }
  if (/\baliexpress\b/.test(lowStore)) {
    return 'shopee_cupons';
  }

  if (/\b(rtx|gtx|rx\s*\d|radeon|geforce|placa\s+de\s+video|placa.?mae|processador|ryzen|intel\s+core|ssd|nvme|memoria\s+ram|ddr[45]|fonte\s+\d{3,4}w|gabinete|cooler|monitor|teclado|mouse|headset|cadeira\s+gamer|pc\s+gamer|notebook|macbook|playstation|ps5|xbox|nintendo|dualsense|smartphone|iphone|galaxy|redmi|poco|motorola|tablet|ipad|kindle|smartwatch|fone|airpods|roteador|webcam|microfone|hardware|perifericos|informatica)\b/.test(hay)) {
    return 'hardware_gamer';
  }
  if (/\b(perfume|colonia|body\s+splash|hidratante|creme|serum|protetor\s+solar|shampoo|condicionador|capilar|maquiagem|batom|skincare|vitamina|creatina|whey|colageno|suplemento|desodorante|secador|chapinha|barbeador|depilador|beleza|saude)\b/.test(hay)) {
    return 'beleza_cuidados';
  }
  if (/\b(tenis|sapato|sapatenis|chinelo|sandalia|bota|chuteira|camiseta|camisa|jaqueta|moletom|blusa|casaco|calca|bermuda|short|vestido|saia|cueca|calcinha|sutia|lingerie|pijama|meia|bone|mochila|bolsa|carteira|cinto|oculos|relogio|calcados|moda|feminino|masculino|infantil|unissex|esporte)\b/.test(hay)) {
    return 'moda_calcados';
  }
  if (/\b(air\s*fryer|airfryer|fritadeira|cafeteira|liquidificador|batedeira|panela|frigideira|garrafa|copo|aspirador|geladeira|refrigerador|fogao|cooktop|micro.?ondas|maquina\s+de\s+lavar|lava\s+e\s+seca|ar.?condicionado|ventilador|climatizador|umidificador|smart\s*tv|tv\s+\d{2}|soundbar|colchao|travesseiro|lencol|edredom|toalha|escrivaninha|cadeira|mesa|sofa|ferramenta|parafusadeira|furadeira|casa|eletro|jardim|cozinha|brinquedo)\b/.test(hay)) {
    return 'casa_eletro';
  }
  if (couponCode) return 'shopee_cupons';
  return 'casa_eletro';
}

function getBotFilesFingerprint() {
  let maxMtime = 0;
  const parts = [];
  for (const rel of WATCHED_BOT_FILES) {
    try {
      const st = fs.statSync(path.join(BOT_DATA_DIR, rel));
      parts.push(`${rel}:${Math.round(st.mtimeMs)}:${st.size}`);
      if (st.mtimeMs > maxMtime) maxMtime = st.mtimeMs;
    } catch {
      parts.push(`${rel}:0:0`);
    }
  }
  return {
    fingerprint: parts.join('|'),
    latestBotUpdateIso: maxMtime > 0 ? new Date(maxMtime).toISOString() : null,
  };
}

// Itens genéricos de baixo desejo na Terabyte: continuam pesquisáveis, apenas ficam atrás nos Destaques
const LOW_DESIRE_HARDWARE_RX =
  /\b(geforce\s+g\s*210|gt\s*210|gt\s*610|gt\s*710|gt\s*730|ddr3\s+1gb|ddr3\s+2gb|fonte\s+.*(?:150w|200w|230w|250w)\b|mouse\s+.*office\b|ssd\s+.*(?:120gb|128gb)\b)\b/i;

const MAX_AWIN_CURATED = 120;
const MAX_AWIN_PER_MERCHANT = 10;
const VERIFY_PER_MERCHANT = 16;
const CANDIDATE_POOL_PER_MERCHANT = 40;
const IMAGE_OK_TTL_MS = 6 * 60 * 60 * 1000;
const IMAGE_BAD_TTL_MS = 60 * 60 * 1000;
const VERIFY_INTERVAL_MS = 60 * 60 * 1000;
const KABUM_SYNTHETIC_S3_RX =
  /^https?:\/\/images\.kabum\.com\.br\/produtos\/fotos\/\d+\/\d+_[gmp]\.jpe?g(?:\?.*)?$/i;
const STANLEY_DEAD_FBITS_RX = /^https?:\/\/stanley\.fbitsstatic\.net\//i;
const PUMA_PLACEHOLDER_BYTES = 49448;
const PUMA_IMAGE_OVERRIDES = {
  '530089': 'https://images.puma.net/images/530089/01/bv/fnd/PNA/',
  '075487': 'https://images.puma.net/images/075487/01/fnd/IND/',
  '022416': 'https://images.puma.net/images/022416/01/bv/fnd/PNA/',
  '023745': 'https://images.puma.net/images/023745/01/bv/fnd/PNA/',
};

const PROBE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
};

const imageHealthCache = new Map();
let lastImageVerificationAt = null;
let lastImageVerificationMs = 0;
let inFlightImageVerify = null;

function readBotJsonSafe(relativePath, fallback) {
  try {
    const full = path.join(BOT_DATA_DIR, relativePath);
    if (!fs.existsSync(full)) return fallback;
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * Converte string monetária brasileira ou numérica em float seguro.
 */
function parseBRL(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val).replace(/[^0-9.,]/g, '').trim();
  if (!cleaned) return 0;
  if (cleaned.includes(',')) {
    const n = parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    const n = parseFloat(cleaned.replace(/\./g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function formatBRL(num) {
  const n = Number(num) || 0;
  if (n <= 0) return null;
  return `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Interpreta datas ISO 8601 e formato brasileiro `DD/MM/YYYY [HH:mm[:ss]]`
 * sem deixar `Date.parse()` inverter dia/mês.
 */
function parseVoucherDateMs(raw) {
  if (!raw) return NaN;
  const s = String(raw).trim();
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (br) {
    const [, dd, mm, yyyy, hh = '23', min = '59', ss = '59'] = br;
    return Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}-03:00`);
  }
  return Date.parse(s);
}

function formatExpiryBR(raw) {
  const ts = parseVoucherDateMs(raw);
  if (!Number.isFinite(ts)) return '';
  const dt = new Date(ts);
  if (dt.getUTCFullYear() >= 2090) return '';
  try {
    return dt.toLocaleDateString('pt-BR', {
      timeZone: process.env.TZ || 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '';
  }
}

export function cleanSafeImageUrl(url) {
  let s = String(url || '').trim();
  if (!s || !/^https?:\/\//i.test(s)) return null;
  if (/\/_next\/image\?/i.test(s)) {
    try {
      const parsed = new URL(s);
      const inner = parsed.searchParams.get('url');
      if (inner && /^https?:\/\//i.test(inner)) s = inner;
    } catch {
      // mantém URL original
    }
  }
  if (KABUM_SYNTHETIC_S3_RX.test(s)) return null;
  if (STANLEY_DEAD_FBITS_RX.test(s)) return null;
  const pumaMatch = s.match(/^https?:\/\/images\.puma\.net\/images\/(\d+)\//i);
  if (pumaMatch && PUMA_IMAGE_OVERRIDES[pumaMatch[1]]) {
    return PUMA_IMAGE_OVERRIDES[pumaMatch[1]];
  }
  let normalized = s
    .replace(/^http:\/\//i, 'https://')
    .replace(/\s+/g, '%20')
    .replace('img.terabyteshop.com.br/produto/m/', 'img.terabyteshop.com.br/produto/g/');
  if (/media-amazon\.com\/images\/I\//i.test(normalized)) {
    normalized = normalized.replace(
      /\._+[^/]*_(?:S[XYLR]|U[XYLS])(\d{2,3})[^/]*_\.(jpe?g|png|webp)$/i,
      (match, _n, ext) => {
        const dims = (match.match(/(?:S[XYLR]|U[XYLS])(\d{2,4})/gi) || [])
          .map((d) => Number(d.replace(/[^\d]/g, '')))
          .filter((n) => n > 0);
        const maxDim = dims.length ? Math.max(...dims) : 0;
        return maxDim > 0 && maxDim < 600 ? `._AC_SL1000_.${ext}` : match;
      }
    );
  }
  return normalized;
}

export function getCachedImageHealth(url, nowMs = Date.now()) {
  const entry = imageHealthCache.get(url);
  if (!entry) return null;
  const ttl = entry.ok ? IMAGE_OK_TTL_MS : IMAGE_BAD_TTL_MS;
  if (nowMs - entry.checkedAt >= ttl) {
    imageHealthCache.delete(url);
    return null;
  }
  return entry;
}

export function setImageHealthCacheEntries(entries, nowMs = Date.now()) {
  if (!entries) return;
  const pairs = entries instanceof Map ? entries.entries() : Object.entries(entries);
  for (const [url, ok] of pairs) {
    const clean = String(url || '').trim();
    if (!clean) continue;
    imageHealthCache.set(clean, { ok: Boolean(ok), checkedAt: nowMs });
  }
}

export function clearImageHealthCache() {
  imageHealthCache.clear();
  lastImageVerificationAt = null;
  lastImageVerificationMs = 0;
}

function normalizeMerchantCategory(rawCategory, title, storeName) {
  const first = String(rawCategory || 'Ofertas').split('>')[0].trim() || 'Ofertas';
  const lowFirst = first.toLowerCase();
  const lowTitle = String(title || '').toLowerCase();
  const lowStore = String(storeName || '').toLowerCase();

  // Traduz categorias em inglês comuns do feed AliExpress e evita exibir slug cru de loja como categoria
  const englishCategoryMap = {
    "women's clothing": 'Moda Feminina',
    "men's clothing": 'Moda Masculina',
    'sports & entertainment': 'Esporte & Lazer',
    'consumer electronics': 'Eletrônicos',
    'computer & office': 'Informática',
    'home & garden': 'Casa e Jardim',
    'beauty & health': 'Saúde & Beleza',
    'shoes': 'Calçados & Sneakers',
  };
  if (englishCategoryMap[lowFirst]) return englishCategoryMap[lowFirst];

  const isStoreSlug =
    lowFirst === lowStore ||
    (lowFirst === 'mizuno' && lowStore.includes('mizuno')) ||
    (lowFirst === 'lg' && lowStore.includes('lg')) ||
    (lowFirst === 'clovis' && lowStore.includes('clovis')) ||
    (lowFirst === 'lego' && lowStore.includes('lego')) ||
    (lowFirst === 'stanley' && lowStore.includes('stanley'));

  if (!isStoreSlug) return first;

  if (lowStore.includes('mizuno')) {
    if (/\b(t[eê]nis|chinelo|slide|chuteira|bota|cal[cç]ado|sand[aá]lia)\b/i.test(lowTitle)) {
      return 'Calçados & Sneakers';
    }
    return 'Esporte & Treino';
  }

  if (lowStore.includes('clovis')) {
    if (/\b(bolsa|mochila|carteira|cinto|meia)\b/i.test(lowTitle)) {
      return 'Acessórios & Bolsas';
    }
    return 'Calçados & Sneakers';
  }

  if (lowStore.includes('lego')) {
    return 'Brinquedos & Colecionáveis';
  }

  if (lowStore.includes('stanley')) {
    return 'Térmicos & Garrafas';
  }

  if (lowStore.includes('lg')) {
    if (/\b(ar[- ]?condicionado|split|inverter|cassete)\b/i.test(lowTitle)) {
      return 'Ar-Condicionado & Clima';
    }
    return 'Eletrônicos & Eletrodomésticos';
  }

  return 'Ofertas';
}

function buildDedupeKey(rawItem) {
  return String(rawItem?.title || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Remove variações avulsas de tamanho (vestuário/calçados) para não repetir o mesmo item em 4 tamanhos
    .replace(/\b(?:tam(?:anho)?\.?\s*)?(?:pp|p|m|g|gg|xg|xgg|eg|egg|xs|xl|xxl|unico)\b/g, ' ')
    .replace(/(?<=\s|^)(?:3[3-9]|4[0-8])(?=\s|$)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function collectApprovedAwinMerchants(env = process.env) {
  const storesCfg = readBotJsonSafe('config/stores.json', { awinMerchants: [] });
  return (Array.isArray(storesCfg.awinMerchants) ? storesCfg.awinMerchants : []).filter((m) => {
    if (!m || m.enabled === false) return false;
    return m.approvedEnvVar ? env[m.approvedEnvVar] === 'true' : m.approved !== false;
  });
}

function buildMerchantCandidates(m, rawList, cfg, env, { checkHealthCache = true, nowMs = Date.now(), imageAudit = null } = {}) {
  const candidates = [];
  const seenKey = new Set();
  const seenImage = new Set();

  for (const rawItem of rawList) {
    if (!rawItem || !rawItem.title) continue;
    const imageUrl = cleanSafeImageUrl(rawItem.imageUrl);
    if (!imageUrl) {
      if (imageAudit) imageAudit.missingImageFiltered += 1;
      continue;
    }

    if (checkHealthCache) {
      const health = getCachedImageHealth(imageUrl, nowMs);
      if (health && health.ok === false) {
        if (imageAudit) imageAudit.brokenImageFiltered += 1;
        continue;
      }
    }

    const priceNum = parseBRL(rawItem.priceCurrent || rawItem.price);
    if (!priceNum || priceNum <= 0) continue;

    const oldPriceNum = parseBRL(rawItem.priceOriginal || rawItem.oldPrice);
    const rawDiscount = parseInt(String(rawItem.discount || '').replace(/[^0-9]/g, ''), 10) || 0;
    const discountPercent =
      rawDiscount > 0 && rawDiscount <= 85
        ? rawDiscount
        : oldPriceNum > priceNum
          ? Math.round(((oldPriceNum - priceNum) / oldPriceNum) * 100)
          : 0;

    const dedupeKey = buildDedupeKey(rawItem) || String(rawItem.title).toLowerCase().slice(0, 48);
    if (seenKey.has(dedupeKey) || seenImage.has(imageUrl)) {
      if (imageAudit) imageAudit.duplicateFiltered += 1;
      continue;
    }

    const rawLink =
      rawItem.deeplinkTracking ||
      (rawItem.deeplink
        ? `https://www.awin1.com/cread.php?awinmid=${m.mid}&awinaffid=${cfg.awin}&clickref=precosmart_web&ued=${encodeURIComponent(rawItem.deeplink)}`
        : '');
    const affiliateUrl = decorateAffiliateUrl(rawLink, env);
    const check = validateAffiliateUrl(affiliateUrl, env);
    if (!check.ok) continue;

    seenKey.add(dedupeKey);
    seenImage.add(imageUrl);
    candidates.push({
      id: `awin_${m.brandKey}_${rawItem.id || candidates.length}`,
      productId: String(rawItem.id || ''),
      store: m.name,
      storeKey: m.brandKey,
      network: 'awin',
      category: normalizeMerchantCategory(rawItem.categories, rawItem.title, m.name),
      title: String(rawItem.title).trim(),
      price: formatBRL(priceNum),
      priceNum,
      oldPrice: oldPriceNum > priceNum ? formatBRL(oldPriceNum) : null,
      oldPriceNum: oldPriceNum > priceNum ? oldPriceNum : 0,
      discountPercent,
      isLowDesire: priceNum < 15 && discountPercent < 25,
      isAwinFeed: rawItem.source === 'awin_feed',
      imageUrl,
      affiliateUrl,
    });
  }

  candidates.sort((a, b) => {
    const okA = getCachedImageHealth(a.imageUrl, nowMs)?.ok === true ? 1 : 0;
    const okB = getCachedImageHealth(b.imageUrl, nowMs)?.ok === true ? 1 : 0;
    if (okA !== okB) return okB - okA;
    const feedDiff = (b.isAwinFeed ? 1 : 0) - (a.isAwinFeed ? 1 : 0);
    if (feedDiff !== 0) return feedDiff;
    return (b.discountPercent || 0) - (a.discountPercent || 0);
  });

  return candidates;
}

async function probeImageUrl(url, timeoutMs = 5000) {
  // Segurança contratual: nunca disparar probe automatizado contra domínios da TerabyteShop (Cláusula 8.7)
  if (!url || /terabyteshop\.com\.br/i.test(url)) return true;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, {
      method: 'HEAD',
      headers: PROBE_HEADERS,
      redirect: 'follow',
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const ct = res.headers.get('content-type') || '';
    const contentLen = parseInt(res.headers.get('content-length') || '0', 10);
    if (/images\.puma\.net/i.test(url) && contentLen === PUMA_PLACEHOLDER_BYTES) {
      return false;
    }
    if (res.ok && (!ct || ct.startsWith('image/'))) return true;
  } catch {
    // Tenta fallback GET com Range curto antes de marcar como quebrada
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, {
      method: 'GET',
      headers: { ...PROBE_HEADERS, Range: 'bytes=0-63' },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const ct = res.headers.get('content-type') || '';
    return res.ok && (!ct || ct.startsWith('image/'));
  } catch {
    return false;
  }
}

/**
 * Verifica ao vivo as URLs de imagem apenas das lojas AWIN aprovadas
 * (parando cedo por loja assim que `maxPerMerchant` imagens saudáveis forem confirmadas).
 */
export async function verifyAwinVitrineImages({
  env = process.env,
  now = new Date(),
  maxPerMerchant = VERIFY_PER_MERCHANT,
  concurrency = 12,
} = {}) {
  if (inFlightImageVerify) return inFlightImageVerify;

  inFlightImageVerify = (async () => {
    const nowMs = now.getTime();
    const cfg = getAffiliateConfig(env);
    const approvedMerchants = collectApprovedAwinMerchants(env);
    const awinRaw = readBotJsonSafe('awinDealsData.json', {});

    const buckets = [];
    for (const m of approvedMerchants) {
      const rawList = Array.isArray(awinRaw[m.dataKey]) ? awinRaw[m.dataKey] : [];
      if (rawList.length === 0) continue;
      const pool = buildMerchantCandidates(m, rawList, cfg, env, {
        checkHealthCache: false,
        nowMs,
      }).slice(0, CANDIDATE_POOL_PER_MERCHANT);

      if (pool.length === 0) continue;
      const confirmedOk = pool.filter((it) => getCachedImageHealth(it.imageUrl, nowMs)?.ok === true).length;
      if (confirmedOk >= maxPerMerchant) continue;

      const uncached = pool.filter((it) => !getCachedImageHealth(it.imageUrl, nowMs));
      if (uncached.length > 0) {
        buckets.push({
          store: m.name,
          okCount: confirmedOk,
          queue: uncached,
          cursor: 0,
        });
      }
    }

    let checked = 0;
    let ok = 0;
    let broken = 0;
    let nextBucketIdx = 0;

    function takeNextTask() {
      for (let attempts = 0; attempts < buckets.length; attempts += 1) {
        const b = buckets[nextBucketIdx % buckets.length];
        nextBucketIdx += 1;
        if (b.okCount >= maxPerMerchant) continue;
        if (b.cursor >= b.queue.length) continue;
        const item = b.queue[b.cursor];
        b.cursor += 1;
        return { bucket: b, item };
      }
      return null;
    }

    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, buckets.length * 2)) }, async () => {
      while (true) {
        const task = takeNextTask();
        if (!task) break;
        const { bucket, item } = task;
        if (bucket.okCount >= maxPerMerchant) continue;
        const isOk = await probeImageUrl(item.imageUrl);
        imageHealthCache.set(item.imageUrl, { ok: isOk, checkedAt: Date.now() });
        checked += 1;
        if (isOk) {
          ok += 1;
          bucket.okCount += 1;
        } else {
          broken += 1;
        }
      }
    });

    await Promise.all(workers);

    lastImageVerificationAt = new Date().toISOString();
    lastImageVerificationMs = Date.now();
    clearVitrineCache();
    return { checked, ok, broken, checkedAt: lastImageVerificationAt };
  })().finally(() => {
    inFlightImageVerify = null;
  });

  return inFlightImageVerify;
}

export async function getVerifiedVitrinePayload({
  forceReload = false,
  env = process.env,
  now = new Date(),
  waitTimeoutMs = 12000,
} = {}) {
  const nowMs = now.getTime();
  const stale = !lastImageVerificationMs || nowMs - lastImageVerificationMs >= VERIFY_INTERVAL_MS;

  if (forceReload || stale) {
    const verifyPromise = verifyAwinVitrineImages({ env, now }).catch(() => null);
    let timer;
    await Promise.race([
      verifyPromise,
      new Promise((resolve) => {
        timer = setTimeout(resolve, waitTimeoutMs);
      }),
    ]);
    clearTimeout(timer);
  }

  return buildVitrinePayload({ forceReload, env, now });
}

function registerAudit(audit, network, ok) {
  audit.totalLinks += 1;
  if (!audit.byNetwork[network]) {
    audit.byNetwork[network] = { total: 0, valid: 0, invalid: 0 };
  }
  audit.byNetwork[network].total += 1;
  if (ok) {
    audit.validLinks += 1;
    audit.byNetwork[network].valid += 1;
  } else {
    audit.invalidDropped += 1;
    audit.byNetwork[network].invalid += 1;
  }
}

/**
 * Monta o payload completo da Vitrine Web com cache de 5 minutos e auditoria integral dos links.
 * @param {object} [options]
 * @param {boolean} [options.forceReload=false]
 * @param {NodeJS.ProcessEnv} [options.env=process.env]
 * @param {Date} [options.now=new Date()]
 */
export function buildVitrinePayload({ forceReload = false, env = process.env, now = new Date() } = {}) {
  const nowMs = now.getTime();
  const { fingerprint: botFp, latestBotUpdateIso } = getBotFilesFingerprint();
  const liveSnap = getAllBrandAgentLiveDeals(env);
  const currentFingerprint = `${botFp}|live:${liveSnap.lastSweepMs}:${liveSnap.items.length}`;

  if (
    !forceReload &&
    cachedPayload &&
    cachedFingerprint === currentFingerprint &&
    nowMs - cachedAt < CACHE_TTL_MS
  ) {
    return cachedPayload;
  }

  const cfg = getAffiliateConfig(env);
  const inviteCode = String(env.WA_GROUP_INVITE_CODE || 'Lo3ONNfAXVh5cEe2Pg6gM7').trim();

  const audit = {
    totalLinks: 0,
    validLinks: 0,
    invalidDropped: 0,
    byNetwork: {},
    auditedAt: now.toISOString(),
  };

  const imageAudit = {
    missingImageFiltered: 0,
    brokenImageFiltered: 0,
    duplicateFiltered: 0,
    verifiedImagesCount: 0,
    checkedAt: lastImageVerificationAt,
  };

  // 1. Diretório de lojas parceiras aprovadas + Comunidade por categoria
  const communityGroups = loadCommunityGroupsDirectory();
  const communityGroupById = new Map(communityGroups.map((g) => [g.id, g]));

  const enrichWithCommunity = (it) => {
    const canonicalStore = normalizeStoreName(it.store);
    const communityCategoryId = resolveCommunityCategoryId({
      store: canonicalStore,
      title: it.title,
      rawCategory: it.category,
      network: it.network,
      couponCode: it.couponCode,
    });
    const grp = communityGroupById.get(communityCategoryId) || communityGroups[0];
    return {
      ...it,
      store: canonicalStore,
      subCategory: it.category || null,
      category: grp.name,
      communityCategoryId: grp.id,
      communityGroupName: grp.name,
      communityShortName: grp.shortName,
      communityInviteUrl: grp.inviteUrl,
    };
  };

  const partnerStores = buildPartnerStoreDirectory(env)
    .map((store) => ({
      ...store,
      catalogStoreName: normalizeStoreName(store.name),
    }))
    .filter((store) => {
      const check = validateAffiliateUrl(store.url, env);
      registerAudit(audit, check.network, check.ok);
      return check.ok;
    });

  // 2. Catálogo TerabyteShop (somente produtos com foto oficial; JSON do bot permanece intacto)
  const teraRaw = readBotJsonSafe('terabyteCatalog.json', { items: [], categoryCounts: {} });
  const terabyteItems = [];
  const terabyteCategoryCounts = {};

  for (const it of Array.isArray(teraRaw.items) ? teraRaw.items : []) {
    if (!it || !it.title) continue;
    const imageUrl = cleanSafeImageUrl(it.imageUrl);
    if (!imageUrl) {
      imageAudit.missingImageFiltered += 1;
      continue;
    }

    const affiliateUrl = decorateAffiliateUrl(it.affiliateUrl || it.cleanUrl, env);
    const check = validateAffiliateUrl(affiliateUrl, env);
    registerAudit(audit, check.network, check.ok);
    if (!check.ok) continue;

    const priceNum = parseBRL(it.price);
    const oldPriceNum = parseBRL(it.oldPrice);
    const discountPercent =
      Number(it.discountPercent) ||
      (oldPriceNum > priceNum && priceNum > 0
        ? Math.round(((oldPriceNum - priceNum) / oldPriceNum) * 100)
        : 0);
    const isLowDesire =
      LOW_DESIRE_HARDWARE_RX.test(String(it.title)) || (priceNum > 0 && priceNum < 35);
    const cat = String(it.category || 'Hardware').trim();
    terabyteCategoryCounts[cat] = (terabyteCategoryCounts[cat] || 0) + 1;

    terabyteItems.push({
      id: `tera_${it.productId || terabyteItems.length}`,
      productId: it.productId || null,
      store: 'TerabyteShop',
      storeKey: 'terabyte',
      network: 'terabyte',
      category: cat,
      title: String(it.title).trim(),
      price: it.price || formatBRL(priceNum),
      priceNum,
      oldPrice: oldPriceNum > priceNum ? it.oldPrice || formatBRL(oldPriceNum) : null,
      oldPriceNum: oldPriceNum > priceNum ? oldPriceNum : 0,
      discountPercent,
      isLowDesire,
      imageUrl,
      affiliateUrl,
    });
  }

  // 3. Lojas aprovadas AWIN (para produtos e cupons)
  const approvedMerchants = collectApprovedAwinMerchants(env);
  const approvedByMid = new Map(approvedMerchants.map((m) => [String(m.mid), m]));

  // 4. Todos os produtos válidos AWIN (sem teto artificial) + amostra curada de até 120 itens
  const awinRaw = readBotJsonSafe('awinDealsData.json', {});
  const awinCandidatesByMerchant = [];
  const allAwinBuckets = [];
  let maxBucketLen = 0;

  for (const m of approvedMerchants) {
    const arr = Array.isArray(awinRaw[m.dataKey]) ? awinRaw[m.dataKey] : [];
    if (arr.length === 0) continue;

    const validForMerchant = buildMerchantCandidates(m, arr, cfg, env, {
      checkHealthCache: true,
      nowMs,
      imageAudit,
    });
    if (validForMerchant.length > 0) {
      allAwinBuckets.push(validForMerchant);
      if (validForMerchant.length > maxBucketLen) maxBucketLen = validForMerchant.length;
      awinCandidatesByMerchant.push(validForMerchant.slice(0, MAX_AWIN_PER_MERCHANT));
    }
  }

  // Intercala todos os itens únicos AWIN por loja para variedade real na paginação do catálogo completo
  const allAwinItems = [];
  for (let round = 0; round < maxBucketLen; round++) {
    for (const bucket of allAwinBuckets) {
      const item = bucket[round];
      if (!item) continue;
      const { isAwinFeed: _isAwinFeed, ...publicItem } = item;
      allAwinItems.push(publicItem);
    }
  }

  // Amostra curada (120 itens) para manter /api/vitrine rápido e leve no carregamento inicial
  const awinItems = [];
  for (let round = 0; round < MAX_AWIN_PER_MERCHANT && awinItems.length < MAX_AWIN_CURATED; round++) {
    for (const bucket of awinCandidatesByMerchant) {
      if (awinItems.length >= MAX_AWIN_CURATED) break;
      const item = bucket[round];
      if (!item) continue;
      const check = validateAffiliateUrl(item.affiliateUrl, env);
      registerAudit(audit, check.network, check.ok);
      if (check.ok) {
        if (getCachedImageHealth(item.imageUrl, nowMs)?.ok === true) {
          imageAudit.verifiedImagesCount += 1;
        }
        const { isAwinFeed: _isAwinFeed, ...publicItem } = item;
        awinItems.push(publicItem);
      }
    }
  }

  // 4B. Ofertas extras curadas de Amazon Brasil e Mercado Livre presentes em awinDealsData.json
  const extraCuratedSources = [
    { key: 'amazonDeals', store: 'Amazon Brasil', storeKey: 'amazon', network: 'amazon' },
    { key: 'mlDeals', store: 'Mercado Livre', storeKey: 'mercadolivre', network: 'mercadolivre' },
  ];
  const extraMarketplaceItems = [];
  for (const src of extraCuratedSources) {
    const arr = Array.isArray(awinRaw[src.key]) ? awinRaw[src.key] : [];
    const seenTitle = new Set();
    for (const rawItem of arr) {
      if (!rawItem || !rawItem.title) continue;
      const imageUrl = cleanSafeImageUrl(rawItem.imageUrl);
      if (!imageUrl) continue;
      const health = getCachedImageHealth(imageUrl, nowMs);
      if (health && health.ok === false) continue;

      const priceNum = parseBRL(rawItem.priceCurrent || rawItem.price);
      if (!priceNum || priceNum <= 0) continue;
      const oldPriceNum = parseBRL(rawItem.priceOriginal || rawItem.oldPrice);
      const rawDiscount = parseInt(String(rawItem.discount || '').replace(/[^0-9]/g, ''), 10) || 0;
      const discountPercent =
        rawDiscount > 0 && rawDiscount <= 85
          ? rawDiscount
          : oldPriceNum > priceNum
            ? Math.round(((oldPriceNum - priceNum) / oldPriceNum) * 100)
            : 0;

      const affiliateUrl = decorateAffiliateUrl(rawItem.deeplinkTracking || rawItem.deeplink, env);
      const check = validateAffiliateUrl(affiliateUrl, env);
      if (!check.ok) continue;

      const tk = String(rawItem.title).toLowerCase().slice(0, 48);
      if (seenTitle.has(tk)) continue;
      seenTitle.add(tk);

      extraMarketplaceItems.push({
        id: `mkt_${src.storeKey}_${rawItem.id || extraMarketplaceItems.length}`,
        productId: String(rawItem.id || ''),
        store: src.store,
        storeKey: src.storeKey,
        network: check.network,
        category: String(rawItem.categories || rawItem.category || 'Eletrônicos').split(',')[0].trim() || 'Eletrônicos',
        title: String(rawItem.title).trim(),
        price: formatBRL(priceNum),
        priceNum,
        oldPrice: oldPriceNum > priceNum ? formatBRL(oldPriceNum) : null,
        oldPriceNum: oldPriceNum > priceNum ? oldPriceNum : 0,
        discountPercent,
        isLowDesire: false,
        imageUrl,
        affiliateUrl,
      });
    }
  }

  // 4C. Ofertas ao vivo coletadas pelos 30 Agentes Dedicados de Marca (validadas 100%)
  const liveValidItems = [];
  for (const li of liveSnap.items) {
    if (!li || !li.title || !li.imageUrl || !li.affiliateUrl) continue;
    const affiliateUrl = decorateAffiliateUrl(li.affiliateUrl, env);
    const check = validateAffiliateUrl(affiliateUrl, env);
    registerAudit(audit, check.network, check.ok);
    if (!check.ok) continue;
    const imageUrl = cleanSafeImageUrl(li.imageUrl);
    if (!imageUrl) continue;
    liveValidItems.push({
      ...li,
      imageUrl,
      affiliateUrl,
      isLive: true,
    });
  }

  // Catálogo completo em RAM (Ofertas ao vivo primeiro + Amazon/ML + Terabyte com foto + todos os produtos únicos válidos AWIN)
  const fullCatalog = [];
  const seenCatalogUrl = new Set();
  for (const rawIt of [...liveValidItems, ...extraMarketplaceItems, ...terabyteItems, ...allAwinItems]) {
    if (seenCatalogUrl.has(rawIt.affiliateUrl)) continue;
    seenCatalogUrl.add(rawIt.affiliateUrl);
    fullCatalog.push(enrichWithCommunity(rawIt));
  }
  const fullStoreMap = new Map();
  const fullCatMap = new Map();
  const communityCountMap = new Map();
  for (const it of fullCatalog) {
    fullStoreMap.set(it.store, (fullStoreMap.get(it.store) || 0) + 1);
    fullCatMap.set(it.category, (fullCatMap.get(it.category) || 0) + 1);
    communityCountMap.set(it.communityCategoryId, (communityCountMap.get(it.communityCategoryId) || 0) + 1);
  }
  const fullStoreCounts = Array.from(fullStoreMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));
  const fullCategoryCounts = communityGroups
    .map((g) => ({ id: g.id, name: g.name, shortName: g.shortName, inviteUrl: g.inviteUrl, count: communityCountMap.get(g.id) || 0 }))
    .filter((c) => c.count > 0);
  const communityGroupsWithCounts = communityGroups.map((g) => ({
    ...g,
    count: communityCountMap.get(g.id) || 0,
  }));

  // Marca quais lojas parceiras têm produtos no catálogo (para clique filtrar direto na vitrine)
  const partnerStoresEnriched = partnerStores.map((st) => ({
    ...st,
    catalogCount: fullStoreMap.get(st.catalogStoreName) || 0,
  }));

  // Seleção curada de Ofertas Quentes (Ao vivo + maiores descontos variados por categoria)
  const hotDealsPool = fullCatalog
    .filter((it) => !it.isLowDesire && (it.isLive || (it.discountPercent || 0) >= 20 || it.couponCode))
    .sort((a, b) => {
      if (Boolean(b.isLive) !== Boolean(a.isLive)) return b.isLive ? 1 : -1;
      return (b.discountPercent || 0) - (a.discountPercent || 0);
    });
  const hotDeals = [];
  const hotPerStore = new Map();
  for (const it of hotDealsPool) {
    if (hotDeals.length >= 12) break;
    const sc = hotPerStore.get(it.store) || 0;
    if (sc >= 2) continue;
    hotPerStore.set(it.store, sc + 1);
    hotDeals.push(it);
  }

  const brandAgentsSummary = getBrandAgentsStatus({ storeCountsMap: fullStoreMap, env });

  // 5. Cupons ativos com código real (AWIN — ISO 8601 e DD/MM/YYYY)
  const voucherItems = [];
  const seenVoucher = new Set();

  for (const v of Array.isArray(awinRaw.vouchers) ? awinRaw.vouchers : []) {
    if (!v || !v.code) continue;
    const code = String(v.code).trim();
    if (code.length < 2 || code.length > 40) continue;

    const mid = String(v.advertiserId || '').trim();
    const merchant = approvedByMid.get(mid);
    if (!merchant) continue;

    if (v.starts) {
      const startMs = parseVoucherDateMs(v.starts);
      if (Number.isFinite(startMs) && startMs > nowMs + 6 * 3600 * 1000) continue;
    }

    let endsIso = null;
    if (v.ends) {
      const endMs = parseVoucherDateMs(v.ends);
      if (Number.isFinite(endMs)) {
        if (endMs <= nowMs) continue;
        endsIso = new Date(endMs).toISOString();
      }
    }

    const dedupKey = `${mid}:${code.toUpperCase()}`;
    if (seenVoucher.has(dedupKey)) continue;

    const rawUrl =
      v.deeplinkTracking ||
      (v.deeplink
        ? `https://www.awin1.com/cread.php?awinmid=${mid}&awinaffid=${cfg.awin}&clickref=precosmart_web&ued=${encodeURIComponent(v.deeplink)}`
        : '');
    const affiliateUrl = decorateAffiliateUrl(rawUrl, env);
    const check = validateAffiliateUrl(affiliateUrl, env);
    registerAudit(audit, check.network, check.ok);
    if (!check.ok) continue;

    seenVoucher.add(dedupKey);
    const desc = String(v.description || v.title || `Cupom ${code} ativo na ${merchant.name}`)
      .replace(/\s+/g, ' ')
      .trim();

    voucherItems.push({
      id: `cup_${v.id || dedupKey}`,
      store: merchant.name,
      storeKey: merchant.brandKey,
      code,
      description: desc.length > 130 ? `${desc.slice(0, 127).trim()}...` : desc,
      endsAt: endsIso,
      expiryLabel: formatExpiryBR(v.ends),
      affiliateUrl,
    });
  }

  // Ordena priorizando cupons que expiram mais cedo (urgência real)
  voucherItems.sort((a, b) => {
    const ta = a.endsAt ? Date.parse(a.endsAt) : Number.MAX_SAFE_INTEGER;
    const tb = b.endsAt ? Date.parse(b.endsAt) : Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });

  // 6. 30 Categorias Oficiais da Shopee (s.shopee.com.br)
  const shpRaw = readBotJsonSafe('shopeeCategories.json', { categories: [] });
  const shopeeCategories = [];
  for (const cat of Array.isArray(shpRaw.categories) ? shpRaw.categories : []) {
    if (!cat || !cat.url) continue;
    const cleanUrl = decorateAffiliateUrl(cat.url, env);
    const check = validateAffiliateUrl(cleanUrl, env);
    registerAudit(audit, check.network, check.ok);
    if (!check.ok) continue;
    shopeeCategories.push({
      key: cat.key,
      label: cat.label,
      emoji: cat.emoji || '🛍️',
      featured: Boolean(cat.featured),
      keywords: Array.isArray(cat.keywords) ? cat.keywords : [],
      url: cleanUrl,
    });
  }

  const payload = {
    vipInviteUrl: `https://chat.whatsapp.com/${inviteCode}`,
    communityGroups: communityGroupsWithCounts,
    updatedAt: now.toISOString(),
    partnerStores: partnerStoresEnriched,
    terabyte: {
      partnerId: cfg.terabyte,
      tag: cfg.terabyteTag,
      generatedAt: teraRaw.generatedAt || null,
      totalProducts: terabyteItems.length,
      categoryCounts: terabyteCategoryCounts,
      items: terabyteItems.map(enrichWithCommunity),
    },
    awinDeals: {
      totalProducts: awinItems.length,
      stores: [...new Set(awinItems.map((i) => normalizeStoreName(i.store)))],
      items: awinItems.map(enrichWithCommunity),
    },
    coupons: {
      totalCoupons: voucherItems.length,
      items: voucherItems,
    },
    shopeeCategories: {
      commissionRate: shpRaw.commissionRate || '3%',
      totalCategories: shopeeCategories.length,
      categories: shopeeCategories,
    },
    linkAudit: audit,
    imageAudit,
    liveDeals: {
      totalProducts: hotDeals.length,
      lastSweepAt: liveSnap.lastSweepAt,
      items: hotDeals,
    },
    freshness: {
      liveSyncedAt: liveSnap.lastSweepAt,
      botDataUpdatedAt: latestBotUpdateIso,
      autoRefreshIntervalSec: brandAgentsSummary.intervalSec,
      liveDealsCount: liveValidItems.length,
    },
    catalogMeta: {
      totalProducts: fullCatalog.length,
      totalTerabyte: terabyteItems.length,
      totalAwin: allAwinItems.length,
      totalLive: liveValidItems.length,
      stores: fullStoreCounts,
      categories: fullCategoryCounts,
    },
  };

  if (
    forceReload ||
    !cachedPayload ||
    cachedFingerprint !== currentFingerprint ||
    nowMs - cachedAt >= CACHE_TTL_MS
  ) {
    cachedPayload = payload;
    cachedAt = nowMs;
    cachedFingerprint = currentFingerprint;
    cachedFullCatalog = fullCatalog;
    cachedStoreCounts = fullStoreCounts;
    cachedCategoryCounts = fullCategoryCounts;
  }

  return payload;
}

/**
 * Consulta paginada ultra-rápida sobre TODOS os produtos válidos do catálogo
 * (Terabyte com foto + todos os produtos únicos de todas as lojas AWIN aprovadas).
 */
export function queryVitrineProducts({
  store = 'Todas',
  category = 'Todas',
  q = '',
  sort = 'featured',
  offset = 0,
  limit = 24,
  env = process.env,
  now = new Date(),
} = {}) {
  const nowMs = now.getTime();
  const { fingerprint: botFp } = getBotFilesFingerprint();
  const liveSnap = getAllBrandAgentLiveDeals(env);
  const currentFingerprint = `${botFp}|live:${liveSnap.lastSweepMs}:${liveSnap.items.length}`;

  if (!cachedFullCatalog || cachedFingerprint !== currentFingerprint || nowMs - cachedAt >= CACHE_TTL_MS) {
    buildVitrinePayload({ env, now });
  }

  const all = cachedFullCatalog || [];
  const storeNorm = String(store || 'Todas').trim();
  const catNorm = String(category || 'Todas').trim();
  const queryNorm = String(q || '').trim().toLowerCase();

  const qFiltered = queryNorm
    ? all.filter((it) => `${it.title} ${it.category} ${it.store}`.toLowerCase().includes(queryNorm))
    : all;

  const storeMap = new Map();
  for (const it of qFiltered) {
    storeMap.set(it.store, (storeMap.get(it.store) || 0) + 1);
  }
  const storeCounts = queryNorm
    ? Array.from(storeMap.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => ({ name, count }))
    : cachedStoreCounts;

  const storeFiltered =
    storeNorm && storeNorm !== 'Todas'
      ? qFiltered.filter((it) => it.store === storeNorm)
      : qFiltered;

  const catMap = new Map();
  for (const it of storeFiltered) {
    catMap.set(it.category, (catMap.get(it.category) || 0) + 1);
  }
  const sortedCats = Array.from(catMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));
  const categoryCounts = sortedCats.slice(0, 18);
  if (catNorm !== 'Todas' && !categoryCounts.some((c) => c.name === catNorm)) {
    const found = sortedCats.find((c) => c.name === catNorm);
    if (found) categoryCounts.push(found);
  }

  const finalList =
    catNorm && catNorm !== 'Todas'
      ? storeFiltered.filter((it) => it.category === catNorm)
      : storeFiltered;

  const sorted = [...finalList];
  if (sort === 'recent') {
    sorted.sort((a, b) => {
      const liveDiff = (b.isLive ? 1 : 0) - (a.isLive ? 1 : 0);
      if (liveDiff !== 0) return liveDiff;
      const ta = a.publishedAt ? Date.parse(a.publishedAt) || 0 : 0;
      const tb = b.publishedAt ? Date.parse(b.publishedAt) || 0 : 0;
      if (ta !== tb) return tb - ta;
      return (b.discountPercent || 0) - (a.discountPercent || 0);
    });
  } else if (sort === 'discount') {
    sorted.sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));
  } else if (sort === 'price_asc') {
    sorted.sort((a, b) => (a.priceNum || 999999) - (b.priceNum || 999999));
  } else if (sort === 'price_desc') {
    sorted.sort((a, b) => (b.priceNum || 0) - (a.priceNum || 0));
  } else {
    sorted.sort((a, b) => {
      if (Boolean(a.isLowDesire) !== Boolean(b.isLowDesire)) {
        return a.isLowDesire ? 1 : -1;
      }
      const liveDiff = (b.isLive ? 1 : 0) - (a.isLive ? 1 : 0);
      if (liveDiff !== 0) return liveDiff;
      const okA = getCachedImageHealth(a.imageUrl, nowMs)?.ok === true ? 1 : 0;
      const okB = getCachedImageHealth(b.imageUrl, nowMs)?.ok === true ? 1 : 0;
      if (okA !== okB) return okB - okA;
      return 0;
    });
  }

  const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
  const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 24));
  const items = sorted.slice(safeOffset, safeOffset + safeLimit);

  return {
    total: sorted.length,
    catalogTotal: all.length,
    offset: safeOffset,
    limit: safeLimit,
    hasMore: safeOffset + items.length < sorted.length,
    items,
    storeCounts,
    categoryCounts,
  };
}

export function clearVitrineCache() {
  cachedPayload = null;
  cachedAt = 0;
  cachedFingerprint = '';
  cachedFullCatalog = null;
  cachedStoreCounts = [];
  cachedCategoryCounts = [];
}
