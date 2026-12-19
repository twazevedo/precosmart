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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_DATA_DIR = path.resolve(__dirname, '../../whatsapp-bot');

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedPayload = null;
let cachedAt = 0;

// Itens genéricos de baixo desejo na Terabyte: continuam pesquisáveis, apenas ficam atrás nos Destaques
const LOW_DESIRE_HARDWARE_RX =
  /\b(geforce\s+g\s*210|gt\s*210|gt\s*610|gt\s*710|gt\s*730|ddr3\s+1gb|ddr3\s+2gb|fonte\s+.*(?:150w|200w|230w|250w)\b|mouse\s+.*office\b|ssd\s+.*(?:120gb|128gb)\b)\b/i;

const MAX_AWIN_CURATED = 120;
const MAX_AWIN_PER_MERCHANT = 10;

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

function cleanSafeImageUrl(url) {
  const s = String(url || '').trim();
  if (!s || !/^https?:\/\//i.test(s)) return null;
  return s
    .replace(/^http:\/\//i, 'https://')
    .replace('img.terabyteshop.com.br/produto/m/', 'img.terabyteshop.com.br/produto/g/');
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
  if (!forceReload && cachedPayload && nowMs - cachedAt < CACHE_TTL_MS) {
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

  // 1. Diretório de 8 lojas parceiras
  const partnerStores = buildPartnerStoreDirectory(env).filter((store) => {
    const check = validateAffiliateUrl(store.url, env);
    registerAudit(audit, check.network, check.ok);
    return check.ok;
  });

  // 2. Catálogo TerabyteShop (269 produtos individuais)
  const teraRaw = readBotJsonSafe('terabyteCatalog.json', { items: [], categoryCounts: {} });
  const terabyteItems = [];
  const terabyteCategoryCounts = {};

  for (const it of Array.isArray(teraRaw.items) ? teraRaw.items : []) {
    if (!it || !it.title) continue;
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
      imageUrl: cleanSafeImageUrl(it.imageUrl),
      affiliateUrl,
    });
  }

  // 3. Lojas aprovadas AWIN (para produtos e cupons)
  const storesCfg = readBotJsonSafe('config/stores.json', { awinMerchants: [] });
  const approvedMerchants = (Array.isArray(storesCfg.awinMerchants) ? storesCfg.awinMerchants : []).filter((m) => {
    if (!m || m.enabled === false) return false;
    return m.approvedEnvVar ? env[m.approvedEnvVar] === 'true' : m.approved !== false;
  });
  const approvedByMid = new Map(approvedMerchants.map((m) => [String(m.mid), m]));

  // 4. Ofertas curadas AWIN (até 120 itens, máx. 10 por loja para diversidade visual)
  const awinRaw = readBotJsonSafe('awinDealsData.json', {});
  const awinCandidatesByMerchant = [];

  for (const m of approvedMerchants) {
    const arr = Array.isArray(awinRaw[m.dataKey]) ? awinRaw[m.dataKey] : [];
    if (arr.length === 0) continue;

    const validForMerchant = [];
    const seenTitle = new Set();

    for (const rawItem of arr) {
      if (!rawItem || !rawItem.title) continue;
      const imageUrl = cleanSafeImageUrl(rawItem.imageUrl);
      if (!imageUrl) continue;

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

      const normKey = String(rawItem.title).toLowerCase().slice(0, 48);
      if (seenTitle.has(normKey)) continue;

      const rawLink =
        rawItem.deeplinkTracking ||
        (rawItem.deeplink
          ? `https://www.awin1.com/cread.php?awinmid=${m.mid}&awinaffid=${cfg.awin}&clickref=precosmart_web&ued=${encodeURIComponent(rawItem.deeplink)}`
          : '');
      const affiliateUrl = decorateAffiliateUrl(rawLink, env);
      const check = validateAffiliateUrl(affiliateUrl, env);
      if (!check.ok) continue;

      seenTitle.add(normKey);
      validForMerchant.push({
        id: `awin_${m.brandKey}_${rawItem.id || validForMerchant.length}`,
        productId: String(rawItem.id || ''),
        store: m.name,
        storeKey: m.brandKey,
        network: 'awin',
        category: String(rawItem.categories || 'Ofertas').split('>')[0].trim() || 'Ofertas',
        title: String(rawItem.title).trim(),
        price: formatBRL(priceNum),
        priceNum,
        oldPrice: oldPriceNum > priceNum ? formatBRL(oldPriceNum) : null,
        oldPriceNum: oldPriceNum > priceNum ? oldPriceNum : 0,
        discountPercent,
        isLowDesire: priceNum < 15 && discountPercent < 25,
        imageUrl,
        affiliateUrl,
      });
    }

    validForMerchant.sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));
    awinCandidatesByMerchant.push(validForMerchant.slice(0, MAX_AWIN_PER_MERCHANT));
  }

  // Intercala entre lojas para manter variedade nas primeiras páginas
  const awinItems = [];
  for (let round = 0; round < MAX_AWIN_PER_MERCHANT && awinItems.length < MAX_AWIN_CURATED; round++) {
    for (const bucket of awinCandidatesByMerchant) {
      if (awinItems.length >= MAX_AWIN_CURATED) break;
      const item = bucket[round];
      if (!item) continue;
      const check = validateAffiliateUrl(item.affiliateUrl, env);
      registerAudit(audit, check.network, check.ok);
      if (check.ok) {
        awinItems.push(item);
      }
    }
  }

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
    updatedAt: now.toISOString(),
    partnerStores,
    terabyte: {
      partnerId: cfg.terabyte,
      tag: cfg.terabyteTag,
      generatedAt: teraRaw.generatedAt || null,
      totalProducts: terabyteItems.length,
      categoryCounts: terabyteCategoryCounts,
      items: terabyteItems,
    },
    awinDeals: {
      totalProducts: awinItems.length,
      stores: [...new Set(awinItems.map((i) => i.store))],
      items: awinItems,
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
  };

  if (forceReload || !cachedPayload || nowMs - cachedAt >= CACHE_TTL_MS) {
    cachedPayload = payload;
    cachedAt = nowMs;
  }

  return payload;
}

export function clearVitrineCache() {
  cachedPayload = null;
  cachedAt = 0;
}
