/**
 * @file awinCatalog.js — Catálogo & Rotação Inteligente de Afiliados AWIN
 * @description Gerencia produtos e cupons oficiais das marcas parceiras AWIN,
 * com rotação justa sem repetição, recarga em memória (hot-reload),
 * configuração centralizada (config/stores.json e config/schedules.json) e links 100% afiliados.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { shortenUrl } = require('./linkShortener');
const { cleanText, cleanPrice, cleanProductTitle, isForeignOrIncompatibleProduct } = require('./textSanitizer');
const { fetchOgImage, upgradeToHdImage } = require('./mirror');
const { getNextLiveStoreDeal } = require('./pechinchouCrawler');
const rotationState = require('./rotationState');
const { loadSchedulesConfig, getAwinMerchants } = require('./configLoader');
const { LRUCache } = require('./lruCache');

const AWIN_PUBLISHER_ID = process.env.AFFILIATE_AWIN || process.env.AWIN_PUBLISHER_ID || '3077915';
const CLICKREF = 'PILOTO_AUTO';
const DATA_PATH = path.join(__dirname, 'awinDealsData.json');
const BROKEN_IMAGES_PATH = path.join(__dirname, 'broken_images.json');

/**
 * Função segura para recuperar item de uma lista com sanitização estrita de índice e guarda contra listas vazias.
 */
function getSafeItem(list, index) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const safeIdx = Math.abs(parseInt(index, 10) || 0) % list.length;
  return list[safeIdx] || null;
}

/**
 * Monta o link oficial de afiliado AWIN com rastreamento.
 */
function buildAwinUrl(mid, targetUrl) {
  if (!mid || !targetUrl) return '';
  return `https://www.awin1.com/cread.php?awinmid=${mid}&awinaffid=${AWIN_PUBLISHER_ID}&clickref=${CLICKREF}&ued=${encodeURIComponent(targetUrl)}`;
}

/**
 * Garante que um item AWIN sempre retorne link monetizado com rastreamento.
 */
function ensureAffiliatedUrl(item, fallbackMid, fallbackUrl) {
  if (item && item.deeplinkTracking && /^https?:\/\//i.test(item.deeplinkTracking)) {
    return item.deeplinkTracking;
  }
  const targetUrl = (item && item.deeplink && /^https?:\/\//i.test(item.deeplink))
    ? item.deeplink
    : (fallbackUrl || 'https://www.kabum.com.br');
  const mid = (item && item.advertiserId && /^\d+$/.test(String(item.advertiserId)))
    ? String(item.advertiserId)
    : (fallbackMid ? String(fallbackMid) : '');
  if (mid && !/awin1\.com\/cread\.php/i.test(targetUrl)) {
    return buildAwinUrl(mid, targetUrl);
  }
  return targetUrl;
}

/**
 * Sanitiza e valida URLs curtas de ofertas, descartando encurtadores gratuitos
 * de terceiros (como TinyURL ou VigLink) que interceptam tráfego e quebram cookies.
 */
function resolveSafeDealUrl(deal) {
  if (deal && deal.shortUrl && typeof deal.shortUrl === 'string') {
    const s = deal.shortUrl.toLowerCase();
    if (s.includes('tinyurl.com') || s.includes('viglink') || s.includes('redirect.viglink')) {
      return null;
    }
    return deal.shortUrl;
  }
  return null;
}

function normalizeMlAffiliateUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.toLowerCase().includes('mercadolivre.')) {
    return rawUrl;
  }
  try {
    const u = new URL(rawUrl);
    const mlWord = process.env.AFFILIATE_ML || 'azs5603820';
    const mlTool = process.env.AFFILIATE_ML_TOOL || '12773754';
    u.searchParams.set('matt_word', mlWord);
    u.searchParams.set('matt_tool', mlTool);
    return u.toString();
  } catch (_) {
    return rawUrl;
  }
}

function sanitizeDealsData(data) {
  if (!data || typeof data !== 'object') return { vouchers: [], products: [] };
  for (const key of Object.keys(data)) {
    if (Array.isArray(data[key])) {
      data[key].forEach(item => {
        if (!item || typeof item !== 'object') return;
        if (item.shortUrl && (item.shortUrl.includes('tinyurl.com') || item.shortUrl.includes('viglink'))) {
          delete item.shortUrl;
        }
        if (item.deeplink) item.deeplink = normalizeMlAffiliateUrl(item.deeplink);
        if (item.deeplinkTracking) item.deeplinkTracking = normalizeMlAffiliateUrl(item.deeplinkTracking);
        if (item.title) item.title = cleanProductTitle(item.title);
        if (item.description) item.description = cleanText(item.description);
        if (item.advertiser) item.advertiser = cleanText(item.advertiser);
        if (item.priceCurrent) item.priceCurrent = cleanPrice(item.priceCurrent);
        if (item.priceOriginal) item.priceOriginal = cleanPrice(item.priceOriginal);
        if (item.priceOriginal && item.priceCurrent && item.priceOriginal === item.priceCurrent) {
          item.priceOriginal = null;
        }
      });
    }
  }
  return data;
}

function getMerchantConfig(brandKey) {
  return getAwinMerchants().find(m => m.brandKey === brandKey) || null;
}

function getConfiguredBrandKeys() {
  const fromConfig = getAwinMerchants()
    .filter(m => m.enabled !== false && (m.approved !== false || (m.approvedEnvVar && process.env[m.approvedEnvVar] === 'true')))
    .map(m => m.brandKey);
  const extras = ['ml', 'amazon'];
  const merged = [...fromConfig];
  for (const e of extras) {
    if (!merged.includes(e)) merged.push(e);
  }
  return merged.length > 0 ? merged : [
    'nike', 'puma', 'mizuno', 'havaianas', 'stanley', 'kabum', 'decathlon',
    'lacoste', 'venancio', 'lego', 'ninja', 'underArmour', 'hope', 'olympikus',
    'lg', 'aliexpress', 'cea', 'clovis', 'ml', 'amazon', 'giuliana'
  ];
}

// ── Estado em Memória (mutado in-place por reloadCatalog para manter referências) ──
const awinMasterData = { vouchers: [], products: [] };
const brokenImageUrls = new Set();
const uniquePoolCache = {};
const failedImageCache = new LRUCache({ maxSize: 1500, ttlMs: 12 * 60 * 60 * 1000 });

const FALLBACK_PRODUCTS = [
  {
    advertiser: 'KaBuM! Brasil Oficial',
    advertiserId: '17729',
    deeplink: 'https://www.kabum.com.br/hardware',
    title: 'Hardware, SSDs NVMe & Peças para PC de Alta Performance',
    categories: 'Hardware'
  },
  {
    advertiser: 'KaBuM! Brasil Oficial',
    advertiserId: '17729',
    deeplink: 'https://www.kabum.com.br/perifericos',
    title: 'Mouses, Teclados Mecânicos & Headsets Gamers',
    categories: 'Periféricos'
  },
  {
    advertiser: 'Clovis Calçados',
    advertiserId: '107702',
    deeplink: 'https://www.clovis.com.br/outlet',
    title: 'Queima de Estoque Outlet Clovis - Calçados com até 75% OFF',
    categories: 'Calçados'
  }
];

function loadBrokenImages() {
  brokenImageUrls.clear();
  try {
    if (fs.existsSync(BROKEN_IMAGES_PATH)) {
      const brokenData = JSON.parse(fs.readFileSync(BROKEN_IMAGES_PATH, 'utf8'));
      if (Array.isArray(brokenData)) {
        brokenData.forEach(b => {
          if (b && b.imageUrl) brokenImageUrls.add(b.imageUrl);
          if (b && b.id) brokenImageUrls.add(String(b.id));
        });
      }
    }
  } catch (e) {
    console.warn('[AWIN] Aviso ao carregar broken_images.json:', e.message);
  }
}

function detectLowRamContainerLimitMb() {
  if (process.env.LOW_RAM_CATALOG_CAP) return 308;
  if (process.platform !== 'linux') return Infinity;
  try {
    for (const p of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
      if (!fs.existsSync(p)) continue;
      const raw = fs.readFileSync(p, 'utf8').trim();
      if (raw && raw !== 'max') {
        const bytes = Number(raw);
        if (Number.isFinite(bytes) && bytes > 0 && bytes < 1e14) {
          return Math.round(bytes / (1024 * 1024));
        }
      }
    }
  } catch (_) {}
  return Infinity;
}

/**
 * Em containers gratuitos de baixa RAM (ex.: KataBump 308 MiB), compacta o catálogo em memória
 * mantendo até `capPerBrand` melhores ofertas (priorizando descontos reais + foto válida) por marca
 * e eliminando a duplicação de 12.500+ itens em `products` — economiza ~120 MiB de RAM V8!
 */
function compactCatalogForLowRam(data, capPerBrand = 120) {
  if (!data || typeof data !== 'object') return data;
  const parsePct = (p) => {
    const d = parseInt(String(p?.discount || p?.discountPercent || '0').replace(/[^\d]/g, ''), 10) || 0;
    if (d > 0) return d;
    const parseBrl = (v) => {
      if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
      const s = String(v || '').replace(/[^\d.,]/g, '').trim();
      if (!s) return 0;
      return s.includes(',') ? (parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0) : (parseFloat(s) || 0);
    };
    const c = parseBrl(p?.priceCurrent || p?.price);
    const o = parseBrl(p?.priceOriginal || p?.oldPrice);
    return o > c && c > 0 ? Math.round(((o - c) / o) * 100) : 0;
  };
  const trimItem = (p) => {
    if (!p || typeof p !== 'object') return p;
    const copy = { ...p };
    if (typeof copy.description === 'string' && copy.description.length > 140) {
      copy.description = copy.description.slice(0, 140);
    }
    return copy;
  };
  const pickTop = (arr, cap) => {
    if (!Array.isArray(arr) || arr.length <= cap) return Array.isArray(arr) ? arr.map(trimItem) : arr;
    const scored = arr.map((item, idx) => {
      const hasImg = item && /^https?:\/\//i.test(String(item.imageUrl || item.image || ''));
      const pct = parsePct(item);
      return { item, score: (hasImg ? 100 : 0) + pct, idx };
    });
    scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
    return scored.slice(0, cap).map((x) => trimItem(x.item));
  };

  const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === 'products' && Array.isArray(v)) {
      out[k] = pickTop(v, Math.min(200, capPerBrand * 2));
    } else if (k === 'vouchers' && Array.isArray(v)) {
      out[k] = v.slice(0, 300);
    } else if (/Deals$/i.test(k) && Array.isArray(v)) {
      out[k] = pickTop(v, capPerBrand);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Recarrega awinDealsData.json em memória (hot-reload) limpando caches de pool.
 */
function reloadCatalog() {
  loadBrokenImages();
  let fresh = { vouchers: [], products: [] };
  try {
    if (fs.existsSync(DATA_PATH)) {
      fresh = sanitizeDealsData(JSON.parse(fs.readFileSync(DATA_PATH, 'utf8')));
      const limitMb = detectLowRamContainerLimitMb();
      if (limitMb <= 512) {
        const cap = Number(process.env.LOW_RAM_CATALOG_CAP || 120);
        fresh = compactCatalogForLowRam(fresh, cap);
      }
    }
  } catch (e) {
    console.error('[AWIN] Falha ao carregar awinDealsData.json (mantendo estado anterior se existir):', e.message);
    if (awinMasterData.products && awinMasterData.products.length > 0) {
      return false;
    }
  }

  if (!Array.isArray(fresh.products) || fresh.products.length === 0) {
    fresh.products = [...FALLBACK_PRODUCTS];
  }
  if (!Array.isArray(fresh.vouchers)) {
    fresh.vouchers = [];
  }

  // Atualiza objeto in-place para preservar referências importadas por outros módulos
  for (const key of Object.keys(awinMasterData)) {
    if (!(key in fresh)) delete awinMasterData[key];
  }
  Object.assign(awinMasterData, fresh);

  for (const key of Object.keys(uniquePoolCache)) {
    delete uniquePoolCache[key];
  }
  return true;
}

// Carga inicial na inicialização do módulo
reloadCatalog();

function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function getBrandPool(brandKey) {
  const merchant = getMerchantConfig(brandKey);
  let list = [];
  if (merchant && merchant.dataKey && Array.isArray(awinMasterData[merchant.dataKey])) {
    list = awinMasterData[merchant.dataKey];
  } else if (brandKey === 'ml') {
    list = awinMasterData.mlDeals || [];
  } else if (brandKey === 'amazon') {
    list = awinMasterData.amazonDeals || [];
  } else if (brandKey === 'kabum') {
    list = (awinMasterData.kabumDeals && awinMasterData.kabumDeals.length > 0)
      ? awinMasterData.kabumDeals
      : (awinMasterData.products || []);
  } else {
    const candidateKey = `${brandKey}Deals`;
    list = Array.isArray(awinMasterData[candidateKey]) ? awinMasterData[candidateKey] : [];
  }

  return list.filter(p =>
    p &&
    p.imageUrl &&
    p.imageUrl.startsWith('http') &&
    !brokenImageUrls.has(p.imageUrl) &&
    !brokenImageUrls.has(String(p.id)) &&
    !isForeignOrIncompatibleProduct(`${p.title || ''} ${p.description || ''}`)
  );
}

/**
 * Determina o badge e categoria visual do produto pelo título, anunciante e categoria.
 */
function getProductBadge(title = '', advertiser = '', categories = '') {
  const t = `${title} ${advertiser} ${categories}`.toLowerCase();
  if (t.includes('fossil') || t.includes('relógio fossil') || t.includes('relogio fossil')) {
    return '⌚ *FOSSIL BRASIL OFICIAL — RELÓGIOS & ACESSÓRIOS* ✨🔥';
  }
  if (t.includes('lauri')) {
    return '🏃 *LAURI ESPORTE OFICIAL — ESPORTE & CALÇADOS* 👟⚡';
  }
  if (t.includes('giuliana') || t.includes('flores') || t.includes('orquídea') || t.includes('orquidea') || t.includes('buquê') || t.includes('buque') || t.includes('cesta de café') || t.includes('cesta')) {
    return '💐 *GIULIANA FLORES OFICIAL — FLORES & PRESENTES* 🎁✨';
  }
  if (t.includes('lego') || t.includes('star wars') || t.includes('harry potter') || t.includes('minifigura') || t.includes('brinquedo')) {
    return '🧱 *LEGO BRASIL OFICIAL — UNIVERSO & COLECIONÁVEIS* 🚀✨';
  }
  if (t.includes('ninja') || t.includes('creami') || t.includes('shark') || t.includes('flexstyle') || t.includes('liquidificador')) {
    return '🌪️ *SHARK-NINJA BRASIL OFICIAL — CASA & TECNOLOGIA* 🍧⚡';
  }
  if (t.includes('under armour') || t.includes('armour') || t.includes('crossfit')) {
    return '⚡ *UNDER ARMOUR BRASIL — ALTA PERFORMANCE & TREINO* 🏋️‍♂️👟';
  }
  if (t.includes('hope') || t.includes('lingerie') || t.includes('sutiã') || t.includes('sutia') || t.includes('calcinha') || t.includes('renda') || t.includes('pijama')) {
    return '✨ *HOPE LINGERIE OFICIAL — CONFORTO & ELEGÂNCIA* 👙💖';
  }
  if (t.includes('lg') || t.includes('oled') || t.includes('ultragear') || t.includes('lava e seca') || t.includes('dual inverter')) {
    return '📺 *LG BRASIL OFICIAL — OLED, ULTRA ELETRO & TECH* 🖥️✨';
  }
  if (t.includes('stanley') || t.includes('quencher') || t.includes('copo térmico') || t.includes('garrafa térmica') || t.includes('térmicos') || t.includes('cuia')) {
    return '🍺 *STANLEY BRASIL OFICIAL — TÉRMICOS LEGENDÁRIOS* ❄️🔥';
  }
  if (t.includes('decathlon') || t.includes('quechua') || t.includes('domyos') || t.includes('kalenji') || t.includes('kipsta') || t.includes('btwin') || t.includes('barraca')) {
    return '🏕️ *DECATHLON BRASIL OFICIAL — O MAIOR DO ESPORTE* 🚴‍♂️⚽';
  }
  if (t.includes('venancio') || t.includes('drogaria') || t.includes('skincare') || t.includes('protetor solar') || t.includes('dermocosmético') || t.includes('la roche') || t.includes('cerave') || t.includes('vichy')) {
    return '💊 *DROGARIA VENANCIO — SAÚDE, BELEZA & BEM-ESTAR* 🧴✨';
  }
  if (t.includes('c&a') || t.includes('cea') || t.includes('vestido') || t.includes('calça') || t.includes('jeans')) {
    return '👗 *C&A BRASIL OFICIAL — MODA & TENDÊNCIA* ✨🛍️';
  }
  if (t.includes('clovis') || t.includes('melissa') || t.includes('via marte') || t.includes('sandália') || t.includes('rasteira') || t.includes('tamanco')) {
    return '👠 *CLOVIS CALÇADOS — MODA & CONFORTO* 👡✨';
  }
  if (t.includes('olympikus') || t.includes('corre vento') || t.includes('corre grafeno') || t.includes('tênis corre') || t.includes('ultraleve')) {
    return '🏃 *OLYMPIKUS BRASIL — ESPORTE, TREINO & CORRIDA* 👟⚡';
  }
  if (t.includes('mizuno') || t.includes('wave prophecy') || t.includes('wave rider') || t.includes('wave creation') || t.includes('morelia')) {
    return '🏃‍♂️ *MIZUNO BRASIL OFICIAL — WAVE & ALTA PERFORMANCE* 👟⚡';
  }
  if (t.includes('havaianas') || t.includes('chinelo havaianas') || t.includes('sandália havaianas')) {
    return '🩴 *HAVAIANAS BRASIL OFICIAL — TODO MUNDO USA* ✨🇧🇷';
  }
  if (t.includes('lacoste') || t.includes('crocodilo') || t.includes('polo lacoste')) {
    return '🐊 *LACOSTE BRASIL OFICIAL — MODA & ELEGÂNCIA* 👕✨';
  }
  if (t.includes('nike') || t.includes('air max') || t.includes('air force') || t.includes('dunk') || t.includes('jordan')) {
    return '✔️ *NIKE BRASIL OFICIAL — JUST DO IT* 👟🔥';
  }
  if (t.includes('puma') || t.includes('suede') || t.includes('rs-x') || t.includes('carina') || t.includes('smash v2')) {
    return '🐆 *PUMA BRASIL OFICIAL — FOREVER FASTER* 👟⚡';
  }
  if (t.includes('aliexpress') || t.includes('redmagic') || t.includes('ugreen') || t.includes('baseus') || t.includes('qcy') || t.includes('8bitdo') || t.includes('gamesir') || t.includes('drone')) {
    return '🛒 *ALIEXPRESS BRASIL OFICIAL — OFERTA GLOBAL* 🌎⚡';
  }
  if (t.includes('switch') || t.includes('ps5') || t.includes('ps4') || t.includes('gamer') || t.includes('console') || t.includes('fifa')) {
    return '🎮 *ESPECIAL GAMES & CONSOLES* 🕹️🔥';
  }
  if (t.includes('monitor') || t.includes('display') || t.includes('tela') || t.includes('ultrawide') || t.includes('tv')) {
    return '🖥️ *ACHADINHO DE MONITOR & DISPLAY* ⚡';
  }
  if (t.includes('ssd') || t.includes('nvme') || t.includes('ryzen') || t.includes('intel') || t.includes('placa') || t.includes('memória') || t.includes('cooler') || t.includes('fonte') || t.includes('gabinete')) {
    return '⚡ *KABUM! OFERTA RELÂMPAGO DE HARDWARE* 💻🚀';
  }
  if (t.includes('mouse') || t.includes('teclado') || t.includes('headset') || t.includes('fone') || t.includes('soundcore') || t.includes('jbl') || t.includes('edifier')) {
    return '🎯 *ACHADINHO NINJA KABUM! — SETUP GAMER* 🖱️🎧';
  }
  if (t.includes('smartwatch') || t.includes('xiaomi') || t.includes('celular') || t.includes('smartphone') || t.includes('redmi') || t.includes('poco') || t.includes('alexa') || t.includes('echo')) {
    return '📱 *ACHADINHO TECH & SMART DEVICES* ⌚✨';
  }
  return '🔥 *OFERTA EXCLUSIVA VERIFICADA PREÇOSMART* 🛒⚡';
}

const DEFAULT_COMMISSION_WEIGHTS = {
  ml: 2.4,
  amazon: 2.3,
  lauri: 2.1,
  fossil: 2.0,
  giuliana: 1.9,
  ninja: 1.9,
  puma: 1.8,
  hope: 1.8,
  clovis: 1.8,
  nike: 1.7,
  stanley: 1.6,
  venancio: 1.6,
  aliexpress: 1.5,
  decathlon: 1.2,
  olympikus: 1.2,
  mizuno: 1.2,
  lego: 1.2,
  kabum: 0.7,
  lacoste: 0.7,
  cea: 0.7,
  havaianas: 0.7,
  lg: 0.4
};

function getBrandCommissionWeight(brandKey) {
  const custom = loadSchedulesConfig().rotation?.brandCommissionWeights || {};
  const raw = custom[brandKey] ?? DEFAULT_COMMISSION_WEIGHTS[brandKey] ?? 1.0;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : 1.0;
}

function getRotationRules() {
  const rot = loadSchedulesConfig().rotation || {};
  return {
    voucherEvery: Number(rot.voucherEvery) || 6,
    voucherCooldownMs: (Number(rot.voucherCooldownDays) || 7) * 24 * 60 * 60 * 1000,
    brandShareCap: Number(rot.brandShareCap) || 0.12,
    recentBrandsBlock: Number(rot.recentBrandsBlock) || 3
  };
}

function normalizeTitleKey(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 90);
}

function parseBrDate(str) {
  const m = String(str || '').match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2}))?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 23), +(m[5] || 59), +(m[6] || 59));
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getUniquePool(brandKey) {
  if (uniquePoolCache[brandKey]) return uniquePoolCache[brandKey];
  const groups = new Map();
  for (const p of getBrandPool(brandKey)) {
    const key = normalizeTitleKey(p.title);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  uniquePoolCache[brandKey] = [...groups.entries()].map(([key, variants]) => ({ key, variants }));
  return uniquePoolCache[brandKey];
}

async function resolveImage(item) {
  let img = upgradeToHdImage(item.imageUrl);
  if (!img && item.deeplink) {
    try { img = await fetchOgImage(item.deeplink); } catch (_) {}
  }
  return img || null;
}

async function unmarkRotationItem(meta) {
  if (!meta || !meta.brandKey || !meta.key) return;
  try {
    const st = await rotationState.load();
    if (st.sent && st.sent[meta.brandKey] && st.sent[meta.brandKey][meta.key]) {
      delete st.sent[meta.brandKey][meta.key];
      await rotationState.save();
    }
  } catch (_) {}
}

async function pickNextProduct() {
  const st = await rotationState.load();
  const rules = getRotationRules();
  const brandKeys = getConfiguredBrandKeys();

  for (let attempt = 0; attempt < 40; attempt++) {
    const cands = [];
    for (const brandKey of brandKeys) {
      const pool = getUniquePool(brandKey);
      if (pool.length === 0) continue;
      if (!st.sent[brandKey]) st.sent[brandKey] = {};
      let unsent = pool.filter(e => !st.sent[brandKey][e.key] && !failedImageCache.has(`${brandKey}:${e.key}`));
      if (unsent.length === 0) {
        // Se restavam apenas itens com imagem temporariamente falhando, tenta novamente só se todos já foram enviados
        const trulyUnsent = pool.filter(e => !st.sent[brandKey][e.key]);
        if (trulyUnsent.length === 0) {
          st.sent[brandKey] = {};
          st.cycles[brandKey] = (st.cycles[brandKey] || 0) + 1;
          unsent = pool.filter(e => !failedImageCache.has(`${brandKey}:${e.key}`));
        }
      }
      if (unsent.length > 0) cands.push({ brandKey, unsent });
    }
    if (cands.length === 0) return null;

    const total = cands.reduce((a, c) => a + c.unsent.length, 0);
    const cap = Math.max(1, total * rules.brandShareCap);
    let eligible = cands.filter(c => !st.recentBrands.includes(c.brandKey));
    if (eligible.length === 0) eligible = cands;

    const weights = eligible.map(c => Math.min(c.unsent.length, cap) * getBrandCommissionWeight(c.brandKey));
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    let chosen = eligible[eligible.length - 1];
    for (let i = 0; i < eligible.length; i++) {
      r -= weights[i];
      if (r <= 0) { chosen = eligible[i]; break; }
    }

    const entry = chosen.unsent[Math.floor(Math.random() * chosen.unsent.length)];
    const item = entry.variants[Math.floor(Math.random() * entry.variants.length)];

    // Valida a imagem ANTES de marcar como enviado em rotationState
    const img = await resolveImage(item);
    if (!img) {
      failedImageCache.set(`${chosen.brandKey}:${entry.key}`, true);
      continue;
    }

    st.sent[chosen.brandKey][entry.key] = Date.now();
    st.recentBrands.push(chosen.brandKey);
    while (st.recentBrands.length > rules.recentBrandsBlock) st.recentBrands.shift();
    await rotationState.save();
    return { item, img, brandKey: chosen.brandKey, key: entry.key };
  }
  return null;
}

function getAllActiveVouchers(now = Date.now()) {
  return (awinMasterData.vouchers || []).filter(v => {
    if (!v) return false;
    const ends = parseBrDate(v.ends);
    const starts = parseBrDate(v.starts);
    if (ends && ends.getTime() < now) return false;
    if (starts && starts.getTime() > now) return false;
    return true;
  });
}

async function pickVoucher() {
  const st = await rotationState.load();
  const rules = getRotationRules();
  const now = Date.now();

  const fresh = getAllActiveVouchers(now).filter(v => {
    if (v.imageUrl && brokenImageUrls.has(v.imageUrl)) return false;
    const last = st.voucherSent['voucher:' + (v.id || v.code || v.title)];
    return !last || now - last > rules.voucherCooldownMs;
  });

  for (const v of shuffleArray(fresh).slice(0, 10)) {
    const img = await resolveImage(v);
    if (!img) continue;
    st.voucherSent['voucher:' + (v.id || v.code || v.title)] = now;
    for (const k of Object.keys(st.voucherSent)) {
      if (now - st.voucherSent[k] > 30 * 24 * 60 * 60 * 1000) delete st.voucherSent[k];
    }
    await rotationState.save();
    return { item: v, img };
  }
  return null;
}

function formatStandardProductDeal(p, img, shortUrl, rawUrl, rotationMeta = null) {
  const storeName = p.advertiser
    ? (p.advertiser.endsWith('Oficial') ? p.advertiser : `${p.advertiser} Oficial`)
    : 'PreçoSmart Oficial';

  const cleanDiscount = (p.discount || '').replace(/\s*off\s*$/i, '').trim();
  const discountBadge = cleanDiscount ? ` *(-${cleanDiscount} OFF)*` : '';

  let priceSection = '';
  if (p.priceOriginal && p.priceCurrent) {
    priceSection = `📉 De ~${p.priceOriginal}~ → 🔥 *POR ${p.priceCurrent}*${discountBadge}\n`;
  } else if (p.priceCurrent) {
    priceSection = `🔥 *POR APENAS: ${p.priceCurrent}*${discountBadge}\n`;
  } else {
    priceSection = `🔥 *Condição promocional exclusiva no Pix ou Parcelado*${discountBadge}\n`;
  }

  const couponSection = p.code ? `🎟️ *Cupom:* \`${p.code}\` _(toque para copiar)_\n` : '';
  let desc = p.description ? p.description.trim() : '';
  if (desc.length > 120) {
    desc = desc.substring(0, 117).replace(/\s+\S*$/, '') + '...';
  }
  const descSection = desc ? `💡 _${desc}_\n` : '';

  const badge = getProductBadge(p.title, p.advertiser, p.categories);
const publicSite = String(process.env.PUBLIC_SITE_URL || 'https://precosmart.pages.dev').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const text = `${badge}

🛒 *${p.title.trim()}*

${priceSection}🏪 ${storeName}
${couponSection}${descSection}
👇 *GARANTA COM DESCONTO AGORA:*
🔗 ${shortUrl}

⏳ _Estoque limitado — preço sujeito a alteração a qualquer momento!_
📲 _Envie pra um amigo economizar (Vitrine + Grupo VIP):_ ${publicSite}`;

  return {
    type: 'product',
    store: storeName,
    title: p.title,
    url: shortUrl,
    rawUrl,
    imageUrl: img,
    text,
    _rotationMeta: rotationMeta
  };
}

/**
 * Obtém a próxima oferta da rotação AWIN.
 */
async function getNextAwinDeal() {
  const st = await rotationState.load();
  const rules = getRotationRules();
  st.counter = (st.counter || 0) + 1;

  // 1. Rotação de Cupom: 1 a cada voucherEvery posts, apenas ativos e com foto
  const isVoucherTurn = st.counter % rules.voucherEvery === 0;
  if (isVoucherTurn) {
    const pickedVoucher = await pickVoucher();
    if (pickedVoucher && pickedVoucher.item && pickedVoucher.img) {
      const v = pickedVoucher.item;
      const voucherImg = pickedVoucher.img;
      const rawUrl = ensureAffiliatedUrl(v, v.advertiserId || '17729', 'https://www.kabum.com.br');
      const safeShort = resolveSafeDealUrl(v);
      const shortUrl = safeShort || await shortenUrl(rawUrl);
      const hasCode = v.code && v.code.trim().length > 0;
      const header = hasCode
        ? '🎟️ *CUPOM DE DESCONTO LIBERADO!* 🔥'
        : '🚨 *OFERTA RELÂMPAGO OFICIAL LIBERADA!* 💥';

      const codeSection = hasCode ? `\n🏷️ *CUPOM:* \`${v.code}\` _(toque para copiar)_\n` : '';
      const howToUse = hasCode
        ? `⚡ *Como usar:* Acesse o link, escolha o produto e insira o cupom \`${v.code}\` no carrinho antes de finalizar!`
        : `⚡ *Como aproveitar:* Acesse pelo link oficial e aproveite os descontos direto no carrinho ou no Pix!`;

      const text = `${header}
${codeSection}
🏪 *${v.advertiser || 'KaBuM! Oficial'}*
✨ ${v.description}

👇 *ATIVE SEU DESCONTO AGORA:*
🔗 ${shortUrl}

${howToUse}
⏳ _Uso limitado — aproveite antes que o cupom expire!_`;

      return {
        type: v.type || 'voucher',
        code: v.code || '',
        store: v.advertiser || 'KaBuM!',
        title: hasCode ? `Cupom ${v.code} - ${v.advertiser}` : (v.title || v.description),
        url: shortUrl,
        rawUrl,
        imageUrl: voucherImg,
        text
      };
    }
  }

  // 2. Produto real da rotação justa
  const pickedProduct = await pickNextProduct();
  if (!pickedProduct || !pickedProduct.item || !pickedProduct.img) {
    console.warn('[AWIN] Nenhuma oferta com foto oficial disponível no momento.');
    return null;
  }

  const p = pickedProduct.item;
  const rawUrl = (p.advertiserId === 'amazon' || p.advertiserId === 'mercadolivre')
    ? (p.deeplinkTracking || p.deeplink)
    : ensureAffiliatedUrl(p, p.advertiserId, p.deeplink);
  const safeShort = resolveSafeDealUrl(p);
  const shortUrl = safeShort || await shortenUrl(rawUrl);

  return formatStandardProductDeal(p, pickedProduct.img, shortUrl, rawUrl, {
    brandKey: pickedProduct.brandKey,
    key: pickedProduct.key
  });
}

function formatVoucherList() {
  const vouchers = getAllActiveVouchers();
  if (vouchers.length === 0) {
    return '🎟️ Não há cupons ativos cadastrados no momento. Fique de olho que postamos promoções diariamente!';
  }

  let msg = `🎟️ *CUPONS DE DESCONTO ATIVOS NO PREÇOSMART (${vouchers.length})* 🔥\n\n`;
  msg += `Copie o código e use no carrinho para ativar seu desconto:\n\n`;

  vouchers.slice(0, 15).forEach((v, idx) => {
    msg += `${idx + 1}️⃣ *Cupom:* \`${v.code || 'LINK DIRETO'}\`\n`;
    msg += `🏪 *Loja:* ${v.advertiser || 'KaBuM!'}\n`;
    msg += `📝 ${String(v.description || '').substring(0, 90)}...\n\n`;
  });

  msg += `🛒 *Para usar:* Acesse as ofertas pelo grupo, adicione ao carrinho e aplique o cupom antes do pagamento! 🚀`;
  return msg;
}

// ── Helper unificado para ofertas específicas por marca ──────────────────────
async function buildSpecificAwinBrandDeal({
  index,
  list,
  mid,
  fallbackUrl,
  storeLabel,
  headerLine,
  ctaLine,
  footerLines,
  defaultCoupon = '',
  fetchOgFallback = false
}) {
  const cleanList = (list || []).filter(p => p && (!p.imageUrl || !brokenImageUrls.has(p.imageUrl)));
  const finalList = cleanList.length > 0 ? cleanList : (list || []);
  const p = getSafeItem(finalList, index);
  if (!p) return null;

  const rawUrl = (mid === 'amazon' || mid === 'mercadolivre')
    ? (p.deeplinkTracking || p.deeplink || fallbackUrl)
    : ensureAffiliatedUrl(p, mid, fallbackUrl);
  const shortUrl = resolveSafeDealUrl(p) || await shortenUrl(rawUrl);

  let imageUrl = upgradeToHdImage(p.imageUrl);
  if (!imageUrl && fetchOgFallback && (p.deeplink || fallbackUrl)) {
    try { imageUrl = await fetchOgImage(p.deeplink || fallbackUrl); } catch (_) {}
  }

  const cleanDisc = (p.discount || '').replace(/\s*off\s*$/i, '').trim();
  const discTag = cleanDisc ? ` *(-${cleanDisc} OFF)*` : '';
  const priceSection = p.priceOriginal && p.priceCurrent
    ? `📉 De ~${p.priceOriginal}~ → 🔥 *POR ${p.priceCurrent}*${discTag}\n`
    : (p.priceCurrent ? `🔥 *POR APENAS: ${p.priceCurrent}*${discTag}\n` : `🔥 *Desconto exclusivo no Pix ou Parcelado*${discTag}\n`);
  const couponCode = (p.code && p.code.trim()) || defaultCoupon;
  const couponSection = couponCode ? `🎟️ *Cupom:* \`${couponCode}\` _(toque para copiar)_\n` : '';
  const descSection = p.description ? `💡 _${String(p.description).trim().slice(0, 120)}_\n` : '';

  const compactFooter = String(footerLines || '')
    .split('\n')
    .filter((l) => !/^⚠️\s*\*?Aviso/i.test(l.trim()))
    .join('\n')
    .trim();
  const urgencyFooter = compactFooter
    ? `${compactFooter}\n⏳ _Poucas unidades nesse valor — garanta antes que suba!_`
    : `⏳ _Poucas unidades nesse valor — garanta antes que suba!_`;

  const text = `${headerLine}

🛒 *${p.title}*

${priceSection}🏪 ${storeLabel}
${couponSection}${descSection}
${ctaLine}
🔗 ${shortUrl}

${urgencyFooter}`;

  return {
    type: 'product',
    store: storeLabel,
    title: p.title,
    url: shortUrl,
    rawUrl,
    imageUrl,
    text
  };
}

async function getSpecificKabumDeal(index = 0) {
  const kabumList = awinMasterData.kabumDeals && awinMasterData.kabumDeals.length > 0
    ? awinMasterData.kabumDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '17729' && p.imageUrl && p.imageUrl.startsWith('http'));
  const list = kabumList.length > 0 ? kabumList : (awinMasterData.products || []);
  const sample = getSafeItem(list, index);
  const badge = sample ? getProductBadge(sample.title) : '⚡ *KABUM! OFERTA RELÂMPAGO*';
  return buildSpecificAwinBrandDeal({
    index,
    list,
    mid: '17729',
    fallbackUrl: 'https://www.kabum.com.br',
    storeLabel: 'KaBuM! Brasil Oficial',
    headerLine: badge,
    ctaLine: '🛒 *Compre com desconto verificado na KaBuM!:*',
    footerLines: '🚚 *Envio rápido, garantia oficial e nota fiscal.*\n⚠️ *Aviso:* Preço promocional e estoque podem variar a qualquer momento. Oferta verificada pelo PreçoSmart.',
    fetchOgFallback: true
  });
}

async function getSpecificNikeDeal(index = null) {
  // Rotação unificada: sem índice explícito, delega ao rotationState global (elimina nikeRotationState.json paralelo)
  if (index === null || index === undefined) {
    const deal = await getNextBrandDeal('nike');
    if (deal) return deal;
  }
  const list = ((awinMasterData.nikeDeals && awinMasterData.nikeDeals.length > 0)
    ? awinMasterData.nikeDeals
    : (awinMasterData.products || [])).filter(p =>
      (p.advertiserId === '17652' || (p.advertiser && p.advertiser.toLowerCase().includes('nike'))) &&
      p.imageUrl && !brokenImageUrls.has(p.imageUrl)
    );
  return buildSpecificAwinBrandDeal({
    index: index === null || index === undefined ? 0 : index,
    list,
    mid: '17652',
    fallbackUrl: 'https://www.nike.com.br',
    storeLabel: 'Nike Brasil Oficial',
    headerLine: '👟 *NIKE BRASIL COM DESCONTO — CORRE QUE ESGOTA!* ⚡',
    ctaLine: '👇 *GARANTA O SEU NO SITE OFICIAL NIKE:*',
    footerLines: '✅ _100% original com entrega oficial Nike Brasil._'
  });
}

async function getSpecificAmazonDeal(index = null) {
  // Prioriza ofertas ao vivo de giro rápido (R$ 15–R$ 120 Prime) para acelerar aprovação e meta 10 vendas/30d da Amazon
  if (index === null || index === undefined || index >= 0) {
    try {
      const liveAmz = await getNextLiveStoreDeal('amazon', index);
      if (liveAmz && liveAmz.text) return liveAmz;
    } catch (_) {}
  }

  const list = awinMasterData.amazonDeals && awinMasterData.amazonDeals.length > 0
    ? awinMasterData.amazonDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === 'amazon' || (p.advertiser && p.advertiser.toLowerCase().includes('amazon')));
  return buildSpecificAwinBrandDeal({
    index: index === null || index === undefined ? 0 : index,
    list,
    mid: 'amazon',
    fallbackUrl: 'https://www.amazon.com.br',
    storeLabel: 'Amazon Brasil Oficial',
    headerLine: '📦 *PREÇO BAIXOU NA AMAZON BRASIL!* ⚡',
    ctaLine: '👇 *GARANTA COM DESCONTO NA AMAZON:*',
    footerLines: '🚚 _Frete Grátis com Amazon Prime + entrega rápida._'
  });
}

async function getSpecificMLDeal(index = null) {
  // Prioriza ofertas ao vivo frescas do Mercado Livre (já com matt_word=azs5603820 & matt_tool=12773754)
  if (index === null || index === undefined || index >= 0) {
    try {
      const liveMl = await getNextLiveStoreDeal('ml', index);
      if (liveMl && liveMl.text) return liveMl;
    } catch (_) {}
  }

  const list = awinMasterData.mlDeals && awinMasterData.mlDeals.length > 0
    ? awinMasterData.mlDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === 'mercadolivre' || (p.advertiser && p.advertiser.toLowerCase().includes('mercado livre')));
  return buildSpecificAwinBrandDeal({
    index: index === null || index === undefined ? 0 : index,
    list,
    mid: 'mercadolivre',
    fallbackUrl: 'https://www.mercadolivre.com.br',
    storeLabel: 'Mercado Livre Oficial',
    headerLine: '🟡 *ACHADO NO MERCADO LIVRE • ENTREGA RÁPIDA!* ⚡',
    ctaLine: '👇 *PEGUE NO MERCADO LIVRE ANTES QUE ACABE:*',
    footerLines: '⚡ _Entrega Full mais rápida do Brasil + compra garantida._'
  });
}

async function getSpecificOlympikusDeal(index = 0) {
  const list = awinMasterData.olympikusDeals && awinMasterData.olympikusDeals.length > 0
    ? awinMasterData.olympikusDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '17698' || (p.advertiser && p.advertiser.toLowerCase().includes('olympikus')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '17698', fallbackUrl: 'https://www.olympikus.com.br',
    storeLabel: 'Olympikus Brasil Oficial',
    headerLine: '🏃 *OFERTA OFICIAL OLYMPIKUS BRASIL!* ⚡',
    ctaLine: '🛒 *Garanta o seu com desconto no site oficial:*',
    footerLines: '🚚 *Frete oficial garantido e produto 100% original de fábrica.*\n⚠️ *Aviso:* Estoque e numerações limitadas. Oferta verificada pelo PreçoSmart.'
  });
}

async function getSpecificClovisDeal(index = 0) {
  const list = awinMasterData.clovisDeals && awinMasterData.clovisDeals.length > 0
    ? awinMasterData.clovisDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '107702' || (p.advertiser && p.advertiser.toLowerCase().includes('clovis')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '107702', fallbackUrl: 'https://www.clovis.com.br',
    storeLabel: 'Clovis Calçados Oficial',
    headerLine: '👠 *OFERTA CLOVIS CALÇADOS!* 🛍️',
    ctaLine: '🛒 *Compre com desconto garantido na Clovis:*',
    footerLines: '🚚 *Entrega para todo o Brasil e troca fácil garantida.*\n⚠️ *Aviso:* Preço promocional e numerações sujeitas à disponibilidade.'
  });
}

async function getSpecificLegoDeal(index = 0) {
  const list = awinMasterData.legoDeals && awinMasterData.legoDeals.length > 0
    ? awinMasterData.legoDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '30511' || (p.advertiser && p.advertiser.toLowerCase().includes('lego')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '30511', fallbackUrl: 'https://www.legobrasil.com.br',
    storeLabel: 'Lego Brasil Oficial',
    headerLine: '🧱 *OFERTA OFICIAL LEGO BRASIL!* ⚡',
    ctaLine: '🛒 *Garanta o seu com desconto na Lego Brasil:*',
    footerLines: '🚚 *Frete oficial garantido e produto 100% original de fábrica.*\n⚠️ *Aviso:* Estoque promocional limitado. Oferta verificada pelo PreçoSmart.'
  });
}

async function getSpecificNinjaDeal(index = 0) {
  const list = awinMasterData.ninjaDeals && awinMasterData.ninjaDeals.length > 0
    ? awinMasterData.ninjaDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '106763' || (p.advertiser && p.advertiser.toLowerCase().includes('ninja')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '106763', fallbackUrl: 'https://www.sharkninja.com.br',
    storeLabel: 'Shark-Ninja Brasil Oficial',
    headerLine: '🌪️ *OFERTA OFICIAL SHARK-NINJA BRASIL!* 🍧⚡',
    ctaLine: '🛒 *Compre com tecnologia Shark-Ninja:*',
    footerLines: '🚚 *Tecnologia internacional com envio oficial para todo o Brasil.*\n⚠️ *Aviso:* Sujeito a alteração de preço e estoque.'
  });
}

async function getSpecificUnderArmourDeal(index = 0) {
  const list = awinMasterData.underArmourDeals && awinMasterData.underArmourDeals.length > 0
    ? awinMasterData.underArmourDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '18864' || (p.advertiser && p.advertiser.toLowerCase().includes('armour')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '18864', fallbackUrl: 'https://www.underarmour.com.br',
    storeLabel: 'Under Armour Brasil Oficial',
    headerLine: '⚡ *OFERTA OFICIAL UNDER ARMOUR BRASIL!* 🏋️‍♂️👟',
    ctaLine: '🛒 *Garanta o seu com desconto na Under Armour:*',
    footerLines: '🚚 *Alta performance com entrega rápida para todo o Brasil.*\n⚠️ *Aviso:* Estoque e numerações sujeitos a alteração.'
  });
}

async function getSpecificHopeDeal(index = 0) {
  const list = awinMasterData.hopeDeals && awinMasterData.hopeDeals.length > 0
    ? awinMasterData.hopeDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '107039' || (p.advertiser && p.advertiser.toLowerCase().includes('hope')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '107039', fallbackUrl: 'https://www.hopelingerie.com.br',
    storeLabel: 'Hope Lingerie Oficial',
    headerLine: '💖 *OFERTA OFICIAL HOPE LINGERIE!* 👙✨',
    ctaLine: '🛒 *Compre com desconto garantido na Hope:*',
    footerLines: '🚚 *Conforto e elegância com entrega rápida e discreta.*\n⚠️ *Aviso:* Preço promocional e tamanhos sujeitos à disponibilidade.'
  });
}

async function getSpecificLacosteDeal(index = 0) {
  const list = awinMasterData.lacosteDeals && awinMasterData.lacosteDeals.length > 0
    ? awinMasterData.lacosteDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '112756' || (p.advertiser && p.advertiser.toLowerCase().includes('lacoste')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '112756', fallbackUrl: 'https://www.lacoste.com/br',
    storeLabel: 'Lacoste Brasil Oficial',
    headerLine: '🐊 *OFERTA OFICIAL LACOSTE BRASIL!* 👕✨',
    ctaLine: '🛒 *Garanta o seu clássico na Lacoste Oficial:*',
    footerLines: '🚚 *Elegância francesa atemporal com produto 100% original.*\n⚠️ *Aviso:* Peças exclusivas com estoque limitado.'
  });
}

async function getSpecificLGDeal(index = 0) {
  const list = awinMasterData.lgDeals && awinMasterData.lgDeals.length > 0
    ? awinMasterData.lgDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '33061' || (p.advertiser && p.advertiser.toLowerCase().includes('lg')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '33061', fallbackUrl: 'https://www.lg.com/br',
    storeLabel: 'LG Brasil Oficial',
    headerLine: '📺 *OFERTA OFICIAL LG BRASIL!* 🖥️✨',
    ctaLine: '🛒 *Compre com desconto garantido na LG:*',
    footerLines: '🚚 *Tecnologia líder mundial com garantia oficial LG Brasil.*\n⚠️ *Aviso:* Preço promocional sujeito a alteração a qualquer momento.'
  });
}

async function getSpecificAliExpressDeal(index = 0) {
  const list = ((awinMasterData.aliexpressDeals || []).length > 0 ? awinMasterData.aliexpressDeals : (awinMasterData.products || []))
    .filter(p => p.advertiserId === '18879' || (p.advertiser && p.advertiser.toLowerCase().includes('aliexpress')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '18879', fallbackUrl: 'https://pt.aliexpress.com',
    storeLabel: 'AliExpress Brasil Oficial',
    headerLine: '🛒 *OFERTA GLOBAL ALIEXPRESS BRASIL!* 🌎⚡',
    ctaLine: '🛒 *Compre com desconto garantido no AliExpress:*',
    footerLines: '🚚 *Envio rápido, proteção ao consumidor e garantia de entrega.*\n⚠️ *Aviso:* Preço promocional e cupons sujeitos a estoque limitado.',
    fetchOgFallback: true
  });
}

async function getSpecificCeaDeal(index = 0) {
  const list = ((awinMasterData.ceaDeals || []).length > 0 ? awinMasterData.ceaDeals : (awinMasterData.products || []))
    .filter(p => p.advertiserId === '17648' || (p.advertiser && p.advertiser.toLowerCase().includes('c&a')));
  const ceaCfg = getMerchantConfig('cea');
  return buildSpecificAwinBrandDeal({
    index, list, mid: '17648', fallbackUrl: 'https://www.cea.com.br',
    storeLabel: 'C&A Brasil Oficial',
    headerLine: '👗 *OFERTA C&A BRASIL OFICIAL!* ✨🛍️',
    ctaLine: '🛒 *Garanta seu look com desconto na C&A:*',
    footerLines: '🚚 *Frete facilitado e troca grátis em lojas físicas.*\n⚠️ *Aviso:* Estoque e numerações sujeitos à disponibilidade.',
    defaultCoupon: (ceaCfg && ceaCfg.defaultCoupon) || ''
  });
}

async function getSpecificStanleyDeal(index = 0) {
  const list = (awinMasterData.stanleyDeals && awinMasterData.stanleyDeals.length > 0)
    ? awinMasterData.stanleyDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '30599' || (p.advertiser && p.advertiser.toLowerCase().includes('stanley')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '30599', fallbackUrl: 'https://www.stanley1913.com.br',
    storeLabel: 'Stanley Brasil Oficial',
    headerLine: '🍺 *STANLEY BRASIL OFICIAL — TÉRMICOS LEGENDÁRIOS* ❄️🔥',
    ctaLine: '🛒 *Garanta o seu com desconto oficial na Stanley:*',
    footerLines: '🛡️ *Aço inoxidável 18/8, retenção térmica comprovada e garantia vitalícia.*\n⚠️ *Aviso:* Estoque limitado das cores mais desejadas.'
  });
}

async function getSpecificDecathlonDeal(index = 0) {
  const list = (awinMasterData.decathlonDeals && awinMasterData.decathlonDeals.length > 0)
    ? awinMasterData.decathlonDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '19296' || (p.advertiser && p.advertiser.toLowerCase().includes('decathlon')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '19296', fallbackUrl: 'https://www.decathlon.com.br',
    storeLabel: 'Decathlon Brasil Oficial',
    headerLine: '🏕️ *DECATHLON BRASIL OFICIAL — O MAIOR DO ESPORTE* 🚴‍♂️⚽',
    ctaLine: '🛒 *Compre com garantia oficial na Decathlon:*',
    footerLines: '🏆 *Qualidade esportiva superior com as marcas Quechua, Kalenji e Domyos.*\n⚠️ *Aviso:* Estoque e tamanhos limitados.'
  });
}

async function getSpecificVenancioDeal(index = 0) {
  const list = (awinMasterData.venancioDeals && awinMasterData.venancioDeals.length > 0)
    ? awinMasterData.venancioDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '47165' || (p.advertiser && p.advertiser.toLowerCase().includes('venancio')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '47165', fallbackUrl: 'https://www.drogariavenancio.com.br',
    storeLabel: 'Drogaria Venancio Oficial',
    headerLine: '💊 *DROGARIA VENANCIO — SAÚDE, BELEZA & BEM-ESTAR* 🧴✨',
    ctaLine: '🛒 *Aproveite os descontos oficiais em dermocosméticos:*',
    footerLines: '🛡️ *Procedência 100% garantida, envio rápido e melhores marcas dermatológicas.*\n⚠️ *Aviso:* Condições promocionais válidas enquanto durarem os estoques.'
  });
}

async function getSpecificPumaDeal(index = 0) {
  const list = (awinMasterData.pumaDeals && awinMasterData.pumaDeals.length > 0)
    ? awinMasterData.pumaDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '32675' || (p.advertiser && p.advertiser.toLowerCase().includes('puma')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '32675', fallbackUrl: 'https://br.puma.com',
    storeLabel: 'Puma Brasil Oficial',
    headerLine: '🐆 *PUMA BRASIL OFICIAL — FOREVER FASTER* 👟⚡',
    ctaLine: '🛒 *Garanta o seu com desconto oficial na Puma:*',
    footerLines: '👟 *Design icônico, conforto superior e produtos 100% originais Puma Brasil.*\n⚠️ *Aviso:* Estoque e numerações sujeitos à disponibilidade.'
  });
}

async function getSpecificMizunoDeal(index = 0) {
  const list = (awinMasterData.mizunoDeals && awinMasterData.mizunoDeals.length > 0)
    ? awinMasterData.mizunoDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '51271' || (p.advertiser && p.advertiser.toLowerCase().includes('mizuno')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '51271', fallbackUrl: 'https://www.mizuno.com.br',
    storeLabel: 'Mizuno Brasil Oficial',
    headerLine: '🏃‍♂️ *MIZUNO BRASIL OFICIAL — WAVE & ALTA PERFORMANCE* 👟⚡',
    ctaLine: '🛒 *Garanta o seu com desconto oficial na Mizuno:*',
    footerLines: '⚡ *Tecnologia Wave, amortecimento máximo e durabilidade lendária japonesa.*\n⚠️ *Aviso:* Estoque e numerações sujeitos à disponibilidade.'
  });
}

async function getSpecificHavaianasDeal(index = 0) {
  const list = (awinMasterData.havaianasDeals && awinMasterData.havaianasDeals.length > 0)
    ? awinMasterData.havaianasDeals
    : (awinMasterData.products || []).filter(p => p.advertiserId === '119883' || (p.advertiser && p.advertiser.toLowerCase().includes('havaianas')));
  return buildSpecificAwinBrandDeal({
    index, list, mid: '119883', fallbackUrl: 'https://www.havaianas.com.br',
    storeLabel: 'Havaianas Brasil Oficial',
    headerLine: '🩴 *HAVAIANAS BRASIL OFICIAL — TODO MUNDO USA* ✨🇧🇷',
    ctaLine: '🛒 *Compre direto na loja oficial Havaianas:*',
    footerLines: '🏖️ *Borracha 100% legítima, conforto consagrado e originalidade garantida.*\n⚠️ *Aviso:* Estoque e tamanhos sujeitos à disponibilidade.'
  });
}

async function getSpecificGiulianaDeal(index = 0) {
  const list = (awinMasterData.giulianaDeals && awinMasterData.giulianaDeals.length > 0)
    ? awinMasterData.giulianaDeals
    : [];
  const sample = getSafeItem(list, index);
  const badge = sample ? getProductBadge(sample.title, 'Giuliana Flores', sample.categories) : '💐 *GIULIANA FLORES OFICIAL*';
  return buildSpecificAwinBrandDeal({
    index, list, mid: '109198', fallbackUrl: 'https://www.giulianaflores.com.br',
    storeLabel: 'Giuliana Flores Oficial',
    headerLine: `${badge}\n🚨 *PRESENTE ESPECIAL & FLORES COM DESCONTO!* 🎁`,
    ctaLine: '👉 *PEÇA AGORA COM DESCONTO:*',
    footerLines: '⚡ _Entrega rápida em todo o Brasil para presentear quem você ama._'
  });
}

function normalizeBrandKey(raw) {
  if (!raw) return '';
  const s = String(raw).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (s.includes('giuliana') || s.includes('flore')) return 'giuliana';
  if (s.includes('kabum')) return 'kabum';
  if (s.includes('nike')) return 'nike';
  if (s.includes('puma')) return 'puma';
  if (s.includes('mizuno')) return 'mizuno';
  if (s.includes('havaiana')) return 'havaianas';
  if (s.includes('stanley')) return 'stanley';
  if (s.includes('decathlon')) return 'decathlon';
  if (s.includes('lacoste')) return 'lacoste';
  if (s.includes('venancio')) return 'venancio';
  if (s.includes('lego')) return 'lego';
  if (s.includes('ninja')) return 'ninja';
  if (s.includes('underarmour') || s.includes('under')) return 'underArmour';
  if (s.includes('hope')) return 'hope';
  if (s.includes('olympikus') || s.includes('olymp')) return 'olympikus';
  if (s === 'lg' || s.includes('lgtv') || s.includes('lgeletro')) return 'lg';
  if (s.includes('ali')) return 'aliexpress';
  if (s.includes('cea') || s === 'ca') return 'cea';
  if (s.includes('clovis')) return 'clovis';
  if (s.includes('mercadolivre') || s === 'ml') return 'ml';
  if (s.includes('amazon')) return 'amazon';
  return s;
}

async function getNextBrandDeal(brandKey) {
  const targetKey = normalizeBrandKey(brandKey);
  const st = await rotationState.load();
  const pool = getUniquePool(targetKey);
  if (!pool || pool.length === 0) {
    console.log(`[ROTATION] Marca "${brandKey}" sem pool exclusivo. Usando rotação global Awin.`);
    return getNextAwinDeal();
  }

  if (!st.sent[targetKey]) st.sent[targetKey] = {};
  let unsent = pool.filter(e => !st.sent[targetKey][e.key] && !failedImageCache.has(`${targetKey}:${e.key}`));
  if (unsent.length === 0) {
    const trulyUnsent = pool.filter(e => !st.sent[targetKey][e.key]);
    if (trulyUnsent.length === 0) {
      console.log(`[ROTATION] Marca ${targetKey} completou o ciclo de ${pool.length} produtos. Reiniciando ciclo limpo.`);
      st.sent[targetKey] = {};
      st.cycles[targetKey] = (st.cycles[targetKey] || 0) + 1;
      unsent = pool;
    } else {
      unsent = trulyUnsent;
    }
  }

  const candidates = shuffleArray(unsent);
  for (const entry of candidates) {
    const item = entry.variants[Math.floor(Math.random() * entry.variants.length)];
    const img = await resolveImage(item);
    if (!img) {
      failedImageCache.set(`${targetKey}:${entry.key}`, true);
      continue;
    }

    st.sent[targetKey][entry.key] = Date.now();
    await rotationState.save();

    const rawUrl = (item.advertiserId === 'amazon' || item.advertiserId === 'mercadolivre')
      ? (item.deeplinkTracking || item.deeplink)
      : ensureAffiliatedUrl(item, item.advertiserId, item.deeplink);
    const safeShort = resolveSafeDealUrl(item);
    const shortUrl = safeShort || await shortenUrl(rawUrl);

    return formatStandardProductDeal(item, img, shortUrl, rawUrl, {
      brandKey: targetKey,
      key: entry.key
    });
  }

  return null;
}

module.exports = {
  buildAwinUrl,
  ensureAffiliatedUrl,
  reloadCatalog,
  unmarkRotationItem,
  getNextAwinDeal,
  getSpecificKabumDeal,
  getSpecificNikeDeal,
  getSpecificPumaDeal,
  getSpecificMizunoDeal,
  getSpecificHavaianasDeal,
  getSpecificStanleyDeal,
  getSpecificDecathlonDeal,
  getSpecificVenancioDeal,
  getSpecificOlympikusDeal,
  getSpecificClovisDeal,
  getSpecificAmazonDeal,
  getSpecificMLDeal,
  getSpecificLegoDeal,
  getSpecificNinjaDeal,
  getSpecificUnderArmourDeal,
  getSpecificHopeDeal,
  getSpecificLacosteDeal,
  getSpecificLGDeal,
  getSpecificAliExpressDeal,
  getSpecificCeaDeal,
  getSpecificGiulianaDeal,
  getAllActiveVouchers,
  formatVoucherList,
  awinMasterData,
  getNextBrandDeal,
  getBrandCommissionWeight
};
