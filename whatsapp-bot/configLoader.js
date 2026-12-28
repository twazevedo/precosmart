/**
 * @file configLoader.js — Carregador Centralizado de Configurações (JSON + .env)
 * @description Elimina valores hardcoded espalhados no código, permitindo alterar lojas,
 * MIDs Awin, horários de cron, modo noturno e limites anti-ban via arquivos JSON ou .env.
 */
'use strict';

const path = require('path');
const { readJsonSafeSync } = require('./atomicFile');

const STORES_PATH = path.join(__dirname, 'config', 'stores.json');
const SCHEDULES_PATH = path.join(__dirname, 'config', 'schedules.json');

let storesCache = null;
let schedulesCache = null;

function loadStoresConfig(reload = false) {
  if (!reload && storesCache) return storesCache;
  const loaded = readJsonSafeSync(STORES_PATH, null);
  storesCache = loaded && Array.isArray(loaded.awinMerchants)
    ? loaded
    : { awinMerchants: [], pechinchouExtraSlugs: [] };
  return storesCache;
}

function loadSchedulesConfig(reload = false) {
  if (!reload && schedulesCache) return schedulesCache;
  const defaults = {
    timezone: 'America/Sao_Paulo',
    nightMode: { enabled: false, start: '23:30', end: '07:30' },
    antiFlood: {
      minDelaySeconds: 75,
      maxDelaySeconds: 145,
      maxMessagesPerHour: 24,
      maxBatchCount: 10,
      maxQueueDay: 30,
      maxQueueNight: 10,
      maxRetries: 3
    },
    intervals: { rotationMinutes: 3, pechinchouMinutes: 5, awinApiSyncHours: 6 },
    rotation: {
      voucherEvery: 6,
      voucherCooldownDays: 7,
      brandShareCap: 0.12,
      recentBrandsBlock: 3,
      catalogTurns: ['tiktok', 'nike', 'shopee', 'awin', 'magalu']
    },
    dedup: { ttlHours: 24, maxEntries: 5000 },
    dailyCrons: {}
  };
  const loaded = readJsonSafeSync(SCHEDULES_PATH, {});
  schedulesCache = {
    ...defaults,
    ...loaded,
    nightMode: { ...defaults.nightMode, ...(loaded?.nightMode || {}) },
    antiFlood: { ...defaults.antiFlood, ...(loaded?.antiFlood || {}) },
    intervals: { ...defaults.intervals, ...(loaded?.intervals || {}) },
    rotation: { ...defaults.rotation, ...(loaded?.rotation || {}) },
    dedup: { ...defaults.dedup, ...(loaded?.dedup || {}) },
    dailyCrons: { ...defaults.dailyCrons, ...(loaded?.dailyCrons || {}) }
  };
  return schedulesCache;
}

function isNightModeEnabled(env = process.env) {
  // Unifica variáveis legadas (NIGHT_MODE / DISABLE_NIGHT_MODE) e atual (ENABLE_NIGHT_MODE)
  if (env.DISABLE_NIGHT_MODE === 'true' && env.ENABLE_NIGHT_MODE !== 'true' && env.NIGHT_MODE !== 'true') {
    return false;
  }
  if (env.ENABLE_NIGHT_MODE === 'true' || env.NIGHT_MODE === 'true') {
    return true;
  }
  if (env.ENABLE_NIGHT_MODE === 'false' || env.NIGHT_MODE === 'false') {
    return false;
  }
  return Boolean(loadSchedulesConfig().nightMode.enabled);
}

function parseHHMM(str, fallbackMinutes) {
  const m = String(str || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallbackMinutes;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMinutes;
  return h * 60 + min;
}

function getEffectiveTimezone(env = process.env) {
  const explicit = String(env.BOT_TIMEZONE || '').trim();
  if (explicit) return explicit;
  const envTz = String(env.TZ || '').trim();
  if (envTz && !/^(?:etc\/utc|utc|gmt|etc\/gmt)$/i.test(envTz)) return envTz;
  return loadSchedulesConfig().timezone || 'America/Sao_Paulo';
}

function isWithinQuietHours(nowDate = new Date(), env = process.env) {
  if (!isNightModeEnabled(env)) return false;
  const cfg = loadSchedulesConfig();
  const tz = getEffectiveTimezone(env);
  const startStr = env.NIGHT_MODE_START || cfg.nightMode.start || '23:30';
  const endStr = env.NIGHT_MODE_END || cfg.nightMode.end || '07:30';
  const startMin = parseHHMM(startStr, 23 * 60 + 30);
  const endMin = parseHHMM(endStr, 7 * 60 + 30);

  try {
    const spTimeStr = nowDate.toLocaleTimeString('pt-BR', { timeZone: tz, hour12: false });
    const [hour, minute] = spTimeStr.split(':').map(Number);
    const currentMin = (hour % 24) * 60 + minute;
    if (startMin > endMin) {
      // Atravessa a meia-noite (ex.: 23:30 -> 07:30)
      return currentMin >= startMin || currentMin < endMin;
    }
    return currentMin >= startMin && currentMin < endMin;
  } catch (_) {
    return false;
  }
}

function getAntiFloodConfig(env = process.env) {
  const base = loadSchedulesConfig().antiFlood;
  const num = (k, def) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v > 0 ? v : def;
  };
  const legacyDelay = num('ANTI_FLOOD_DELAY_SECONDS', 0);
  const minSec = num('ANTI_FLOOD_MIN_SECONDS', legacyDelay > 0 ? legacyDelay : base.minDelaySeconds);
  const maxSec = Math.max(minSec, num('ANTI_FLOOD_MAX_SECONDS', legacyDelay > 0 ? Math.round(legacyDelay * 1.8) : base.maxDelaySeconds));
  return {
    minDelayMs: minSec * 1000,
    maxDelayMs: maxSec * 1000,
    maxMessagesPerHour: num('MAX_MESSAGES_PER_HOUR', base.maxMessagesPerHour),
    maxBatchCount: num('MAX_BATCH_COUNT', base.maxBatchCount),
    maxQueueDay: num('MAX_QUEUE_DAY', base.maxQueueDay),
    maxQueueNight: num('MAX_QUEUE_NIGHT', base.maxQueueNight),
    maxRetries: num('QUEUE_MAX_RETRIES', base.maxRetries)
  };
}

function getAwinMerchants() {
  return loadStoresConfig().awinMerchants || [];
}

function getPechinchouStoreSlugs() {
  const cfg = loadStoresConfig();
  const fromMerchants = (cfg.awinMerchants || [])
    .filter(m => m.enabled !== false && m.pechinchouSlug)
    .map(m => ({ name: m.name, slug: m.pechinchouSlug }));
  const extras = cfg.pechinchouExtraSlugs || [];
  const seen = new Set();
  const all = [];
  for (const s of [...extras, ...fromMerchants]) {
    if (!seen.has(s.slug)) {
      seen.add(s.slug);
      all.push(s);
    }
  }
  return all;
}

/**
 * Detecta automaticamente grandes datas promocionais do varejo (ex.: 12.12, 11.11, Black Friday)
 * para ativar selos de urgência, priorizar maiores descontos reais e reforçar lojas em guerra de preços.
 * Pode ser forçado via `MEGA_PROMO_MODE=12.12` ou desativado com `MEGA_PROMO_MODE=off`.
 */
function getActivePromoEvent(nowDate = new Date(), env = process.env) {
  const override = String(env.MEGA_PROMO_MODE || '').trim().toLowerCase();
  if (override === 'off' || override === 'false' || override === '0') {
    return { active: false, id: null, tag: '', badge: '', minDiscountBoost: 0 };
  }
  if (override === '12.12' || override === '1212') {
    return { active: true, id: '12.12', tag: '12.12', badge: '🔥 ESPECIAL 12.12', minDiscountBoost: 25 };
  }

  const tz = getEffectiveTimezone(env);
  let day = nowDate.getDate();
  let month = nowDate.getMonth() + 1;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'numeric', day: 'numeric' }).formatToParts(nowDate);
    const mPart = parts.find((p) => p.type === 'month');
    const dPart = parts.find((p) => p.type === 'day');
    if (mPart && dPart) {
      month = Number(mPart.value);
      day = Number(dPart.value);
    }
  } catch (_) {}

  if (month === 12 && day >= 11 && day <= 13) {
    return { active: true, id: '12.12', tag: '12.12', badge: '🔥 ESPECIAL 12.12', minDiscountBoost: 25 };
  }
  if (month === 11 && day >= 10 && day <= 12) {
    return { active: true, id: '11.11', tag: '11.11', badge: '🔥 ESPECIAL 11.11', minDiscountBoost: 25 };
  }
  if (month === 11 && day >= 24 && day <= 30) {
    return { active: true, id: 'black_friday', tag: 'BLACK FRIDAY', badge: '🖤 BLACK FRIDAY', minDiscountBoost: 30 };
  }
  return { active: false, id: null, tag: '', badge: '', minDiscountBoost: 0 };
}

module.exports = {
  loadStoresConfig,
  loadSchedulesConfig,
  getEffectiveTimezone,
  isNightModeEnabled,
  isWithinQuietHours,
  getAntiFloodConfig,
  getAwinMerchants,
  getPechinchouStoreSlugs,
  getActivePromoEvent,
  parseHHMM
};
