/**
 * @file voucherBulletin.js — Boletim Diário de Cupons Ativos (AWIN Verificados)
 * @description Filtra cupons com código real e não expirados do `awinDealsData.json`,
 * restringe apenas a anunciantes aprovados em `config/stores.json`, força o Publisher ID
 * oficial do PreçoSmart e formata um boletim pronto para o Grupo VIP do WhatsApp.
 */
'use strict';

const path = require('path');
const { readJsonSafeSync } = require('./atomicFile');
const { getAwinMerchants } = require('./configLoader');
const { cleanText } = require('./textSanitizer');
const { AFFILIATE } = require('./catalog');

const AWIN_DATA_PATH = path.join(__dirname, 'awinDealsData.json');

function ensureAwinAffiliateUrl(rawUrl, mid, env = process.env) {
  const awinId = String(env.AFFILIATE_AWIN || AFFILIATE.awin || '3077915').trim();
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.hostname.toLowerCase().includes('awin1.com')) {
      u.searchParams.set('awinaffid', awinId);
      if (u.searchParams.has('id')) u.searchParams.set('id', awinId);
      u.searchParams.set('clickref', 'cupons');
      return u.toString();
    }
    if (mid) {
      return `https://www.awin1.com/cread.php?awinmid=${mid}&awinaffid=${awinId}&clickref=cupons&ued=${encodeURIComponent(s)}`;
    }
  } catch (_) {}
  return '';
}

function parseVoucherDateMs(str) {
  if (!str) return NaN;
  const s = String(str).trim();
  // Suporta formato brasileiro DD/MM/YYYY [HH:mm[:ss]] antes do Date.parse (evita inversão MM/DD)
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (br) {
    const [, dd, mm, yyyy, hh = '23', min = '59', ss = '59'] = br;
    return Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}-03:00`);
  }
  return Date.parse(s);
}

function formatExpiryBR(rawDate) {
  const ts = parseVoucherDateMs(rawDate);
  if (!Number.isFinite(ts)) return '';
  try {
    const dt = new Date(ts);
    if (dt.getUTCFullYear() >= 2090) return '';
    return dt.toLocaleDateString('pt-BR', { timeZone: process.env.TZ || 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  } catch (_) {
    return '';
  }
}

/**
 * Retorna cupons AWIN ativos (com código real, dentro da validade e de marcas aprovadas).
 */
function getActiveAwinVouchers({ now = new Date(), storeFilter = null, limit = 8, env = process.env } = {}) {
  const raw = readJsonSafeSync(AWIN_DATA_PATH, null);
  const vouchers = Array.isArray(raw?.vouchers) ? raw.vouchers : [];
  if (vouchers.length === 0) return [];

  const merchants = getAwinMerchants();
  const approvedByMid = new Map();
  for (const m of merchants) {
    if (m.enabled === false) continue;
    const isApproved = m.approvedEnvVar ? env[m.approvedEnvVar] === 'true' : m.approved !== false;
    if (isApproved && m.mid) {
      approvedByMid.set(String(m.mid), m);
    }
  }

  const nowMs = now.getTime();
  const filterNorm = storeFilter ? String(storeFilter).toLowerCase().trim() : '';
  const seen = new Set();
  const valid = [];

  for (const v of vouchers) {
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
    let normalizedEndsIso = null;
    if (v.ends) {
      const endMs = parseVoucherDateMs(v.ends);
      if (Number.isFinite(endMs)) {
        if (endMs <= nowMs) continue;
        normalizedEndsIso = new Date(endMs).toISOString();
      }
    }

    const storeName = merchant.name || cleanText(v.advertiser || 'Loja Parceira');
    if (filterNorm && !storeName.toLowerCase().includes(filterNorm) && !merchant.brandKey.toLowerCase().includes(filterNorm)) {
      continue;
    }

    const dedupKey = `${mid}:${code.toUpperCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const url = ensureAwinAffiliateUrl(v.deeplinkTracking || v.deeplink, mid, env);
    if (!url) continue;

    const descRaw = cleanText(v.description || v.title || `Cupom ${code} ativo na ${storeName}`);
    const desc = descRaw.length > 110 ? `${descRaw.slice(0, 107).trim()}...` : descRaw;

    valid.push({
      id: v.id || dedupKey,
      mid,
      brandKey: merchant.brandKey,
      store: storeName,
      code,
      description: desc,
      endsAt: normalizedEndsIso,
      expiryLabel: formatExpiryBR(v.ends),
      url
    });
  }

  // Diversifica lojas primeiro (evita 8 cupons só da mesma loja quando há várias ativas)
  const picked = [];
  const countByBrand = new Map();
  for (let cap = 2; cap <= 8 && picked.length < limit; cap += 2) {
    for (const v of valid) {
      if (picked.length >= limit) break;
      if (picked.includes(v)) continue;
      const cur = countByBrand.get(v.brandKey) || 0;
      if (cur < cap) {
        picked.push(v);
        countByBrand.set(v.brandKey, cur + 1);
      }
    }
  }
  return picked;
}

function formatRemainingCountdown(endsAtIso, nowMs = Date.now(), expiryLabel = '') {
  if (!endsAtIso) return expiryLabel ? `_(até ${expiryLabel})_` : '';
  const endMs = Date.parse(endsAtIso);
  if (!Number.isFinite(endMs)) return expiryLabel ? `_(até ${expiryLabel})_` : '';
  const diffMs = endMs - nowMs;
  if (diffMs <= 0) return '';
  const totalMinutes = Math.floor(diffMs / 60000);
  if (totalMinutes < 24 * 60) {
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return `🚨 *Expira em ${hours}h${mins > 0 ? ` ${mins}min` : ''}!*`;
  }
  if (totalMinutes < 72 * 60) {
    const days = Math.floor(totalMinutes / (24 * 60));
    const remHours = Math.floor((totalMinutes % (24 * 60)) / 60);
    return `⏳ *Últimos ${days}d ${remHours}h*`;
  }
  return expiryLabel ? `_(até ${expiryLabel})_` : '';
}

function buildVoucherBulletinMessage({ storeFilter = null, limit = 8, now = new Date(), env = process.env } = {}) {
  const vouchers = getActiveAwinVouchers({ now, storeFilter, limit, env });
  if (vouchers.length === 0) return null;

  const nowMs = now.getTime();
  const titleSuffix = storeFilter ? ` — ${String(storeFilter).toUpperCase()}` : '';
  const blocks = vouchers.map((v, i) => {
    const countdown = formatRemainingCountdown(v.endsAt, nowMs, v.expiryLabel);
    const exp = countdown ? ` ${countdown}` : '';
    return (
      `*${i + 1}. ${v.store}*${exp}\n` +
      `🎟️ Cupom: \`${v.code}\`\n` +
      `💡 ${v.description}\n` +
      `🔗 ${v.url}`
    );
  }).join('\n\n');

  return (
    `🎟️ *CUPONS ATIVOS COM PRAZO REAL${titleSuffix} — PREÇOSMART!* ⚡\n\n` +
    `_Toque no código do cupom para copiar e aplique direto no carrinho pelo link oficial:_\n\n` +
    `${blocks}\n\n` +
    `⚠️ _O limite de resgates da loja pode encerrar o cupom antes da data de validade!_`
  );
}

module.exports = {
  getActiveAwinVouchers,
  buildVoucherBulletinMessage,
  ensureAwinAffiliateUrl,
  parseVoucherDateMs,
  formatRemainingCountdown
};
