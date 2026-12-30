/**
 * @file bot.js — PreçoSmart WhatsApp Bot v3.0 (Hardened 24/7 Production Architecture)
 * @description Serviço autônomo de ofertas via Baileys com:
 *   • Trava exclusiva de sessão (SessionLock fora da pasta session/) com fail-fast
 *   • Fila centralizada anti-ban persistente com jitter aleatório e limite horário (DispatchQueue)
 *   • Deduplicação unificada persistente entre todos os canais (DedupStore)
 *   • Agendamentos recursivos anti-sobreposição e configuração centralizada (config/*.json)
 *   • Reconexão com backoff exponencial + parada limpa em conflito 440
 *   • Graceful shutdown via IPC autenticado com guardian.js
 */
'use strict';

require('./envLoader');

const path             = require('path');
const fs               = require('fs');
const crypto           = require('crypto');
const https            = require('https');
const http             = require('http');
const os               = require('os');
const { execFile }     = require('child_process');
const QRCode           = require('qrcode');
const cron             = require('node-cron');
const express          = require('express');
const axios            = require('axios');
const pino             = require('pino');
const {
  default: makeWASocket,
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  downloadContentFromMessage
} = require('@whiskeysockets/baileys');

const { PRODUCTS, getRandomProduct, getTopDeals, getProductByCategories, getNextMagaluProduct } = require('./catalog');
const { getNextShopeeProduct, getShopeeCatalogCount, getSpecificShopeeDeal, getNextHolidayGiftDeal } = require('./shopeeCatalog');
const {
  isShopeeApiConfigured,
  fetchConversionReport,
  formatShopeeCommissionSummaryText,
  generateShortLink: generateShopeeShortLink,
  lookupShopeeItemByUrl,
  fetchExtraCommissionOffers,
  fetchTopCommissionShops,
  buildLiveShopeeOfferCopy,
  getNextLiveExtraCommissionDeal
} = require('./shopeeApi');
const {
  isMlApiConfigured,
  isMlPkceEnabled,
  getMlRedirectUri,
  getMlNotificationsUrl,
  getMlAuthorizeUrl,
  exchangeMlOAuthCode,
  getMlApiStatus,
  invalidateMlCacheByResource,
  checkMlApprovalAndActivate,
  lookupMlItemByUrl,
  huntAggressiveMlDeals,
  searchMlProductDeals
} = require('./mlApi');
const { shortenLinksInText } = require('./linkShortener');
const {
  buildOfferMessage,
  buildMorningMessage,
  buildWelcomeMessage,
  buildGroupInviteMessage,
  buildDailyEngagementPoll,
  buildFlashRoundAnnouncement,
  buildFlashSaleMessage,
  buildTikTokShowcaseMessage,
  buildTikTokProductMessage
} = require('./formatter');
const { generateDailyInstagramPack } = require('./instagramPack');
const { getAllTikTokProducts, addTikTokProduct, removeTikTokProduct, getNextTikTokProduct } = require('./tiktokCatalog');
const {
  getSpecificTerabyteDeal,
  searchTerabyteCatalog,
  getTerabyteCatalogStats,
  buildTerabyteAffiliateUrl,
  findTerabyteProductByUrl,
  buildTerabyteOfferMessage
} = require('./terabyteCatalog');
const { getAllAlerts, checkMatchingAlerts, countTotalAlerts, initAlerts } = require('./alerts');
const { recordClick, getAnalyticsSummary, initAnalytics } = require('./analytics');
const { fetchCuratedDeals } = require('./crawler');
const { requireApiAuth, securityHeaders, maskSensitiveData, isLocalRequest, extractApiKey, isValidApiKey } = require('./security');
const awinCatalog = require('./awinCatalog');
const {
  getNextAwinDeal,
  getNextBrandDeal,
  getSpecificKabumDeal,
  getSpecificNikeDeal,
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
  getSpecificStanleyDeal,
  getSpecificDecathlonDeal,
  getSpecificVenancioDeal,
  getSpecificPumaDeal,
  getSpecificMizunoDeal,
  getSpecificHavaianasDeal,
  reloadCatalog,
  unmarkRotationItem
} = awinCatalog;
const { syncAwinPromotions } = require('./awinApiSync');
const {
  upgradeToHdImage,
  isSafePublicUrl,
  isSafePublicUrlAsync,
  processMessageText,
  replaceAffiliateTags,
  expandUrl,
  extractProductKeyword,
  extractCanonicalId,
  fetchOgImage,
  isCompetitorUrl
} = require('./mirror');
const { fetchAllGarimpeirosDeals } = require('./garimpeirosCrawler');
const {
  fetchPechinchouDeals,
  fetchAffiliatedStoresDeals,
  fetchLiveAmazonDeals,
  fetchLiveMlDeals
} = require('./pechinchouCrawler');
const { validateOfferBeforeDispatch } = require('./offerValidator');
const { initDatabase, getMongoClient, closeDatabase, createStore } = require('./db');
const { useMongoDBAuthState } = require('./mongoAuth');
const { startHourlyGitSync, stopHourlyGitSync, runGitSync } = require('./autoGitSync');
const rotationState = require('./rotationState');
const dealScore = require('./dealScore');
const SessionLock = require('./sessionLock');
const { LRUCache } = require('./lruCache');
const DispatchQueue = require('./dispatchQueue');
const { defaultDedupStore } = require('./dedupStore');
const { loadSchedulesConfig, getEffectiveTimezone, isWithinQuietHours, getAntiFloodConfig } = require('./configLoader');
const { standardizeWhatsAppImage, extractDiscountFromText, isFlashBugOffer } = require('./imageStandardizer');
const { buildShopeeCategoriesShowcaseMessage, getAllShopeeCategories } = require('./shopeeCategories');
const { searchMultiStoreOffers, formatInstantSearchReply, checkSearchCooldown } = require('./instantSearch');
const { generateTerabyteKitDeal } = require('./kitBuilder');
const { buildVoucherBulletinMessage } = require('./voucherBulletin');
const { generateTerabyteReelsVideo } = require('./terabyteReelsFactory');
const {
  defaultCategoryCoordinator,
  classifyOfferCategory,
  appendSiteVitrineFooter
} = require('./categoryAgents');
const {
  loadLearningMemory,
  isInstagramRateLimited,
  selectNextInstagramMethod,
  buildOrganicCaptionWithMethod,
  recordExecutionSuccess,
  recordTechnicalFailure,
  recordPerformanceFailure,
  buildLearningMemorySummary
} = require('./instagramLearningEngine');
const {
  INSTAGRAM_VIRAL_AGENTS,
  loadAgentsState,
  runInstagramViralPipeline,
  buildViralAgentsStatusReport
} = require('./instagramViralAgents');
const { buildVideoAgentsStatusReport } = require('./videoCommercialAgents');
const { buildFacebookAgentsStatusReport } = require('./facebookGrowthAgents');
const { buildAllSocialAgentsReport } = require('./socialAgentsRegistry');

// ── Coordenação entre processos (Bot WhatsApp ↔ 30 Agentes do Site) ──────────
const SHARED_PECHINCHOU_LOCK = path.resolve(__dirname, '..', 'backend', 'data', '.pechinchou_sync_lock.json');
const BACKEND_BRAND_AGENTS_CACHE = path.resolve(__dirname, '..', 'backend', 'data', 'brand_agents_cache.json');

function acquireSharedCrawlLease(owner = 'whatsapp-bot', ttlMs = 90000) {
  try {
    const now = Date.now();
    if (fs.existsSync(SHARED_PECHINCHOU_LOCK)) {
      const existing = JSON.parse(fs.readFileSync(SHARED_PECHINCHOU_LOCK, 'utf8'));
      if (existing && existing.owner !== owner && Number(existing.expiresAt) > now) {
        return false;
      }
    }
    fs.mkdirSync(path.dirname(SHARED_PECHINCHOU_LOCK), { recursive: true });
    fs.writeFileSync(
      SHARED_PECHINCHOU_LOCK,
      JSON.stringify({ owner, pid: process.pid, acquiredAt: now, expiresAt: now + ttlMs }),
      'utf8'
    );
    return true;
  } catch (_) {
    return true;
  }
}

function releaseSharedCrawlLease(owner = 'whatsapp-bot') {
  try {
    if (!fs.existsSync(SHARED_PECHINCHOU_LOCK)) return;
    const existing = JSON.parse(fs.readFileSync(SHARED_PECHINCHOU_LOCK, 'utf8'));
    if (existing && existing.owner === owner) {
      fs.unlinkSync(SHARED_PECHINCHOU_LOCK);
    }
  } catch (_) {}
}

function readFreshBackendBrandDeals(maxAgeMs = 25 * 60 * 1000, maxItems = 2) {
  try {
    if (!fs.existsSync(BACKEND_BRAND_AGENTS_CACHE)) return [];
    const raw = JSON.parse(fs.readFileSync(BACKEND_BRAND_AGENTS_CACHE, 'utf8'));
    const sweepMs = Date.parse(raw?.lastSweepAt || '');
    if (!Number.isFinite(sweepMs) || Date.now() - sweepMs > maxAgeMs) return [];
    const pool = [];
    for (const ag of Object.values(raw?.agents || {})) {
      for (const it of (Array.isArray(ag?.liveItems) ? ag.liveItems : [])) {
        if (!it || !it.title || !it.affiliateUrl || !it.price) continue;
        // Só reaproveita ofertas realmente fortes (>= 25% OFF ou com cupom ativo)
        if ((Number(it.discountPercent) || 0) < 25 && !it.couponCode) continue;
        pool.push(it);
      }
    }
    pool.sort((a, b) => (Number(b.discountPercent) || 0) - (Number(a.discountPercent) || 0));
    return pool.slice(0, maxItems);
  } catch (_) {
    return [];
  }
}

let sharp = null;
try {
  sharp = require('sharp');
  sharp.cache(false);
  sharp.concurrency(1);
} catch (e) {
  console.warn('[WARN] sharp não disponível para processamento de imagem:', e.message);
}

// ── Configurações Principais ─────────────────────────────────────────────────
const PORT              = Number(process.env.SERVER_PORT || process.env.PORT || 3002);
const TARGET_GROUP      = process.env.WA_GROUP_NAME || 'PreçoSmart | Ofertas & Achadinhos 🔥';
const SESSION_DIR       = process.env.RENDER_DISK_MOUNT_PATH
                            ? path.join(process.env.RENDER_DISK_MOUNT_PATH)
                            : path.join(__dirname, 'session');
const LOCK_PATH         = process.env.SESSION_LOCK_PATH || SessionLock.DEFAULT_LOCK_PATH;
const GROUP_INVITE_CODE = process.env.WA_GROUP_INVITE_CODE || 'Lo3ONNfAXVh5cEe2Pg6gM7';
const MAX_LOG_ENTRIES   = 150;
const FALLBACK_WA_VERSION = [2, 3000, 1015901307];

// ── Estado Global & Caches Limitados (Zero Memory Leak) ──────────────────────
let globalSessionLock     = null;
let httpServer            = null;
let isShuttingDown        = false;
let isAutoPilotActive     = process.env.AUTO_PILOT_ENABLED !== 'false';
let waSocket              = null;
let qrCodeDataUrl         = null;
let qrOneTimeToken        = null;
let isConnected           = false;
let groupJid              = null;
let instagramWebhookUrl   = process.env.INSTAGRAM_WEBHOOK_URL || null;

const messageLog          = [];
const messageStore        = new LRUCache({ maxSize: 1000, ttlMs: 24 * 60 * 60 * 1000 });
const groupMetadataCache  = new LRUCache({ maxSize: 200,  ttlMs: 15 * 60 * 1000 });
const mediaCache          = new LRUCache({ maxSize: 50,   ttlMs: 6 * 60 * 60 * 1000 });
const botRequestCounts    = new LRUCache({ maxSize: 1000, ttlMs: 5 * 60 * 1000 });
const processedCommandIds = new LRUCache({ maxSize: 200,  ttlMs: 2 * 60 * 1000 });

let reconnectTimer        = null;
let reconnectAttempts     = 0;
let groupsSynced          = false;
let initialDispatchDone   = false;
let initialPechinchouDone = false;
let cronJobsInitialized   = false;
const scheduledCronTasks  = [];

// Timers recursivos anti-sobreposição
let rotationLoopTimer     = null;
let rotationInFlight      = false;
let pechinchouLoopTimer   = null;
let pechinchouInFlight    = false;
let awinSyncLoopTimer     = null;
let awinSyncInFlight      = false;
let keepAliveTimer        = null;

const SOURCE_INVITE_CODES = process.env.SOURCE_INVITE_CODES
  ? process.env.SOURCE_INVITE_CODES.split(',').map((s) => s.trim()).filter(Boolean)
  : [];
let sourceGroupJids = (process.env.SOURCE_GROUP_JIDS || '120363400174291332@g.us,120363401387826946@g.us')
  .split(/[,;\s]+/)
  .map((s) => s.trim())
  .filter(Boolean);

// ── Logging & Alertas Administrativos ────────────────────────────────────────
function logEntry(type, text) {
  const safeText = maskSensitiveData(String(text || ''));
  const entry = { time: new Date().toISOString(), type: String(type || 'INFO'), text: safeText };
  messageLog.unshift(entry);
  if (messageLog.length > MAX_LOG_ENTRIES) messageLog.pop();
  console.log(`[${entry.type}] ${entry.text}`);
  try {
    const t = entry.type;
    if (t === 'CONNECTED') globalThis.__connectedAt = Date.now();
    else if (t === 'DISCONNECTED') globalThis.__connectedAt = 0;
  } catch (_) {}
}

async function notifyAdmin(type, msg) {
  logEntry('ADMIN_NOTIFY', `[${type}] ${msg}`);
  const webhook = (process.env.ADMIN_ALERT_WEBHOOK_URL || '').trim();
  if (!webhook || !isSafePublicUrl(webhook)) return;
  try {
    await axios.post(webhook, {
      app: 'precosmart-bot',
      type,
      message: maskSensitiveData(String(msg || '')),
      pid: process.pid,
      timestamp: new Date().toISOString()
    }, { timeout: 5000 });
  } catch (err) {
    console.warn('[ADMIN_NOTIFY] Falha ao enviar webhook de alerta:', err.message);
  }
}

// Contador diário real de ofertas entregues por loja (para relatório das 21h30 e /resumo)
let dailyStoreStats = { date: '', total: 0, byStore: {} };

function getTodayDateKey() {
  try {
    return new Date().toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'America/Sao_Paulo' });
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

function recordDailyStoreDelivery(storeName) {
  const today = getTodayDateKey();
  if (dailyStoreStats.date !== today) {
    dailyStoreStats = { date: today, total: 0, byStore: {} };
  }
  const key = String(storeName || 'Outros').trim() || 'Outros';
  dailyStoreStats.total += 1;
  dailyStoreStats.byStore[key] = (dailyStoreStats.byStore[key] || 0) + 1;
}

function buildDailyOwnerReportText() {
  const today = getTodayDateKey();
  const stats = dailyStoreStats.date === today ? dailyStoreStats : { date: today, total: 0, byStore: {} };
  const storeRows = Object.entries(stats.byStore)
    .sort((a, b) => b[1] - a[1])
    .map(([store, count]) => `  • ${store}: *${count}*`)
    .join('\n') || '  • Nenhum disparo registrado ainda hoje';
  const teraSt = getTerabyteCatalogStats();
  const mlSt = getMlApiStatus();
  const antiFlood = getAntiFloodConfig(process.env);
  return (
    `📊 *RESUMO DIÁRIO DE OPERAÇÃO — PREÇOSMART (${today})*\n\n` +
    `✅ *Ofertas entregues hoje:* *${stats.total}*\n` +
    `${storeRows}\n\n` +
    `⚙️ *Saúde do Bot:*\n` +
    `  • Fila atual: ${dispatchQueue.length} | Limite: ${antiFlood.maxMessagesPerHour}/h\n` +
    `  • Modo Noturno: ${isWithinQuietHours(new Date(), process.env) ? '🌙 Ativo agora' : '☀️ Janela ativa (pausa 23:30–07:30)'}\n` +
    `  • Imagens 800×800 + Selo % OFF: ✅ Ativo\n` +
    `  • TerabyteShop: ${teraSt.totalProducts} links (cursor #${teraSt.cursor + 1})\n` +
    `  • Shopee Categorias (3%): ${getAllShopeeCategories().length} departamentos ativos\n` +
    `  • Mercado Livre API: ${mlSt.hasClientToken || mlSt.userTokenValid ? '✅ Ativa' : '⏳ Aguardando token'}`
  );
}

async function sendOwnerPrivateMessage(text) {
  if (!isConnected || !waSocket || typeof waSocket.sendMessage !== 'function') return false;
  const rawOwners = process.env.OWNER_NUMBER || '';
  const firstOwner = rawOwners.split(/[,;\s]+/).map((n) => n.replace(/[^0-9]/g, '')).filter((n) => n.length >= 10)[0];
  if (!firstOwner) return false;
  try {
    await waSocket.sendMessage(`${firstOwner}@s.whatsapp.net`, { text });
    return true;
  } catch (err) {
    logEntry('WARN', `Falha ao enviar aviso privado ao administrador: ${err.message}`);
    return false;
  }
}

function getTargetJids() {
  const envJids = (process.env.WA_GROUP_JID || '').split(',').map((x) => x.trim()).filter(Boolean);
  return envJids.length > 0 ? envJids : (groupJid ? [groupJid] : []);
}

function isNightQuietHours() {
  return isWithinQuietHours(new Date(), process.env);
}

function clampBatchCount(raw, defaultVal = 1) {
  const maxBatch = getAntiFloodConfig().maxBatchCount || 10;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return Math.min(defaultVal, maxBatch);
  return Math.min(parsed, maxBatch);
}

// ── Validação Rigorosa de Imagens (Content-Type + Magic Bytes + Anti-SSRF) ──
function isValidImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return true;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return true;
  // GIF: GIF8
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return true;
  // AVIF / HEIC: ....ftyp
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  return false;
}

async function prepareWhatsAppImage(source, imgOptions = {}) {
  if (!source) return null;
  try {
    let buf = null;
    if (Buffer.isBuffer(source)) {
      buf = source;
    } else if (typeof source === 'string' && /^https?:\/\//i.test(source)) {
      if (!(await isSafePublicUrlAsync(source))) {
        logEntry('WARN', `URL de imagem bloqueada por validação anti-SSRF: ${source.substring(0, 80)}`);
        return null;
      }
      const res = await axios.get(source, {
        responseType: 'arraybuffer',
        maxContentLength: 8 * 1024 * 1024,
        maxRedirects: 3,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
        },
        timeout: 9000
      });
      const finalUrl = res.request?.res?.responseUrl || source;
      if (finalUrl !== source && !(await isSafePublicUrlAsync(finalUrl))) {
        logEntry('WARN', `Redirect de imagem bloqueado por anti-SSRF: ${finalUrl.substring(0, 80)}`);
        return null;
      }
      if (finalUrl.includes('img-not-available') || finalUrl.includes('O@2x.gif')) {
        logEntry('WARN', `Imagem descartada por ser placeholder de erro: ${finalUrl}`);
        return null;
      }
      const contentType = String(res.headers['content-type'] || '').toLowerCase();
      if (contentType && !contentType.startsWith('image/') && !contentType.includes('octet-stream')) {
        logEntry('WARN', `Imagem descartada por Content-Type inválido (${contentType}): ${source.substring(0, 80)}`);
        return null;
      }
      if (res.status === 200 && res.data && res.data.length > 0) {
        buf = Buffer.from(res.data);
      }
    }

    if (!buf || buf.length < 3000) {
      if (buf && buf.length > 0) logEntry('WARN', `Imagem descartada por tamanho minúsculo (${buf.length}b)`);
      return null;
    }
    if (!isValidImageBuffer(buf)) {
      logEntry('WARN', 'Imagem descartada: bytes iniciais não correspondem a formato de imagem válido (possível HTML/Cloudflare).');
      return null;
    }

    const standardized = await standardizeWhatsAppImage(buf, imgOptions);
    if (!standardized) {
      logEntry('WARN', 'Imagem descartada pela padronização visual (dimensões minúsculas ou banner extremo).');
      return null;
    }
    return standardized;
  } catch (err) {
    logEntry('WARN', `Falha ao processar imagem para WhatsApp: ${err.message}`);
    return null;
  }
}

// ── Entrega Real de um Item da Fila Anti-Ban ─────────────────────────────────
async function executeQueuedDelivery(item) {
  if (!isConnected || !waSocket || typeof waSocket.sendMessage !== 'function') {
    return { delivered: 0, reason: 'disconnected' };
  }

  // 0. Entrega especial de Enquete Interativa Nativa do WhatsApp (Baileys poll)
  if (item.type === 'poll' && item.poll && item.poll.name && Array.isArray(item.poll.values) && item.poll.values.length >= 2) {
    const jidsToSend = getTargetJids().filter((j) => j.endsWith('@g.us'));
    if (jidsToSend.length === 0) return { delivered: 0, reason: 'no_target_group' };
    let deliveredCount = 0;
    for (const targetJid of jidsToSend) {
      try {
        const sent = await waSocket.sendMessage(targetJid, {
          poll: {
            name: String(item.poll.name),
            values: item.poll.values.map(String),
            selectableCount: Number(item.poll.selectableCount) || 1
          }
        });
        if (sent?.key?.id && sent?.message) messageStore.set(sent.key.id, sent);
        deliveredCount++;
      } catch (pollErr) {
        logEntry('WARN', `Falha ao enviar enquete nativa (${pollErr.message}), enviando em texto.`);
        try {
          const fallbackTxt = `📊 *${item.poll.name}*\n\n${item.poll.values.map((v, i) => `${i + 1}. ${v}`).join('\n')}`;
          await waSocket.sendMessage(targetJid, { text: fallbackTxt });
          deliveredCount++;
        } catch (_) {}
      }
    }
    if (deliveredCount > 0) {
      globalThis.__lastDispatchAt = Date.now();
      logEntry('SENT', `[${item.source || 'POLL'}] Enquete interativa entregue em ${deliveredCount} grupo(s): ${item.poll.name}`);
    }
    return { delivered: deliveredCount, reason: deliveredCount > 0 ? 'ok' : 'send_failed' };
  }

  // 1. Normaliza texto ANTES de qualquer checagem (corrige bug deal.caption sem deal.text)
  const rawText = String(item.text || item.caption || '').trim();
  if (!rawText) {
    logEntry('QUEUE', '⚠️ Oferta descartada: texto vazio.');
    return { delivered: 0, skipped: true, reason: 'empty_text' };
  }

  // 2. Salvaguarda universal contra links de grupos/canais concorrentes (libera o próprio convite VIP somente quando explicitamente marcado)
  let competitorCheckText = rawText;
  if (item.allowOwnInvite && GROUP_INVITE_CODE) {
    competitorCheckText = rawText.replace(new RegExp(`(?:https?://)?chat\\.whatsapp\\.com/${GROUP_INVITE_CODE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\s]*`, 'gi'), '');
  }
  if (isCompetitorUrl(competitorCheckText)) {
    logEntry('WARN', 'Bloqueado disparo de oferta com link de grupo/canal concorrente residual na fila!');
    return { delivered: 0, skipped: true, reason: 'competitor_url' };
  }

  // 2.5 Portão de Qualidade Pré-Envio (validação de schema: preço, afiliado, idioma e artefatos)
  const qualityCheck = validateOfferBeforeDispatch({ ...item, text: rawText });
  if (!qualityCheck.valid) {
    logEntry('QUALITY_GATE', `🛑 Oferta bloqueada antes do envio (${qualityCheck.reason}): ${item.title || 'Sem título'}`);
    if (item._rotationMeta) {
      unmarkRotationItem(item._rotationMeta).catch(() => {});
    }
    return { delivered: 0, skipped: true, reason: `quality_gate:${qualityCheck.reason}` };
  }

  // 3. Resolução inteligente de alvos (Grupo VIP Principal + 1 Agente de Categoria correspondente, sem conflito)
  const urlsInText = rawText.match(/(https?:\/\/[^\s]+)/g) || [];
  const extractedIds = urlsInText.map(extractCanonicalId).filter(Boolean);
  const canonicalIds = [...new Set([...(item.canonicalIds || []), ...extractedIds])];
  const keyword = item.keyword || item.title || extractProductKeyword(rawText);

  const mainJids = getTargetJids().filter((j) => j.endsWith('@g.us'));
  const routing = defaultCategoryCoordinator.resolveDeliveryTargets(item, mainJids);
  if (routing.targets.length === 0) {
    if (routing.skippedTargets.length > 0) {
      logEntry('QUEUE', `⏳ Grupos alvo em cooldown/teto por hora (${routing.skippedTargets.map((s) => s.reason).join(', ')}).`);
      return { delivered: 0, skipped: true, reason: 'group_rate_limited' };
    }
    logEntry('WARN', 'Nenhum grupo VIP @g.us configurado para envio.');
    return { delivered: 0, reason: 'no_target_group' };
  }

  // Filtra deduplicação de forma independente por grupo destino (evita bloqueio cruzado entre Principal e Categoria)
  const eligibleTargets = [];
  for (const target of routing.targets) {
    if (!item.skipDedup) {
      const isDupForGroup = defaultDedupStore.isDuplicate({ canonicalIds, keyword, rawText, scope: target.jid })
        || (target.role === 'main' && defaultDedupStore.isDuplicate({ canonicalIds, keyword, rawText }));
      if (isDupForGroup) {
        continue;
      }
    }
    eligibleTargets.push(target);
  }

  if (eligibleTargets.length === 0) {
    logEntry('SKIP', `Deduplicação unificada: oferta já postada recentemente nos grupos alvo [${keyword || 'Produto'}]`);
    return { delivered: 0, skipped: true, reason: 'duplicate' };
  }

  // 4. Preparação de mídia HD padronizada (800×800 + selo % OFF + MENOR PREÇO + marca PreçoSmart)
  const detectedDiscount = item.discountPercent ?? extractDiscountFromText(rawText);
  const flashBug = isFlashBugOffer({
    discountPercent: detectedDiscount,
    text: rawText,
    isAllTimeLow: Boolean(item.isAllTimeLow)
  });
  const imgOpts = { discountPercent: detectedDiscount, isFlashBug: flashBug };
  let imgPayload = null;
  if (item.skipStandardizeImage && Buffer.isBuffer(item.buffer) && item.type !== 'video') {
    imgPayload = item.buffer;
  } else if (item.buffer && item.type !== 'video') {
    imgPayload = await prepareWhatsAppImage(item.buffer, imgOpts);
  } else if (item.imageUrl) {
    const hdUrl = upgradeToHdImage(item.imageUrl) || item.imageUrl;
    imgPayload = await prepareWhatsAppImage(hdUrl, imgOpts);
  }

  if (!imgPayload && item.type !== 'video' && urlsInText.length > 0) {
    try {
      const ogImg = await fetchOgImage(urlsInText[0]);
      if (ogImg) {
        const hdOgImg = upgradeToHdImage(ogImg) || ogImg;
        imgPayload = await prepareWhatsAppImage(hdOgImg, imgOpts);
        if (imgPayload) {
          logEntry('IMG', `Foto oficial HD extraída via OG: ${hdOgImg.substring(0, 65)}...`);
        }
      }
    } catch (_) {}
  }

  // 5. Encurtamento de links + link oficial da Vitrine Web (sem alterar links de afiliado) e envio serializado anti-conflito
  const shortenedText = await shortenLinksInText(rawText);
  const finalText = item.skipSiteFooter ? shortenedText : appendSiteVitrineFooter(shortenedText);
  const interGroupDelayMs = Math.max(1500, Number(defaultCategoryCoordinator.getConfig().limits?.interGroupDelayMs) || 4500);
  let deliveredCount = 0;
  const deliveredLabels = [];

  for (let tIdx = 0; tIdx < eligibleTargets.length; tIdx++) {
    const target = eligibleTargets[tIdx];
    const targetJid = target.jid;
    if (tIdx > 0) {
      await new Promise((r) => setTimeout(r, interGroupDelayMs));
    }
    try {
      let sentMsg = null;
      if (item.type === 'video' && item.buffer) {
        sentMsg = await waSocket.sendMessage(targetJid, { video: item.buffer, caption: finalText, mimetype: 'video/mp4' });
      } else if (item.type === 'video' && item.videoUrl) {
        sentMsg = await waSocket.sendMessage(targetJid, { video: { url: item.videoUrl }, caption: finalText, mimetype: 'video/mp4' });
      } else if (imgPayload) {
        sentMsg = await waSocket.sendMessage(targetJid, { image: imgPayload, mimetype: 'image/jpeg', caption: finalText });
      } else {
        sentMsg = await waSocket.sendMessage(targetJid, { text: finalText });
      }
      if (sentMsg?.key?.id && sentMsg?.message) {
        messageStore.set(sentMsg.key.id, sentMsg);
      }
      deliveredCount++;
      deliveredLabels.push(`${target.agentCode}(${target.label})`);
      defaultCategoryCoordinator.recordGroupDelivery(targetJid, item.title || keyword || 'Oferta');
      if (!item.skipDedup) {
        defaultDedupStore.recordSent({ canonicalIds, keyword, rawText, scope: targetJid });
        if (target.role === 'main') {
          defaultDedupStore.recordSent({ canonicalIds, keyword, rawText });
        }
      }
    } catch (sendErr) {
      logEntry('WARN', `Falha ao enviar mídia no grupo ${target.label} (${targetJid}), tentando texto: ${sendErr.message}`);
      try {
        const fallbackMsg = await waSocket.sendMessage(targetJid, { text: finalText });
        if (fallbackMsg?.key?.id && fallbackMsg?.message) {
          messageStore.set(fallbackMsg.key.id, fallbackMsg);
        }
        deliveredCount++;
        deliveredLabels.push(`${target.agentCode}(${target.label})`);
        defaultCategoryCoordinator.recordGroupDelivery(targetJid, item.title || keyword || 'Oferta');
        if (!item.skipDedup) {
          defaultDedupStore.recordSent({ canonicalIds, keyword, rawText, scope: targetJid });
          if (target.role === 'main') {
            defaultDedupStore.recordSent({ canonicalIds, keyword, rawText });
          }
        }
      } catch (textErr) {
        logEntry('ERROR', `Falha definitiva ao enviar para ${target.label} (${targetJid}): ${textErr.message}`);
      }
    }
  }

  // 6. Registra telemetria após entrega real confirmada!
  if (deliveredCount > 0) {
    globalThis.__lastDispatchAt = Date.now();
    recordDailyStoreDelivery(item.store || item.source || 'Outros');
    logEntry('SENT', `[${item.source || 'QUEUE'}] Entregue via [${deliveredLabels.join(' + ')}]: ${item.title || keyword || 'Oferta'} | Fila restante: ${dispatchQueue.length}`);

    try {
      const matchedAlerts = checkMatchingAlerts(finalText);
      for (const m of matchedAlerts) {
        logEntry('ALERT_MATCH', `Alerta "${m.query}" acionado no radar (privado desativado por privacidade)`);
      }
    } catch (alertErr) {
      logEntry('WARN', 'Falha ao verificar alertas: ' + alertErr.message);
    }
  }

  return { delivered: deliveredCount, reason: deliveredCount > 0 ? 'ok' : 'send_failed' };
}

// Instância única da Fila Centralizada Anti-Ban
const dispatchQueue = new DispatchQueue({
  getConfig: () => getAntiFloodConfig(process.env),
  isConnected: () => Boolean(isConnected && waSocket),
  isPaused: () => !isAutoPilotActive,
  isNightQuietHours: () => isNightQuietHours(),
  sendFn: executeQueuedDelivery,
  onPermanentFailure: (item) => {
    if (item && item._rotationMeta) {
      unmarkRotationItem(item._rotationMeta).catch(() => {});
    }
  },
  log: logEntry
});

/**
 * Enfileira produto estruturado (catalog.js / shopeeCatalog.js) na fila anti-ban.
 * Sem marcação fantasma (anti-ban).
 */
function enqueueProductOffer(product, caption, options = {}) {
  if (!product || !caption) return { accepted: false, reason: 'invalid_product' };
  const canonicalIds = [];
  if (product.id) canonicalIds.push(String(product.id));
  if (product.directUrl) {
    const cid = extractCanonicalId(product.directUrl);
    if (cid) canonicalIds.push(cid);
  }
  return dispatchQueue.enqueue({
    type: product.videoUrl ? 'video' : (product.imageUrl ? 'image' : 'text'),
    videoUrl: product.videoUrl || null,
    imageUrl: product.imageUrl || null,
    text: caption,
    title: product.title || '',
    store: product.storeLabel || product.quotes?.[0]?.store || 'PreçoSmart',
    url: product.directAffiliateUrl || product.quotes?.[0]?.url || '',
    canonicalIds,
    keyword: product.title || '',
    source: options.source || 'catalog',
    force: Boolean(options.force),
    skipDedup: Boolean(options.skipDedup)
  }, { priority: Boolean(options.priority), bypassLimit: Boolean(options.bypassLimit) });
}

// ── Teste de 30 minutos: Especial de Natal & Amigo Secreto até R$ 50 ────────
const HOLIDAY_TEST_TOTAL = 6;
const HOLIDAY_TEST_INTERVAL_MS = 5 * 60 * 1000;
let holidayTestTimer = null;
let holidayTestInProgress = false;
let holidayTestState = {
  active: false,
  dispatchedCount: 0,
  totalToDispatch: HOLIDAY_TEST_TOTAL,
  intervalMinutes: 5,
  startTime: null,
  nextDispatchAt: null,
  dispatchedProducts: [],
  lastError: null
};

async function sendHolidayGiftDeal(source = 'MANUAL') {
  const deal = await getNextHolidayGiftDeal();
  if (!deal) throw new Error('Nenhum produto de presente encontrado no catálogo.');
  if (!isConnected || !waSocket) throw new Error('WhatsApp desconectado no momento.');

  const enqueued = dispatchQueue.enqueue({
    type: deal.imageUrl ? 'image' : 'text',
    imageUrl: deal.imageUrl,
    text: deal.text,
    title: deal.title,
    store: deal.store || 'Shopee Oficial',
    url: deal.url,
    canonicalIds: deal.rawUrl ? [extractCanonicalId(deal.rawUrl)].filter(Boolean) : [],
    keyword: deal.title,
    source: `NATAL:${source}`,
    force: source !== 'CRON-18h'
  }, { priority: true, bypassLimit: true });

  if (!enqueued.accepted) throw new Error(`Falha ao enfileirar oferta de Natal (${enqueued.reason})`);
  logEntry('NATAL', `🎁 [${source}] Especial de Natal enfileirado: ${deal.title} (${deal.price || 'N/A'})`);
  return deal;
}

async function executeHolidayTestTick() {
  if (!holidayTestState.active || holidayTestInProgress || isShuttingDown) return;

  if (!isConnected || !waSocket) {
    logEntry('WARN', `[Teste 30 min] WhatsApp reconectando. Retentando em 15s (${holidayTestState.dispatchedCount + 1}/${HOLIDAY_TEST_TOTAL})...`);
    holidayTestTimer = setTimeout(executeHolidayTestTick, 15000);
    return;
  }

  holidayTestInProgress = true;
  try {
    const currentStep = holidayTestState.dispatchedCount + 1;
    const deal = await sendHolidayGiftDeal(`TESTE-30MIN #${currentStep}/${HOLIDAY_TEST_TOTAL}`);
    holidayTestState.dispatchedCount++;
    holidayTestState.dispatchedProducts.push({
      step: currentStep,
      time: new Date().toISOString(),
      title: deal.title,
      price: deal.price,
      url: deal.url
    });

    if (holidayTestState.dispatchedCount >= HOLIDAY_TEST_TOTAL) {
      holidayTestState.active = false;
      holidayTestState.nextDispatchAt = null;
      if (holidayTestTimer) { clearTimeout(holidayTestTimer); holidayTestTimer = null; }
      logEntry('NATAL_TEST', '🎉 Teste de 30 minutos concluído com sucesso! 6 produtos enfileirados.');
    } else {
      holidayTestState.nextDispatchAt = new Date(Date.now() + HOLIDAY_TEST_INTERVAL_MS).toISOString();
      if (holidayTestTimer) clearTimeout(holidayTestTimer);
      holidayTestTimer = setTimeout(executeHolidayTestTick, HOLIDAY_TEST_INTERVAL_MS);
    }
  } catch (err) {
    holidayTestState.lastError = err.message;
    logEntry('ERROR', `[Teste 30 min] Erro no disparo: ${err.message}. Retentando em 20s...`);
    if (holidayTestState.active && holidayTestState.dispatchedCount < HOLIDAY_TEST_TOTAL) {
      holidayTestTimer = setTimeout(executeHolidayTestTick, 20000);
    }
  } finally {
    holidayTestInProgress = false;
  }
}

function startHoliday30MinTest() {
  if (holidayTestTimer) { clearTimeout(holidayTestTimer); holidayTestTimer = null; }
  holidayTestState = {
    active: true,
    dispatchedCount: 0,
    totalToDispatch: HOLIDAY_TEST_TOTAL,
    intervalMinutes: 5,
    startTime: new Date().toISOString(),
    nextDispatchAt: new Date(Date.now() + 5000).toISOString(),
    dispatchedProducts: [],
    lastError: null
  };
  logEntry('NATAL_TEST', '🚀 Teste de 30 minutos iniciado: 6 presentes a cada 5 minutos.');
  holidayTestTimer = setTimeout(executeHolidayTestTick, 5000);
  return holidayTestState;
}

// ── Express App & Segurança (CORS Restrito + Headers + Rate Limit) ───────────
const dashboardHtml = fs.readFileSync(path.join(__dirname, 'dashboard', 'index.html'), 'utf8');
const app = express();
app.set('trust proxy', 1);

function getAllowedCorsOrigins() {
  const defaults = [
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
    'capacitor://localhost',
    'https://localhost',
    'http://localhost'
  ];
  const extra = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (process.env.RENDER_EXTERNAL_URL) {
    extra.push(process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, ''));
  }
  return new Set([...defaults, ...extra]);
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    const allowed = getAllowedCorsOrigins();
    if (allowed.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
      res.header('Access-Control-Allow-Origin', origin);
      res.header('Vary', 'Origin');
    }
  }
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-api-key');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

app.use(securityHeaders);

// Rate Limiting Anti-DoS (com LRUCache limitado em memória)
app.use((req, res, next) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxPerWindow = 120;

  let record = botRequestCounts.get(ip);
  if (!record || now > record.resetTime) {
    record = { count: 0, resetTime: now + windowMs };
  }
  record.count++;
  botRequestCounts.set(ip, record);

  if (record.count > maxPerWindow) {
    return res.status(429).json({ error: 'Limite de requisições excedido. Aguarde 1 minuto.' });
  }
  next();
});

app.use(express.json({ limit: '1mb' }));

// Bloqueia varreduras automatizadas de vulnerabilidades (.env, .git, wp-admin, *.php, *.sql)
app.use((req, res, next) => {
  const p = String(req.path || '').toLowerCase();
  if (/(?:^\/\.|wp-admin|wp-login|phpmyadmin|xmlrpc|\.php$|\.sql$|\.bak$|\.env)/i.test(p)) {
    return res.status(404).end();
  }
  next();
});

app.use(express.static(path.join(__dirname, 'dashboard'), { index: false }));

app.get('/media/:id.jpg', (req, res) => {
  const item = mediaCache.get(req.params.id);
  if (!item || !item.buffer) return res.status(404).send('Media not found');
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(item.buffer);
});

app.get('/', (req, res) => {
  // Em produção na nuvem, não expõe o painel administrativo para visitantes sem autenticação
  if (process.env.NODE_ENV === 'production' && !isLocalRequest(req) && !isValidApiKey(extractApiKey(req))) {
    return res.json({ service: 'precosmart-bot', status: 'online' });
  }
  return res.send(dashboardHtml);
});

app.get('/dashboard', requireApiAuth, (req, res) => {
  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Painel do Chefe — PreçoSmart Analytics Pro</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
  <style>
    :root { --bg:#0f172a; --card:#1e293b; --border:#334155; --text:#f8fafc; --muted:#94a3b8; --accent:#6366f1; --green:#10b981; }
    body { font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:var(--bg); margin:0; padding:24px; color:var(--text); }
    .container { max-width:1000px; margin:auto; }
    header { display:flex; align-items:center; justify-content:space-between; margin-bottom:24px; border-bottom:1px solid var(--border); padding-bottom:16px; }
    h1 { font-size:1.6rem; font-weight:700; margin:0; color:#fff; }
    .grid-3 { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:16px; margin-bottom:24px; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:20px; }
    .metric-label { font-size:.85rem; color:var(--muted); text-transform:uppercase; }
    .metric-val { font-size:2.2rem; font-weight:800; color:#fff; margin-top:6px; }
    .metric-sub { font-size:.8rem; color:var(--green); margin-top:4px; }
    .chart-container { position:relative; height:260px; margin-top:16px; }
    table { width:100%; border-collapse:collapse; margin-top:12px; }
    th, td { text-align:left; padding:12px; border-bottom:1px solid var(--border); font-size:.9rem; }
    th { color:var(--muted); font-size:.8rem; text-transform:uppercase; }
    a { color:var(--accent); text-decoration:none; font-weight:600; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>📊 PreçoSmart Analytics Pro</h1>
      <span style="font-size:.85rem;color:var(--green);background:rgba(16,185,129,.15);padding:6px 12px;border-radius:999px;font-weight:600;">● Sistema Operando</span>
    </header>
    <div class="grid-3">
      <div class="card"><div class="metric-label">Cliques Registrados</div><div class="metric-val" id="total-clicks">0</div><div class="metric-sub">▲ Tempo real</div></div>
      <div class="card"><div class="metric-label">Links Únicos Ativos</div><div class="metric-val" id="total-links">0</div><div class="metric-sub">Monitorados com tags</div></div>
      <div class="card"><div class="metric-label">Conversão Estimada</div><div class="metric-val" id="est-conv">--</div><div class="metric-sub">Baseada no DealScore™</div></div>
    </div>
    <div class="card" style="margin-bottom:24px;"><h2 style="font-size:1rem;margin:0;color:#fff;">📈 Volume de Cliques</h2><div class="chart-container"><canvas id="clicksChart"></canvas></div></div>
    <div class="card"><h2 style="font-size:1rem;margin:0 0 8px 0;color:#fff;">🏆 Top Ofertas</h2><div id="table-container">Carregando...</div></div>
  </div>
  <script>
    let chartInstance = null;
    function escapeHtml(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;'); }
    async function loadDashboard() {
      try {
        const res = await fetch('/api/analytics');
        const data = await res.json();
        document.getElementById('total-clicks').innerText = data.totalClicks || 0;
        document.getElementById('total-links').innerText = data.totalLinks || 0;
        document.getElementById('est-conv').innerText = data.totalLinks > 0 ? ((data.totalClicks / data.totalLinks) * 100).toFixed(1) + '%' : '0%';
        const labels = (data.topLinks || []).map(l => (l.title || '').substring(0, 18) + '...');
        const values = (data.topLinks || []).map(l => l.clicks);
        const ctx = document.getElementById('clicksChart').getContext('2d');
        if (chartInstance) chartInstance.destroy();
        chartInstance = new Chart(ctx, {
          type: 'bar',
          data: { labels: labels.length ? labels : ['Sem dados'], datasets: [{ label: 'Cliques', data: values.length ? values : [0], backgroundColor: '#6366f1', borderRadius: 6 }] },
          options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
        });
        if (data.topLinks && data.topLinks.length > 0) {
          let tHtml = '<table><thead><tr><th>Produto</th><th>Loja</th><th>Cliques</th></tr></thead><tbody>';
          data.topLinks.forEach(l => {
            tHtml += '<tr><td><b>' + escapeHtml(l.title) + '</b></td><td>' + escapeHtml(l.store || 'Varejo') + '</td><td>' + Number(l.clicks || 0) + '</td></tr>';
          });
          tHtml += '</tbody></table>';
          document.getElementById('table-container').innerHTML = tHtml;
        } else {
          document.getElementById('table-container').innerHTML = '<p style="color:#94a3b8;padding:12px 0;">Nenhum clique registrado ainda.</p>';
        }
      } catch (_) {}
    }
    loadDashboard();
    setInterval(loadDashboard, 15000);
  </script>
</body>
</html>`;
  res.send(html);
});

// Health-check leve para guardian.js / backup-server.js / Render (não expõe telemetria interna em produção sem auth)
app.get('/api/health', (req, res) => {
  const isAuthedOrLocal = isLocalRequest(req) || isValidApiKey(extractApiKey(req));
  if (process.env.NODE_ENV === 'production' && !isAuthedOrLocal) {
    return res.json({ ok: true, connected: !!isConnected });
  }
  const now = Date.now();
  const lastDispatchAt = globalThis.__lastDispatchAt || 0;
  const connectedAt = globalThis.__connectedAt || 0;
  res.json({
    ok: true,
    pid: process.pid,
    connected: !!isConnected,
    qrReady: !!qrCodeDataUrl && !isConnected,
    uptimeSec: Math.floor(process.uptime()),
    connectedForSec: isConnected && connectedAt ? Math.floor((now - connectedAt) / 1000) : 0,
    lastDispatchAgoSec: lastDispatchAt ? Math.floor((now - lastDispatchAt) / 1000) : null,
    autopilot: !!isAutoPilotActive,
    nightMode: !!isNightQuietHours(),
    queueLength: dispatchQueue.length,
    hourlySentCount: dispatchQueue.getHourlySentCount(now),
    rateLimited: dispatchQueue.getWaitUntilHourlySlotMs(now) > 0,
    categoryAgentsActive: defaultCategoryCoordinator.getStatus(now).activeCategoryAgents,
    rssMb: Math.round(process.memoryUsage().rss / 1048576),
    sessionLocked: globalSessionLock ? globalSessionLock.isOwner : false
  });
});

// Encerramento gracioso autenticado via IPC token do guardian.js (fundamental no Windows!)
app.post('/api/internal/shutdown', (req, res) => {
  const expected = process.env.GUARDIAN_IPC_TOKEN || '';
  const provided = String(req.headers['x-guardian-token'] || '');
  if (!expected || !provided) {
    return res.status(401).json({ error: 'Token IPC ausente ou não configurado.' });
  }
  const bufA = Buffer.from(expected);
  const bufB = Buffer.from(provided);
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return res.status(403).json({ error: 'Token IPC inválido.' });
  }
  res.json({ ok: true, shuttingDown: true, pid: process.pid });
  setTimeout(() => {
    gracefulShutdown('guardian_ipc', 0).catch(() => process.exit(0));
  }, 150);
});

// Status público mínimo (sem expor logs internos, telefone do bot ou JIDs privados)
app.get('/api/status', (req, res) => res.json({
  connected: isConnected,
  groupName: TARGET_GROUP,
  qrReady: !!qrCodeDataUrl && !isConnected,
  uptime: Math.floor(process.uptime()),
  logCount: messageLog.length,
  queueLength: dispatchQueue.length,
  hourlySentCount: dispatchQueue.getHourlySentCount(),
  activeAlerts: countTotalAlerts(),
  nightMode: isNightQuietHours(),
  shopeeCatalogCount: getShopeeCatalogCount(),
  shopeeApiEnabled: isShopeeApiConfigured(),
  mlApiEnabled: isMlApiConfigured(),
  isAutoPilotActive,
  holidayTest: holidayTestState,
  sessionLocked: globalSessionLock ? globalSessionLock.isOwner : false,
  version: '3.0.0'
}));

// Status administrativo completo (protegido por X-API-Key)
app.get('/api/admin-status', requireApiAuth, (req, res) => res.json({
  connected: isConnected,
  botUser: waSocket?.user ? { id: maskSensitiveData(waSocket.user.id || ''), name: waSocket.user.name || '' } : null,
  groupName: TARGET_GROUP,
  groupJid,
  targetJids: getTargetJids(),
  qrReady: !!qrCodeDataUrl && !isConnected,
  uptime: Math.floor(process.uptime()),
  logCount: messageLog.length,
  queueLength: dispatchQueue.length,
  hourlySentCount: dispatchQueue.getHourlySentCount(),
  dedupEntries: defaultDedupStore.size,
  activeAlerts: countTotalAlerts(),
  analytics: getAnalyticsSummary(),
  nightMode: isNightQuietHours(),
  hasInstagramWebhook: !!instagramWebhookUrl,
  shopeeCatalogCount: getShopeeCatalogCount(),
  shopeeApiEnabled: isShopeeApiConfigured(),
  mlApiEnabled: isMlApiConfigured(),
  isAutoPilotActive,
  recentLogs: messageLog.slice(0, 20),
  holidayTest: holidayTestState,
  lastMessage: messageLog[0] || null,
  version: '3.0.0'
}));

app.get('/api/alerts', requireApiAuth, (req, res) => res.json(getAllAlerts()));

app.get('/r/:code', (req, res) => {
  const target = recordClick(req.params.code);
  if (target && isSafePublicUrl(target)) {
    return res.redirect(302, target);
  }
  res.status(404).send('Link de oferta não encontrado ou expirado.');
});

app.get('/api/analytics', requireApiAuth, (req, res) => res.json(getAnalyticsSummary()));

app.get('/api/category-agents', requireApiAuth, (req, res) => {
  res.json({
    ok: true,
    queueLength: dispatchQueue.length,
    hourlySentCount: dispatchQueue.getHourlySentCount(),
    ...defaultCategoryCoordinator.getStatus()
  });
});

app.post('/api/test-categories', requireApiAuth, async (req, res) => {
  try {
    if (!isConnected || !waSocket) {
      return res.status(503).json({ ok: false, error: 'WhatsApp ainda não está conectado.' });
    }
    const summary = await dispatchTestOfferPerCategory();
    return res.json({ ok: true, summary });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/crawler/run', requireApiAuth, async (req, res) => {
  try {
    const deals = await fetchCuratedDeals();
    let count = 0;
    for (const d of deals) {
      const r = dispatchQueue.enqueue({
        type: 'text',
        text: d.rawText,
        title: d.title,
        keyword: d.title,
        source: 'rss_crawler'
      });
      if (r.accepted) count++;
    }
    logEntry('CRAWLER', `Crawler autônomo ativado: ${count} ofertas enfileiradas.`);
    res.json({ ok: true, count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/garimpeiros/run', requireApiAuth, async (req, res) => {
  try {
    const deals = await fetchAllGarimpeirosDeals(4);
    let count = 0;
    for (const d of deals) {
      const r = dispatchQueue.enqueue({
        type: d.imageUrl ? 'image' : 'text',
        imageUrl: d.imageUrl,
        text: d.formattedText,
        canonicalIds: [d.canonicalId, 'garimpo_' + d.id].filter(Boolean),
        title: d.title,
        keyword: d.title,
        source: 'garimpeiros',
        force: true
      });
      if (r.accepted) count++;
    }
    logEntry('GARIMPO', `Garimpeiros Crawler ativado: ${count} ofertas enfileiradas.`);
    res.json({ ok: true, count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/pechinchou/deals', requireApiAuth, async (req, res) => {
  try {
    const limit = clampBatchCount(req.query.limit || 15, 10);
    const deals = await fetchPechinchouDeals(limit);
    res.json({ ok: true, count: deals.length, deals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Disparo manual sob demanda (enfileira com prioridade máxima e respeita validação + dedup)
app.get('/api/post-now', requireApiAuth, async (req, res) => {
  try {
    if (!isConnected || !waSocket) {
      return res.status(503).json({ error: 'WhatsApp conectando, aguarde alguns segundos...' });
    }
    if (getTargetJids().length === 0) {
      return res.status(400).json({ error: 'Nenhum grupo VIP configurado.' });
    }
    const deal = await pickNextMultiCatalogCandidate() || await getNextHolidayGiftDeal();
    if (!deal) return res.status(500).json({ error: 'Nenhuma oferta disponível no momento.' });

    const r = dispatchQueue.enqueue({
      type: deal.imageUrl ? 'image' : 'text',
      imageUrl: deal.imageUrl,
      text: deal.text || deal.formattedText || deal.caption,
      title: deal.title,
      store: deal.store,
      url: deal.url || deal.affiliateUrl,
      canonicalIds: deal.rawUrl ? [extractCanonicalId(deal.rawUrl)].filter(Boolean) : [],
      keyword: deal.title,
      source: 'POST_NOW',
      force: true,
      _rotationMeta: deal._rotationMeta || null
    }, { priority: true, bypassLimit: true });

    res.json({ ok: r.accepted, queued: true, position: r.position, title: deal.title, store: deal.store, url: deal.url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/pechinchou/sync', requireApiAuth, async (req, res) => {
  try {
    const count = await autoUpdatePechinchouDeals({ force: true });
    res.json({ ok: true, message: `Varredura executada. ${count} novas ofertas enfileiradas.`, newCount: count, totalSeen: seenPechinchouIds.size });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/pechinchou/trigger', requireApiAuth, async (req, res) => {
  try {
    const limit = clampBatchCount(req.query?.limit || 1, 1);
    const deals = await fetchAffiliatedStoresDeals(limit);
    let count = 0;
    for (const d of deals) {
      const r = dispatchQueue.enqueue({
        type: d.imageUrl ? 'image' : 'text',
        imageUrl: d.imageUrl,
        text: d.formattedText,
        canonicalIds: d.canonicalId ? [d.canonicalId] : [],
        title: d.title,
        keyword: d.title,
        source: 'pechinchou_trigger',
        force: true
      });
      if (r.accepted) count++;
    }
    logEntry('PECHINCHOU', `Disparo Multi-Lojas ativado: ${count} ofertas enfileiradas na fila anti-ban.`);
    res.json({ ok: true, count, deals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/pechinchou/run', requireApiAuth, async (req, res) => {
  try {
    const limit = clampBatchCount(req.body?.limit || req.query?.limit || 5, 5);
    const deals = await fetchPechinchouDeals(limit);
    let count = 0;
    for (const d of deals) {
      const r = dispatchQueue.enqueue({
        type: d.imageUrl ? 'image' : 'text',
        imageUrl: d.imageUrl,
        text: d.formattedText,
        canonicalIds: d.canonicalId ? [d.canonicalId] : [],
        title: d.title,
        keyword: d.title,
        source: 'pechinchou_run'
      });
      if (r.accepted) count++;
    }
    logEntry('PECHINCHOU', `Radar Pechinchou ativado: ${count} ofertas enfileiradas.`);
    res.json({ ok: true, count, deals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/terabyte/status', requireApiAuth, (req, res) => {
  try {
    res.json({ ok: true, ...getTerabyteCatalogStats() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/terabyte/post-next', requireApiAuth, (req, res) => {
  try {
    const category = String(req.body?.category || req.query?.category || '').trim() || null;
    const query = String(req.body?.query || req.query?.query || '').trim() || null;
    const deal = query
      ? (searchTerabyteCatalog(query, 1)[0] || null)
      : getSpecificTerabyteDeal(category);
    if (!deal || !deal.text) {
      return res.status(404).json({ ok: false, error: 'Nenhuma oferta Terabyte encontrada.' });
    }
    const enq = dispatchQueue.enqueue({
      type: deal.imageUrl ? 'image' : 'text',
      imageUrl: deal.imageUrl || null,
      text: deal.text,
      title: deal.title,
      store: deal.store || 'TerabyteShop',
      url: deal.url,
      canonicalIds: [deal.id, extractCanonicalId(deal.rawUrl)].filter(Boolean),
      keyword: deal.title,
      source: 'API_TERABYTE',
      force: true
    }, { priority: true, bypassLimit: true });
    if (!enq.accepted) {
      return res.status(409).json({ ok: false, reason: enq.reason });
    }
    logEntry('TERABYTE', `Oferta Terabyte enfileirada via API: ${deal.title}`);
    res.json({ ok: true, deal: { id: deal.id, title: deal.title, category: deal.category, price: deal.price, url: deal.url } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/qr', requireApiAuth, (req, res) => {
  if (isConnected)    return res.json({ status: 'connected', qr: null });
  if (!qrCodeDataUrl) return res.json({ status: 'waiting',   qr: null });
  res.json({ status: 'qr_ready', qr: qrCodeDataUrl });
});

app.get('/qr-connect/:token', (req, res) => {
  const provided = String(req.params.token || '');
  if (!qrOneTimeToken || provided.length !== qrOneTimeToken.length) {
    return res.status(404).send('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px"><h2>Link de pareamento expirado ou já conectado.</h2></body>');
  }
  const ok = crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(qrOneTimeToken));
  if (!ok) return res.status(404).send('Not found');
  if (isConnected) {
    qrOneTimeToken = null;
    return res.send('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px;background:#0f172a;color:#10b981"><h1>✅ WhatsApp conectado com sucesso!</h1><p style="color:#e2e8f0">Pode fechar esta janela e desligar o PC.</p></body>');
  }
  if (!qrCodeDataUrl) {
    return res.send('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="3"><body style="font-family:sans-serif;text-align:center;padding:40px;background:#0f172a;color:#fff"><h3>Gerando novo QR Code...</h3></body>');
  }
  return res.send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Conectar WhatsApp — PreçoSmart</title></head><body style="margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0f172a;color:#f8fafc;font-family:system-ui,sans-serif;padding:24px"><div style="background:#fff;padding:20px;border-radius:18px;box-shadow:0 12px 32px rgba(0,0,0,.4)"><img src="${qrCodeDataUrl}" width="240" height="240" alt="QR Code WhatsApp" style="display:block;width:240px;height:240px;image-rendering:pixelated"></div><h2 style="margin:18px 0 6px;font-size:18px">Escaneie com o WhatsApp</h2><p style="margin:0;color:#94a3b8;font-size:13px">Aparelhos conectados → Conectar um aparelho (atualiza sozinho a cada 5s)</p></body></html>`);
});

app.get('/qr', requireApiAuth, (req, res) => {
  if (qrCodeDataUrl) {
    const base64Data = qrCodeDataUrl.replace(/^data:image\/png;base64,/, '');
    const img = Buffer.from(base64Data, 'base64');
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': img.length });
    return res.end(img);
  }
  if (isConnected) {
    return res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>PreçoSmart</title><style>body{font-family:sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center}.card{background:#1e293b;padding:2rem;border-radius:1rem;border:1px solid #334155;max-width:400px}h2{color:#22c55e;margin-top:0}a{display:inline-block;margin-top:1rem;color:#38bdf8;text-decoration:none;border:1px solid #38bdf8;padding:.5rem 1rem;border-radius:.5rem}</style></head><body><div class="card"><h2>✅ WhatsApp Conectado!</h2><p>O robô já está autenticado e ativo.</p><a href="/">Acessar Painel</a></div></body></html>`);
  }
  res.status(503).send('QR Code ainda não disponível. Recarregue em instantes.');
});

app.get('/api/logs', requireApiAuth, (req, res) => {
  res.json(messageLog.map((l) => ({ ...l, text: maskSensitiveData(l.text) })));
});

app.get('/api/recent-logs', requireApiAuth, (req, res) => {
  res.json({
    totalLogs: messageLog.length,
    logs: messageLog.slice(0, 40).map((l) => ({ ...l, text: maskSensitiveData(l.text) }))
  });
});

app.post('/api/send-magalu', requireApiAuth, async (req, res) => {
  if (!isConnected || !groupJid) return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  try {
    const product = getNextMagaluProduct();
    if (!product) return res.status(404).json({ error: 'Nenhum produto do Magazine Luiza encontrado' });
    const caption = buildOfferMessage(product);
    enqueueProductOffer(product, caption, { source: 'MANUAL_MAGALU', force: true, priority: true, bypassLimit: true });
    logEntry('MANUAL', `Oferta Magalu enfileirada: ${product.title}`);
    res.json({ ok: true, queued: true, product: product.title, store: 'Magazine Luiza' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/send-boticario', requireApiAuth, async (req, res) => {
  if (!isConnected || !groupJid) return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  try {
    const boticarioProducts = PRODUCTS.filter((p) =>
      p.quotes.some((q) => q.store === 'O Boticário' || q.store === 'Boticário' || q.store === 'Eudora')
    );
    if (boticarioProducts.length === 0) return res.status(404).json({ error: 'Nenhum produto do Grupo Boticário encontrado' });
    const product = boticarioProducts[Math.floor(Math.random() * boticarioProducts.length)];
    const caption = buildOfferMessage(product);
    enqueueProductOffer(product, caption, { source: 'MANUAL_BOTICARIO', force: true, priority: true, bypassLimit: true });
    logEntry('MANUAL', `Oferta Grupo Boticário enfileirada: ${product.title}`);
    res.json({ ok: true, queued: true, product: product.title, store: 'O Boticário' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// /api/pause PRESERVA a fila (nunca descarta ofertas pendentes!)
app.all(['/api/pause'], requireApiAuth, async (req, res) => {
  isAutoPilotActive = false;
  try {
    const st = await rotationState.load();
    st.isAutoPilotActive = false;
    await rotationState.save();
  } catch (e) {
    logEntry('WARN', `Erro ao persistir pausa: ${e.message}`);
  }
  logEntry('API', `Piloto automático PAUSADO via API (Fila preservada: ${dispatchQueue.length} item(ns))`);
  res.json({
    ok: true,
    isAutoPilotActive: false,
    queueLength: dispatchQueue.length,
    message: `Envio automático pausado. ${dispatchQueue.length} oferta(s) preservada(s) na fila.`
  });
});

app.all(['/api/resume'], requireApiAuth, async (req, res) => {
  isAutoPilotActive = true;
  try {
    const st = await rotationState.load();
    st.isAutoPilotActive = true;
    await rotationState.save();
  } catch (e) {
    logEntry('WARN', `Erro ao persistir retomada: ${e.message}`);
  }
  dispatchQueue.trigger();
  logEntry('API', `Piloto automático RETOMADO via API (Fila: ${dispatchQueue.length})`);
  res.json({
    ok: true,
    isAutoPilotActive: true,
    queueLength: dispatchQueue.length,
    message: 'Envio automático retomado com sucesso.'
  });
});

app.get('/api/autopilot-status', requireApiAuth, (req, res) => {
  res.json({ ok: true, isAutoPilotActive, queueLength: dispatchQueue.length });
});

app.post('/api/send-now', requireApiAuth, async (req, res) => {
  if (!isConnected || !groupJid) return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  try {
    const product = getRandomProduct();
    const caption = buildOfferMessage(product);
    enqueueProductOffer(product, caption, { source: 'MANUAL_NOW', force: true, priority: true, bypassLimit: true });
    logEntry('MANUAL', `Oferta manual enfileirada: ${product.title}`);
    res.json({ ok: true, queued: true, product: product.title });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/send-welcome', requireApiAuth, async (req, res) => {
  if (!isConnected || getTargetJids().length === 0) return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  try {
    dispatchQueue.enqueue({
      type: 'text',
      text: buildWelcomeMessage(),
      title: 'Boas-Vindas Grupo VIP',
      source: 'MANUAL_WELCOME',
      force: true,
      skipDedup: true,
      skipQualityGate: true,
      allowOwnInvite: true
    }, { priority: true, bypassLimit: true });
    logEntry('MANUAL', 'Mensagem de boas-vindas enfileirada no Grupo VIP');
    res.json({ ok: true, queued: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/send-tiktok', requireApiAuth, async (req, res) => {
  if (!isConnected || !waSocket) return res.status(503).json({ error: 'Bot não conectado' });
  try {
    const showcaseUrl = process.env.TIKTOK_SHOWCASE_URL || 'https://vt.tiktok.com/ZS9f1p5GPeP6Q-SyLby/';
    const message = buildTikTokShowcaseMessage(showcaseUrl);
    dispatchQueue.enqueue({
      type: 'text',
      text: message,
      title: 'Vitrine Oficial TikTok Shop',
      source: 'TIKTOK_SHOWCASE',
      force: true,
      skipDedup: true
    }, { priority: true, bypassLimit: true });
    logEntry('TIKTOK', '🎵 Vitrine oficial TikTok Shop enfileirada!');
    res.json({ ok: true, queued: true, url: showcaseUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// TikTok Shop - CRUD de Produtos Individuais
app.get('/api/tiktok/products', requireApiAuth, (req, res) => {
  try {
    const products = getAllTikTokProducts();
    res.json({ ok: true, products, count: products.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tiktok/products', requireApiAuth, (req, res) => {
  try {
    const { title, price, oldPrice, coupon, affiliateUrl, imageUrl } = req.body || {};
    if (!title || !affiliateUrl) {
      return res.status(400).json({ error: 'Título e Link de Afiliado são obrigatórios' });
    }
    const added = addTikTokProduct({ title, price, oldPrice, coupon, affiliateUrl, imageUrl });
    logEntry('TIKTOK', `📦 Novo produto TikTok cadastrado: ${added.title}`);
    res.json({ ok: true, product: added });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/tiktok/products/:id', requireApiAuth, (req, res) => {
  try {
    const removed = removeTikTokProduct(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Produto não encontrado' });
    logEntry('TIKTOK', `🗑️ Produto TikTok removido: ${req.params.id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/send-tiktok-product', requireApiAuth, async (req, res) => {
  if (!isConnected || !waSocket) return res.status(503).json({ error: 'Bot não conectado' });
  try {
    const { productId } = req.body || {};
    const product = productId
      ? getAllTikTokProducts().find((p) => p.id === productId)
      : getNextTikTokProduct();
    if (!product) return res.status(404).json({ error: 'Nenhum produto TikTok disponível' });

    const message = buildTikTokProductMessage(product);
    dispatchQueue.enqueue({
      type: product.imageUrl ? 'image' : 'text',
      imageUrl: product.imageUrl || null,
      text: message,
      title: product.title,
      store: 'TikTok Shop Oficial',
      canonicalIds: [product.id],
      keyword: product.title,
      source: 'TIKTOK_PRODUCT',
      force: true
    }, { priority: true, bypassLimit: true });

    logEntry('TIKTOK', `🔥 Produto individual TikTok enfileirado: ${product.title}`);
    res.json({ ok: true, queued: true, product });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/send-flash', requireApiAuth, async (req, res) => {
  if (!isConnected || !groupJid) return res.status(503).json({ error: 'Bot não conectado' });
  try {
    const [top] = getTopDeals(1);
    if (!top) return res.status(404).json({ error: 'Sem ofertas em destaque no catálogo' });
    const caption = buildFlashSaleMessage(top);
    enqueueProductOffer(top, caption, { source: 'MANUAL_FLASH', force: true, priority: true, bypassLimit: true });
    logEntry('FLASH', `Flash sale enfileirado: ${top.title}`);
    res.json({ ok: true, queued: true, product: top.title });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/send-custom', requireApiAuth, async (req, res) => {
  if (!isConnected || getTargetJids().length === 0) {
    return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  }
  const { text, imageUrl, url } = req.body || {};
  let finalImageUrl = imageUrl || null;
  let finalTitle = 'Oferta Personalizada';
  let fullText = String(text || '').trim();
  let finalUrl = String(url || '').trim();

  // Converte e blinda automaticamente qualquer link de loja parceira (evita vazamento de comissão)
  if (finalUrl) {
    try {
      const isShopeeLink = /(?:shopee\.com\.br|shp\.ee|shope\.ee)/i.test(finalUrl);
      const isMlLink = /(?:mercadolivre\.com\.br|mercadolibre\.com|meli\.la)/i.test(finalUrl);
      if (isShopeeLink && isShopeeApiConfigured() && !fullText) {
        const looked = await lookupShopeeItemByUrl(finalUrl, ['precosmart']);
        if (looked?.enriched && looked.formattedCopy) {
          finalUrl = looked.shortLink || finalUrl;
          fullText = looked.formattedCopy;
          finalTitle = looked.title || finalTitle;
          if (!finalImageUrl && looked.imageUrl) finalImageUrl = looked.imageUrl;
        } else if (looked?.shortLink) {
          finalUrl = looked.shortLink;
        }
      } else if (isMlLink && !fullText) {
        const lookedMl = await lookupMlItemByUrl(finalUrl);
        if (lookedMl?.affiliateUrl) {
          finalUrl = lookedMl.affiliateUrl;
          if (lookedMl.enriched && lookedMl.formattedCopy) {
            fullText = lookedMl.formattedCopy;
            finalTitle = lookedMl.title || finalTitle;
            if (!finalImageUrl && lookedMl.imageUrl) finalImageUrl = lookedMl.imageUrl;
          }
        }
      } else {
        const converted = await replaceAffiliateTags(finalUrl, fullText || finalTitle);
        if (converted) finalUrl = converted;
      }
    } catch (_) {}
  }

  if (finalUrl && !fullText.includes(finalUrl)) {
    fullText = fullText
      ? `${fullText}\n\n👇 *GARANTA COM DESCONTO AGORA:*\n🔗 ${finalUrl}\n\n⏳ _Estoque limitado — aproveite antes que suba!_`
      : `🔥 *ACHADO DO MOMENTO • PREÇO PROMOCIONAL!* ⚡\n\n👇 *GARANTA O SEU AGORA:*\n🔗 ${finalUrl}\n\n⏳ _Poucas unidades nesse valor — pode acabar a qualquer minuto!_`;
  }
  if (!fullText.trim()) return res.status(400).json({ error: 'Texto ou URL obrigatório.' });

  dispatchQueue.enqueue({
    type: finalImageUrl ? 'image' : 'text',
    imageUrl: finalImageUrl,
    text: fullText,
    title: finalTitle,
    url: finalUrl || undefined,
    source: 'MANUAL_CUSTOM',
    force: true,
    skipDedup: true
  }, { priority: true, bypassLimit: true });

  logEntry('MANUAL', `Oferta personalizada enfileirada com sucesso${finalUrl ? ` (${finalUrl.slice(0, 60)})` : ''}`);
  res.json({ ok: true, queued: true, url: finalUrl || null, title: finalTitle, message: 'Oferta personalizada enfileirada para envio seguro!' });
});

// ── Rotação Multi-Catálogo (Sempre via DispatchQueue Anti-Ban) ───────────────
async function pickNextMultiCatalogCandidate(preferredCategoryId = null) {
  // Se uma categoria da Comunidade está com menos ofertas recentes, prioriza marcas dela sem furar a fila
  if (preferredCategoryId === 'hardware_gamer') {
    try {
      const hw = (Math.random() < 0.6 ? getSpecificTerabyteDeal() : await getSpecificKabumDeal()) || getSpecificTerabyteDeal();
      if (hw) return hw;
    } catch (_) {}
  } else if (preferredCategoryId === 'moda_calcados') {
    try {
      const modaPickers = [getSpecificNikeDeal, getSpecificPumaDeal, getSpecificMizunoDeal, getSpecificOlympikusDeal, getSpecificCeaDeal, getSpecificHavaianasDeal, getSpecificLacosteDeal];
      const fn = modaPickers[Math.floor(Math.random() * modaPickers.length)];
      const moda = await fn();
      if (moda) return moda;
    } catch (_) {}
  } else if (preferredCategoryId === 'casa_eletro') {
    try {
      const casaPickers = [getSpecificStanleyDeal, getSpecificNinjaDeal, getSpecificLGDeal, getSpecificLegoDeal];
      const fn = casaPickers[Math.floor(Math.random() * casaPickers.length)];
      const casa = await fn();
      if (casa) return casa;
    } catch (_) {}
  } else if (preferredCategoryId === 'beleza_cuidados') {
    try {
      const bel = await getSpecificVenancioDeal();
      if (bel) return bel;
    } catch (_) {}
  } else if (preferredCategoryId === 'shopee_cupons') {
    try {
      const shp = await getSpecificShopeeDeal();
      if (shp) return shp;
    } catch (_) {}
  }

  const turns = loadSchedulesConfig().rotation?.catalogTurns || ['ml', 'amazon', 'awin', 'shopee', 'awin', 'nike', 'tiktok', 'magalu'];
  const idx = ((global.__masterRotTurn = (global.__masterRotTurn || 0) + 1) % turns.length);
  const slot = turns[idx];

  if (slot === 'ml') {
    try {
      const ml = await getSpecificMLDeal();
      if (ml) return ml;
    } catch (_) {}
  }

  if (slot === 'amazon') {
    try {
      const amz = await getSpecificAmazonDeal();
      if (amz) return amz;
    } catch (_) {}
  }

  if (slot === 'terabyte') {
    try {
      const tera = getSpecificTerabyteDeal();
      if (tera) return tera;
    } catch (_) {}
  }

  if (slot === 'tiktok') {
    try {
      const tt = getNextTikTokProduct();
      if (tt) {
        return {
          id: tt.id,
          store: 'TikTok Shop Oficial',
          title: tt.title,
          text: buildTikTokProductMessage(tt),
          imageUrl: tt.imageUrl,
          url: tt.affiliateUrl
        };
      }
    } catch (_) {}
  }

  if (slot === 'nike') {
    try {
      const nike = await getSpecificNikeDeal();
      if (nike) return nike;
    } catch (_) {}
  }

  if (slot === 'shopee') {
    try {
      const shopee = await getSpecificShopeeDeal();
      if (shopee) return shopee;
    } catch (_) {}
  }

  if (slot === 'awin') {
    try {
      const awin = await getNextAwinDeal();
      if (awin) return awin;
    } catch (_) {}
  }

  if (slot === 'magalu') {
    try {
      const mag = getNextMagaluProduct();
      if (mag && mag.quotes && mag.quotes.length > 0) {
        const quote = mag.quotes.find((q) => q.store === 'Magazine Luiza') || mag.quotes[0];
        return {
          id: mag.id,
          store: quote.store,
          title: mag.title,
          text: buildOfferMessage(mag, quote),
          imageUrl: mag.imageUrl || null,
          url: quote.link || quote.url || null
        };
      }
    } catch (_) {}
  }

  return (await getNextAwinDeal()) || (await getSpecificShopeeDeal()) || (await getSpecificNikeDeal());
}

async function dispatchNextAwinRotation(options = {}) {
  const force = Boolean(options.force);
  if (!force && (!isAutoPilotActive || isNightQuietHours())) return null;
  if (!isConnected || !waSocket) return null;

  // Em ticks automáticos, evita inflar a fila se já há ofertas aguardando o jitter anti-ban
  if (!force && dispatchQueue.length >= 3) {
    return null;
  }

  try {
    // Em rodadas alternadas, equilibra a categoria da Comunidade com menos ofertas enviadas na última hora
    global.__catBalanceCounter = (global.__catBalanceCounter || 0) + 1;
    const underServed = (!force && global.__catBalanceCounter % 2 === 0)
      ? defaultCategoryCoordinator.getLeastServedCategoryAgent()
      : null;

    let deal = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = await pickNextMultiCatalogCandidate(attempt < 2 && underServed ? underServed.id : null);
      if (!candidate || !candidate.text) continue;

      const qualityCheck = validateOfferBeforeDispatch(candidate);
      if (!qualityCheck.valid) {
        logEntry('QUALITY_GATE', `⏭️ Candidato de rotação pulado (${qualityCheck.reason}): ${candidate.title || 'Sem título'}`);
        if (candidate._rotationMeta) {
          unmarkRotationItem(candidate._rotationMeta).catch(() => {});
        }
        continue;
      }

      const rawUrl = candidate.rawUrl || candidate.url || '';
      const cid = rawUrl ? extractCanonicalId(rawUrl) : null;
      const canonicalIds = [candidate.id, cid].filter(Boolean);
      if (!force && defaultDedupStore.isDuplicate({ canonicalIds, keyword: candidate.title, rawText: candidate.text })) {
        continue;
      }

      deal = candidate;
      break;
    }

    if (!deal) {
      logEntry('WARN', '[Piloto Automático] Nenhuma oferta nova disponível nesta rodada.');
      return null;
    }

    const rawUrl = deal.rawUrl || deal.url || '';
    const cid = rawUrl ? extractCanonicalId(rawUrl) : null;
    const communityCategory = classifyOfferCategory({
      store: deal.store,
      title: deal.title,
      text: deal.text,
      url: deal.url,
      source: force ? 'ROTATION_MANUAL' : 'ROTATION_AUTO'
    });
    const enqueued = dispatchQueue.enqueue({
      type: deal.imageUrl ? 'image' : 'text',
      imageUrl: deal.imageUrl || null,
      text: deal.text,
      title: deal.title,
      store: deal.store,
      url: deal.url,
      discountPercent: deal.discountPercent || extractDiscountFromText(deal.text) || 0,
      communityCategory,
      canonicalIds: [deal.id, cid].filter(Boolean),
      keyword: deal.title,
      source: force ? 'ROTATION_MANUAL' : 'ROTATION_AUTO',
      force,
      _rotationMeta: deal._rotationMeta || null
    }, { priority: force, bypassLimit: force });

    if (!enqueued.accepted) return null;
    logEntry('ROTATION', `[Piloto Automático] Oferta enfileirada (${deal.store} -> ${communityCategory || 'VIP'}): ${deal.title}`);
    return deal;
  } catch (err) {
    logEntry('ERROR', `Erro na rotação Multi-Catálogo: ${err.message}`);
    return null;
  }
}

// ── Motor Autônomo: Pechinchou Multi-Lojas (Anti-Sobreposição) ───────────────
const pechinchouStateStore = createStore('pechinchouHistory');
let seenPechinchouIds = new Set(pechinchouStateStore.getLocalSync()?.seenIds || []);

async function autoUpdatePechinchouDeals(options = {}) {
  const force = Boolean(options.force);
  if (!force && (!isAutoPilotActive || isNightQuietHours())) return 0;
  if (!isConnected || !waSocket) return 0;
  if (pechinchouInFlight) return 0;

  // Evita colisão simultânea com a frota de 30 agentes do site (Vitrine Web)
  if (!force && !acquireSharedCrawlLease('whatsapp-bot', 90000)) {
    logEntry('PECHINCHOU_AUTO', '⏳ Frota do site em varredura ativa; aguardando próximo ciclo para evitar conflito.');
    return 0;
  }

  pechinchouInFlight = true;
  try {
    logEntry('PECHINCHOU_AUTO', '🔍 Varredura coordenada: buscando melhores promoções sem sobrecarregar filas...');
    const deals = await fetchAffiliatedStoresDeals(1);
    const MAX_PER_TICK = force ? 6 : 4;
    let newCount = 0;

    for (const d of deals) {
      if (newCount >= MAX_PER_TICK) break;
      if (!d || !d.id) continue;
      const idKey = String(d.id);
      if (seenPechinchouIds.has(idKey)) continue;

      seenPechinchouIds.add(idKey);
      if (seenPechinchouIds.size > 500) {
        const arr = Array.from(seenPechinchouIds);
        seenPechinchouIds = new Set(arr.slice(arr.length - 300));
      }

      const isBugDeal = isFlashBugOffer({ discountPercent: d.discountPercent, text: d.formattedText });
      const communityCategory = classifyOfferCategory({
        store: d.store || 'Pechinchou',
        title: d.title,
        text: d.formattedText,
        url: d.url || d.affiliateUrl || '',
        source: 'pechinchou'
      });
      const r = dispatchQueue.enqueue({
        type: d.imageUrl ? 'image' : 'text',
        imageUrl: d.imageUrl,
        text: d.formattedText,
        url: d.url || d.affiliateUrl || '',
        canonicalIds: d.canonicalIds || (d.canonicalId ? [d.canonicalId] : []),
        title: d.title,
        store: d.store || 'Pechinchou',
        discountPercent: d.discountPercent || 0,
        communityCategory,
        isAllTimeLow: isBugDeal,
        keyword: d.title,
        source: 'pechinchou',
        force
      }, { priority: force || isBugDeal });
      if (r.accepted) newCount++;
    }

    // Reaproveita descobertas frescas dos 30 Agentes de Marca do site (zero requisição duplicada!)
    if (newCount < MAX_PER_TICK) {
      const siteFreshDeals = readFreshBackendBrandDeals(25 * 60 * 1000, Math.min(2, MAX_PER_TICK - newCount));
      for (const sd of siteFreshDeals) {
        const sdKey = `site_${sd.id}`;
        if (seenPechinchouIds.has(sdKey)) continue;
        seenPechinchouIds.add(sdKey);
        const priceLine = sd.oldPrice
          ? `📉 De ~${sd.oldPrice}~ → 🔥 *POR ${sd.price}*${sd.discountPercent >= 5 ? ` *(-${sd.discountPercent}% OFF)*` : ''}`
          : `🔥 *POR APENAS: ${sd.price}*`;
        const couponLine = sd.couponCode ? `\n🎟️ *Cupom:* \`${sd.couponCode}\` _(toque para copiar)_` : '';
        const formattedText = `⚡ *ACHADO AO VIVO • ${sd.store}* 🔥\n\n🛒 *${sd.title}*\n\n${priceLine}${couponLine}\n\n👇 *GARANTA COM DESCONTO AGORA:*\n🔗 ${sd.affiliateUrl}\n\n⏳ _Estoque promocional limitado — pode subir a qualquer momento!_`;
        const communityCategory = classifyOfferCategory({
          store: sd.store,
          title: sd.title,
          text: formattedText,
          url: sd.affiliateUrl,
          source: 'brand_agent_bridge'
        });
        const r = dispatchQueue.enqueue({
          type: sd.imageUrl ? 'image' : 'text',
          imageUrl: sd.imageUrl || null,
          text: formattedText,
          url: sd.affiliateUrl,
          canonicalIds: [extractCanonicalId(sd.affiliateUrl), sd.id].filter(Boolean),
          title: sd.title,
          store: sd.store,
          discountPercent: Number(sd.discountPercent) || 0,
          communityCategory,
          keyword: sd.title,
          source: 'brand_agent_bridge',
          force: false
        }, { priority: (Number(sd.discountPercent) || 0) >= 40 });
        if (r.accepted) newCount++;
      }
    }

    if (newCount > 0) {
      pechinchouStateStore.set('seenIds', Array.from(seenPechinchouIds)).catch(() => {});
      logEntry('PECHINCHOU_AUTO', `✅ ${newCount} nova(s) oferta(s) coordenada(s) enfileirada(s).`);
    } else {
      logEntry('PECHINCHOU_AUTO', 'Varredura concluída: nenhuma oferta nova no momento.');
    }
    return newCount;
  } catch (err) {
    logEntry('WARN', 'Erro no auto-update Pechinchou: ' + err.message);
    return 0;
  } finally {
    releaseSharedCrawlLease('whatsapp-bot');
    pechinchouInFlight = false;
  }
}

// ── Loops Recursivos Anti-Sobreposição (iniciados SOMENTE após SessionLock!) ─
function startBackgroundLoops() {
  const schedules = loadSchedulesConfig();
  const rotMin = Number(process.env.AWIN_INTERVAL_MINUTES) || schedules.intervals.rotationMinutes || 3;
  const pechMin = Number(process.env.PECHINCHOU_INTERVAL_MINUTES) || schedules.intervals.pechinchouMinutes || 5;
  const awinSyncHrs = schedules.intervals.awinApiSyncHours || 6;

  // 1. Loop de Rotação Multi-Catálogo
  const scheduleRotation = () => {
    if (isShuttingDown) return;
    rotationLoopTimer = setTimeout(async () => {
      if (!rotationInFlight && !isShuttingDown) {
        rotationInFlight = true;
        try { await dispatchNextAwinRotation({ force: false }); } catch (_) {}
        rotationInFlight = false;
      }
      scheduleRotation();
    }, rotMin * 60 * 1000);
    if (typeof rotationLoopTimer.unref === 'function') rotationLoopTimer.unref();
  };
  scheduleRotation();

  // 2. Loop Pechinchou
  const schedulePechinchou = () => {
    if (isShuttingDown) return;
    pechinchouLoopTimer = setTimeout(async () => {
      try { await autoUpdatePechinchouDeals({ force: false }); } catch (_) {}
      schedulePechinchou();
    }, pechMin * 60 * 1000);
    if (typeof pechinchouLoopTimer.unref === 'function') pechinchouLoopTimer.unref();
  };
  schedulePechinchou();

  // 3. Loop AWIN API Sync (cupons & promoções)
  const runAwinApiTick = async () => {
    if (!process.env.AWIN_API_TOKEN || awinSyncInFlight || isShuttingDown) return;
    awinSyncInFlight = true;
    try {
      await syncAwinPromotions();
    } catch (e) {
      logEntry('WARN', '[AWIN-API] Falha no sync periódico: ' + e.message);
    } finally {
      awinSyncInFlight = false;
    }
  };
  if (process.env.AWIN_API_TOKEN) {
    const initialAwinTimer = setTimeout(runAwinApiTick, 12000);
    if (typeof initialAwinTimer.unref === 'function') initialAwinTimer.unref();
  }
  const scheduleAwinSync = () => {
    if (isShuttingDown) return;
    awinSyncLoopTimer = setTimeout(async () => {
      await runAwinApiTick();
      scheduleAwinSync();
    }, awinSyncHrs * 60 * 60 * 1000);
    if (typeof awinSyncLoopTimer.unref === 'function') awinSyncLoopTimer.unref();
  };
  scheduleAwinSync();

  // 4. Auto Git Sync (desativado por padrão; só roda se ENABLE_AUTO_GIT_SYNC=true)
  startHourlyGitSync();
}

// ── Disparo em Lote Seguro (Sempre via DispatchQueue + Limite maxBatchCount) ─
async function dispatchAwinBatch(count = 5, options = {}) {
  const safeCount = clampBatchCount(count, 5);
  logEntry('AWIN', `[Lote] Enfileirando ${safeCount} oferta(s) na fila anti-ban...`);
  const results = [];
  for (let i = 0; i < safeCount; i++) {
    try {
      const deal = await dispatchNextAwinRotation({ force: true, ...options });
      if (deal) results.push(deal);
    } catch (e) {
      logEntry('WARN', `Erro ao enfileirar item #${i + 1}: ${e.message}`);
    }
  }
  logEntry('AWIN', `[Lote] ${results.length}/${safeCount} oferta(s) enfileirada(s) com jitter anti-ban.`);
  return results;
}

async function dispatchBrandBatch(brandName, getterFn, count = 1) {
  const safeCount = clampBatchCount(count, 1);
  logEntry(brandName.toUpperCase(), `[Lote] Enfileirando ${safeCount} oferta(s) de ${brandName} na fila anti-ban...`);
  const results = [];
  for (let i = 0; i < safeCount; i++) {
    try {
      let deal = null;
      try {
        deal = await getNextBrandDeal(brandName);
      } catch (err) {
        logEntry('WARN', `Aviso na rotação de ${brandName}: ${err.message}`);
      }
      if (!deal && typeof getterFn === 'function') {
        deal = await getterFn(i);
      }
      if (!deal || !deal.text) continue;

      const rawUrl = deal.rawUrl || deal.url || '';
      const cid = rawUrl ? extractCanonicalId(rawUrl) : null;
      const enqueued = dispatchQueue.enqueue({
        type: deal.imageUrl ? 'image' : 'text',
        imageUrl: deal.imageUrl || null,
        text: deal.text || deal.formattedText,
        title: deal.title,
        store: deal.store || brandName,
        url: deal.url,
        canonicalIds: cid ? [cid] : [],
        keyword: deal.title,
        source: `BRAND_${brandName.toUpperCase()}`,
        force: true,
        _rotationMeta: deal._rotationMeta || null
      }, { priority: true, bypassLimit: true });

      if (enqueued.accepted) results.push(deal);
    } catch (e) {
      logEntry('WARN', `Erro ao enfileirar oferta de ${brandName}: ${e.message}`);
    }
  }
  return results;
}

// ── Rotas de Disparo Manual / Marcas (todas protegidas por requireApiAuth) ───
app.all(['/api/send-awin', '/api/trigger-awin'], requireApiAuth, async (req, res) => {
  try {
    const deal = await dispatchNextAwinRotation({ force: true });
    if (!deal) return res.status(503).json({ ok: false, error: 'Não foi possível enfileirar oferta AWIN no momento' });
    res.json({ ok: true, queued: true, store: deal.store, title: deal.title, url: deal.url });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/blast-awin', requireApiAuth, (req, res) => {
  const count = clampBatchCount(req.body?.count || 5, 5);
  res.json({ ok: true, queued: true, count, message: `Enfileiramento anti-ban de ${count} ofertas AWIN iniciado!` });
  dispatchAwinBatch(count, { force: true }).catch((e) => logEntry('ERROR', 'Erro no blast AWIN: ' + e.message));
});

app.get('/api/trigger-lancar', requireApiAuth, (req, res) => {
  const count = clampBatchCount(req.query.count || 5, 5);
  res.json({ ok: true, queued: true, count, message: `Enfileiramento de ${count} ofertas iniciado na fila anti-ban!` });
  dispatchAwinBatch(count, { force: true }).catch((e) => logEntry('ERROR', 'Erro no trigger-lancar: ' + e.message));
});

app.get('/api/lancar-agora', requireApiAuth, (req, res) => {
  const count = clampBatchCount(req.query.count || 1, 1);
  res.json({ ok: true, queued: true, count, message: `Disparo de ${count} oferta(s) enfileirado com sucesso!` });
  dispatchAwinBatch(count, { force: true }).catch((e) => logEntry('ERROR', 'Erro no lancar-agora: ' + e.message));
});

app.get('/api/trigger-natal', requireApiAuth, async (req, res) => {
  try {
    const deal = await sendHolidayGiftDeal('MANUAL_API');
    res.json({ ok: true, queued: true, message: 'Especial de Natal enfileirado!', store: 'Especial de Natal', deal: { title: deal.title, price: deal.price, url: deal.url } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/start-holiday-test', requireApiAuth, (req, res) => {
  const result = startHoliday30MinTest();
  res.json({ ok: true, message: 'Teste de 30 minutos do Especial de Natal iniciado!', test: result });
});

app.get('/api/stop-holiday-test', requireApiAuth, (req, res) => {
  if (holidayTestTimer) { clearTimeout(holidayTestTimer); holidayTestTimer = null; }
  holidayTestState.active = false;
  holidayTestState.nextDispatchAt = null;
  res.json({ ok: true, message: 'Teste de 30 minutos interrompido.', test: holidayTestState });
});

app.get('/api/lancar-shopee', requireApiAuth, async (req, res) => {
  if (!isConnected || getTargetJids().length === 0) {
    return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  }
  try {
    // Prioriza oferta ao vivo com Comissão Extra via Shopee Open API + link curto nativo s.shopee.com.br
    const liveOrCatalogDeal = await getSpecificShopeeDeal();
    if (liveOrCatalogDeal && liveOrCatalogDeal.text) {
      const storeLabel = liveOrCatalogDeal.store || 'Shopee Oficial';
      const enqueued = dispatchQueue.enqueue({
        type: liveOrCatalogDeal.imageUrl ? 'image' : 'text',
        imageUrl: liveOrCatalogDeal.imageUrl || null,
        text: liveOrCatalogDeal.text,
        title: liveOrCatalogDeal.title,
        store: storeLabel,
        url: liveOrCatalogDeal.url,
        canonicalIds: liveOrCatalogDeal.rawUrl ? [extractCanonicalId(liveOrCatalogDeal.rawUrl)].filter(Boolean) : [],
        keyword: liveOrCatalogDeal.title,
        source: 'MANUAL_SHOPEE',
        force: true
      }, { priority: true, bypassLimit: true });
      if (enqueued.accepted) {
        logEntry('MANUAL', `Achadinho Shopee enfileirado (${storeLabel}): ${liveOrCatalogDeal.title}`);
        return res.json({
          ok: true,
          queued: true,
          store: storeLabel,
          message: 'Achadinho Shopee enfileirado na fila anti-ban!',
          product: liveOrCatalogDeal.title,
          price: liveOrCatalogDeal.price || null,
          commissionPct: liveOrCatalogDeal.commissionPct || null,
          extraCommissionPct: liveOrCatalogDeal.extraCommissionPct || null,
          url: liveOrCatalogDeal.url
        });
      }
    }

    const fallbackShopee = PRODUCTS.filter((item) => item.quotes.some((q) => q.store === 'Shopee'));
    const p = getNextShopeeProduct() || fallbackShopee[Math.floor(Math.random() * fallbackShopee.length)];
    if (!p) return res.status(404).json({ error: 'Nenhum produto Shopee encontrado no catálogo' });
    const caption = buildOfferMessage(p);
    const enqFallback = enqueueProductOffer(p, caption, { source: 'MANUAL_SHOPEE', force: true, priority: true, bypassLimit: true });
    if (!enqFallback?.accepted) {
      return res.status(409).json({ ok: false, error: `Oferta não enfileirada (${enqFallback?.reason || 'duplicada'})` });
    }
    logEntry('MANUAL', 'Achadinho Shopee enfileirado: ' + p.title);
    res.json({ ok: true, queued: true, store: 'Shopee Oficial', message: 'Achadinho Shopee enfileirado na fila anti-ban!', product: p.title });
  } catch (err) {
    logEntry('ERROR', 'Erro ao disparar Shopee: ' + err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/shopee/comissoes', requireApiAuth, async (req, res) => {
  if (!isShopeeApiConfigured()) {
    return res.status(503).json({ error: 'Shopee Open API não configurada no .env (SHOPEE_APP_ID / SHOPEE_SECRET).' });
  }
  try {
    const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));
    const report = await fetchConversionReport({ days, limit: 50 });
    res.json({ ok: true, ...report });
  } catch (err) {
    logEntry('ERROR', 'Erro ao consultar comissões Shopee: ' + err.message);
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/shopee/shortlink', requireApiAuth, async (req, res) => {
  if (!isShopeeApiConfigured()) {
    return res.status(503).json({ error: 'Shopee Open API não configurada no .env.' });
  }
  const originUrl = String(req.body?.url || '').trim();
  if (!originUrl || !/shopee\.com\.br|shp\.ee|shope\.ee/i.test(originUrl)) {
    return res.status(400).json({ error: 'Envie uma URL válida da Shopee no campo "url".' });
  }
  try {
    const subIds = Array.isArray(req.body?.subIds) ? req.body.subIds : ['precosmart'];
    const result = await lookupShopeeItemByUrl(originUrl, subIds);
    if (!result || !result.shortLink) {
      return res.status(502).json({ error: 'Não foi possível gerar link curto na Shopee Open API.' });
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/shopee/deals', requireApiAuth, async (req, res) => {
  if (!isShopeeApiConfigured()) {
    return res.status(503).json({ error: 'Shopee Open API não configurada no .env.' });
  }
  try {
    const keyword = String(req.query.keyword || '').trim().slice(0, 60);
    const limit = Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const minCommissionRate = req.query.minCommission !== undefined
      ? Math.max(0, Math.min(0.8, parseFloat(req.query.minCommission) / 100))
      : (keyword ? 0.05 : 0.08);
    const deals = await fetchExtraCommissionOffers({
      keyword,
      limit,
      minCommissionRate,
      minRating: 4.5,
      minSales: keyword ? 10 : 25
    });
    res.json({ ok: true, keyword: keyword || null, count: deals.length, deals });
  } catch (err) {
    logEntry('ERROR', 'Erro ao buscar ofertas Shopee Open API: ' + err.message);
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/shopee/shops', requireApiAuth, async (req, res) => {
  if (!isShopeeApiConfigured()) {
    return res.status(503).json({ error: 'Shopee Open API não configurada no .env.' });
  }
  try {
    const keyword = String(req.query.keyword || '').trim().slice(0, 60);
    const limit = Math.min(25, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const shops = await fetchTopCommissionShops({ keyword, limit });
    res.json({ ok: true, count: shops.length, shops });
  } catch (err) {
    logEntry('ERROR', 'Erro ao buscar lojas Shopee Open API: ' + err.message);
    res.status(502).json({ error: err.message });
  }
});

// ── Mercado Livre Pro (Conversor Anti-Vazamento + Radar Ao Vivo + OAuth 2.0 PKCE + Webhook) ──
app.get('/api/ml/callback', async (req, res) => {
  const code = String(req.query.code || '').trim();
  const state = String(req.query.state || '').trim();
  const errParam = String(req.query.error || '').trim();
  if (errParam) {
    return res.status(400).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mercado Livre OAuth</title></head><body style="font-family:sans-serif;background:#0a0e1a;color:#f8fafc;padding:2rem"><h2>⚠️ Autorização Mercado Livre cancelada</h2><p>Motivo: ${errParam.replace(/[<>&"]/g, '')}</p></body></html>`);
  }
  if (!code) {
    const mlSt = getMlApiStatus();
    return res.status(200).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>PreçoSmart ML OAuth Callback</title></head><body style="font-family:sans-serif;background:#0a0e1a;color:#f8fafc;padding:2rem"><h2>🟡 Callback OAuth Mercado Livre PreçoSmart ativo</h2><p>Status OpenPlatform: <strong>${mlSt.configured ? `Credenciais configuradas ✅ (PKCE: ${mlSt.pkceEnabled ? 'ON' : 'OFF'} | Modo: ${mlSt.mode})` : 'Aguardando ML_APP_ID / ML_SECRET_KEY no .env'}</strong></p></body></html>`);
  }
  if (!isMlApiConfigured()) {
    return res.status(503).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>ML OAuth</title></head><body style="font-family:sans-serif;background:#0a0e1a;color:#f8fafc;padding:2rem"><h2>⚠️ Credenciais ML_APP_ID / ML_SECRET_KEY ainda não configuradas no .env</h2></body></html>`);
  }
  try {
    const exchanged = await exchangeMlOAuthCode(code, { state });
    logEntry('ML_OAUTH', `✅ Token OAuth 2.0 do Mercado Livre obtido e salvo localmente com segurança! (PKCE: ${exchanged.pkceUsed ? 'S256' : 'off'})`);
    res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mercado Livre Conectado</title></head><body style="font-family:sans-serif;background:#0a0e1a;color:#f8fafc;padding:2rem"><h2>✅ Mercado Livre OpenPlatform conectado com sucesso!</h2><p>Os tokens foram salvos localmente com segurança e renovação automática ativa. Pode fechar esta aba.</p></body></html>`);
  } catch (err) {
    logEntry('ERROR', `Falha no callback OAuth Mercado Livre: ${err.message}`);
    res.status(502).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Erro ML OAuth</title></head><body style="font-family:sans-serif;background:#0a0e1a;color:#f8fafc;padding:2rem"><h2>❌ Falha ao trocar código OAuth</h2><p>${String(err.message).replace(/[<>&"]/g, '')}</p></body></html>`);
  }
});

// Webhook oficial de notificações do Mercado Livre (exige resposta HTTP 200 rápida < 500ms)
app.post('/api/ml/notifications', (req, res) => {
  const payload = req.body && typeof req.body === 'object' ? req.body : {};
  const expectedAppId = String(process.env.ML_APP_ID || '').trim();
  if (expectedAppId && payload.application_id && String(payload.application_id) !== expectedAppId) {
    return res.status(403).json({ ok: false, error: 'application_id inválido' });
  }
  const topic = String(payload.topic || 'unknown').slice(0, 60);
  const resource = String(payload.resource || '').slice(0, 120);
  if (resource) invalidateMlCacheByResource(resource);
  logEntry('ML_WEBHOOK', `🔔 Notificação Mercado Livre recebida | tópico: ${topic}${resource ? ` | recurso: ${resource}` : ''}`);
  return res.status(200).json({ ok: true, received: true });
});

app.get('/api/ml/status', requireApiAuth, (req, res) => {
  res.json({ ok: true, ...getMlApiStatus() });
});

app.get('/api/ml/search', requireApiAuth, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.status(400).json({ error: 'Informe ?q=<produto> para buscar no Mercado Livre.' });
  try {
    const limit = Math.min(12, Math.max(1, parseInt(req.query.limit, 10) || 5));
    const minDiscount = Math.max(0, parseInt(req.query.minDiscount, 10) || 5);
    const result = await searchMlProductDeals(q, { limit, minDiscount });
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/ml/send-flash', requireApiAuth, async (req, res) => {
  if (!isConnected || getTargetJids().length === 0) {
    return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  }
  try {
    let picked = null;
    if (isMlApiConfigured()) {
      const aggressive = await huntAggressiveMlDeals({ limit: 5, minDiscount: 25, forceRefresh: true });
      picked = aggressive[0] || null;
    }
    if (!picked) {
      const liveDeals = await fetchLiveMlDeals({ limit: 8, forceRefresh: true });
      picked = liveDeals.sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0))[0] || null;
    }
    if (!picked) {
      return res.status(404).json({ error: 'Nenhuma oferta relâmpago Mercado Livre disponível agora.' });
    }
    const enq = dispatchQueue.enqueue({
      type: picked.imageUrl ? 'image' : 'text',
      imageUrl: picked.imageUrl || null,
      text: picked.formattedText || picked.text,
      title: picked.title,
      store: picked.store || 'Mercado Livre Oficial',
      url: picked.affiliateUrl || picked.url,
      canonicalIds: picked.canonicalId ? [picked.canonicalId] : [],
      keyword: picked.title,
      source: 'ML_FLASH_HUNTER',
      force: true
    }, { priority: true, bypassLimit: true });
    if (!enq.accepted) {
      return res.status(409).json({ ok: false, error: `Oferta não enfileirada (${enq.reason}).` });
    }
    logEntry('ML_FLASH', `⚡ Oferta Relâmpago ML enfileirada: ${picked.title} (-${picked.discPct || picked.discountPercent || 0}% OFF)`);
    res.json({ ok: true, queued: true, deal: { title: picked.title, priceCurrent: picked.priceCurrent, discPct: picked.discPct || picked.discountPercent || 0, url: picked.affiliateUrl || picked.url, source: picked.source || 'ml_live' } });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/ml/oauth-url', requireApiAuth, (req, res) => {
  const url = getMlAuthorizeUrl();
  res.json({
    ok: true,
    configured: isMlApiConfigured(),
    pkceEnabled: isMlPkceEnabled(),
    authorizeUrl: url,
    callbackUrl: getMlRedirectUri(),
    notificationsUrl: getMlNotificationsUrl(),
    status: getMlApiStatus()
  });
});

app.post('/api/ml/convert', requireApiAuth, async (req, res) => {
  const rawUrl = String(req.body?.url || '').trim();
  if (!rawUrl || !/(?:mercadolivre\.com\.br|mercadolibre\.com|meli\.la)/i.test(rawUrl)) {
    return res.status(400).json({ error: 'Envie uma URL válida do Mercado Livre (mercadolivre.com.br ou meli.la).' });
  }
  try {
    const result = await lookupMlItemByUrl(rawUrl);
    if (!result || !result.affiliateUrl) {
      return res.status(502).json({ error: 'Não foi possível converter esse link do Mercado Livre.' });
    }
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/ml/deals', requireApiAuth, async (req, res) => {
  try {
    const limit = Math.min(20, Math.max(1, parseInt(req.query.limit, 10) || 8));
    const deals = await fetchLiveMlDeals({ limit });
    res.json({ ok: true, count: deals.length, deals });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/amazon/deals', requireApiAuth, async (req, res) => {
  try {
    const limit = Math.min(20, Math.max(1, parseInt(req.query.limit, 10) || 8));
    const maxFastTicket = Math.max(20, parseFloat(req.query.maxPrice) || 120);
    const deals = await fetchLiveAmazonDeals({ limit, maxFastTicket });
    res.json({ ok: true, count: deals.length, deals });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ── Crescimento Orgânico: Enquete Interativa, Convite Indicação & Pack Instagram ──
app.post('/api/send-poll', requireApiAuth, (req, res) => {
  if (!isConnected || getTargetJids().length === 0) {
    return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  }
  const poll = buildDailyEngagementPoll();
  dispatchQueue.enqueue({
    type: 'poll',
    poll,
    title: 'Enquete Interativa Diária',
    source: 'MANUAL_POLL',
    force: true,
    skipDedup: true,
    skipQualityGate: true
  }, { priority: true, bypassLimit: true });
  logEntry('MANUAL', '📊 Enquete interativa enfileirada para o Grupo VIP');
  res.json({ ok: true, queued: true, message: 'Enquete interativa enfileirada no Grupo VIP!', poll });
});

app.post('/api/send-invite', requireApiAuth, (req, res) => {
  if (!isConnected || getTargetJids().length === 0) {
    return res.status(503).json({ error: 'Bot não conectado ou grupo não encontrado' });
  }
  dispatchQueue.enqueue({
    type: 'text',
    text: buildGroupInviteMessage(),
    title: 'Convite Indicação Grupo VIP',
    source: 'MANUAL_INVITE',
    force: true,
    skipDedup: true,
    skipQualityGate: true,
    allowOwnInvite: true
  }, { priority: true, bypassLimit: true });
  logEntry('MANUAL', '🎁 Convite de indicação orgânica enfileirado para o Grupo VIP');
  res.json({ ok: true, queued: true, message: 'Convite de indicação enfileirado no Grupo VIP!' });
});

app.post('/api/instagram/generate-pack', requireApiAuth, async (req, res) => {
  try {
    const count = Math.min(6, Math.max(2, parseInt(req.body?.count, 10) || 4));
    const pack = await generateDailyInstagramPack({ count });
    logEntry('INSTAGRAM', `📸 Pack Instagram diário gerado (${pack.dealCount} ofertas, ${pack.storyFiles.length} Stories, ${pack.carouselFiles.length} Carrossel${pack.reelsFile ? ', Reels MP4' : ''})`);
    res.json(pack);
  } catch (err) {
    logEntry('ERROR', `Erro ao gerar Pack Instagram: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

// Registro enxuto de rotas de marcas parceiras (todas via DispatchQueue + limite seguro)
const BRAND_TRIGGER_ROUTES = [
  { paths: ['/api/trigger-nike', '/api/send-nike'], store: 'Nike', key: 'nike', fn: getSpecificNikeDeal },
  { paths: ['/api/trigger-amazon'], store: 'Amazon', key: 'amazon', fn: getSpecificAmazonDeal, defaultCount: 2 },
  { paths: ['/api/trigger-ml'], store: 'Mercado Livre', key: 'ml', fn: getSpecificMLDeal },
  { paths: ['/api/trigger-kabum'], store: 'KaBuM!', key: 'kabum', fn: getSpecificKabumDeal },
  { paths: ['/api/trigger-olympikus'], store: 'Olympikus', key: 'olympikus', fn: getSpecificOlympikusDeal },
  { paths: ['/api/trigger-clovis'], store: 'Clovis Calçados', key: 'clovis', fn: getSpecificClovisDeal },
  { paths: ['/api/trigger-lego'], store: 'Lego Brasil', key: 'lego', fn: getSpecificLegoDeal },
  { paths: ['/api/trigger-ninja'], store: 'Shark-Ninja', key: 'ninja', fn: getSpecificNinjaDeal },
  { paths: ['/api/trigger-underarmour'], store: 'Under Armour', key: 'underArmour', fn: getSpecificUnderArmourDeal },
  { paths: ['/api/trigger-hope'], store: 'Hope Lingerie', key: 'hope', fn: getSpecificHopeDeal },
  { paths: ['/api/trigger-lacoste'], store: 'Lacoste Brasil', key: 'lacoste', fn: getSpecificLacosteDeal },
  { paths: ['/api/trigger-lg'], store: 'LG Brasil', key: 'lg', fn: getSpecificLGDeal },
  { paths: ['/api/trigger-ali', '/api/trigger-aliexpress', '/api/send-ali', '/api/send-aliexpress'], store: 'AliExpress', key: 'aliexpress', fn: getSpecificAliExpressDeal },
  { paths: ['/api/trigger-cea'], store: 'C&A Brasil', key: 'cea', fn: getSpecificCeaDeal },
  { paths: ['/api/trigger-stanley'], store: 'Stanley Brasil', key: 'stanley', fn: getSpecificStanleyDeal },
  { paths: ['/api/trigger-decathlon'], store: 'Decathlon Brasil', key: 'decathlon', fn: getSpecificDecathlonDeal },
  { paths: ['/api/trigger-venancio'], store: 'Drogaria Venancio', key: 'venancio', fn: getSpecificVenancioDeal },
  { paths: ['/api/trigger-puma', '/api/send-puma'], store: 'Puma', key: 'puma', fn: getSpecificPumaDeal },
  { paths: ['/api/trigger-giuliana', '/api/trigger-gflores', '/api/send-giuliana'], store: 'Giuliana Flores', key: 'giuliana', fn: getSpecificGiulianaDeal },
  { paths: ['/api/trigger-mizuno', '/api/send-mizuno'], store: 'Mizuno', key: 'mizuno', fn: getSpecificMizunoDeal },
  { paths: ['/api/trigger-havaianas', '/api/send-havaianas'], store: 'Havaianas', key: 'havaianas', fn: getSpecificHavaianasDeal }
];

for (const route of BRAND_TRIGGER_ROUTES) {
  app.all(route.paths, requireApiAuth, (req, res) => {
    const count = clampBatchCount(req.query.count || req.body?.count || route.defaultCount || 1, route.defaultCount || 1);
    res.json({ ok: true, queued: true, store: route.store, count, message: `Enfileiramento de ${count} oferta(s) ${route.store} iniciado!` });
    dispatchBrandBatch(route.key, route.fn, count).catch((e) => logEntry('ERROR', `Erro no disparo ${route.store}: ${e.message}`));
  });
}

app.get('/api/trigger-git-sync', requireApiAuth, async (req, res) => {
  try {
    const result = await runGitSync();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/sync-awin-api', requireApiAuth, async (req, res) => {
  try {
    const result = await syncAwinPromotions();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Endpoint diagnóstico KaBuM protegido contra SSRF (restrito estritamente a kabum.com.br)
app.get('/api/debug-kabum', requireApiAuth, async (req, res) => {
  const target = String(req.query.url || 'https://www.kabum.com.br/produto/509367');
  try {
    const parsed = new URL(target);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || !(host === 'kabum.com.br' || host.endsWith('.kabum.com.br'))) {
      return res.status(400).json({ error: 'Domínio não permitido. Apenas URLs HTTPS da kabum.com.br são aceitas.' });
    }
    if (!(await isSafePublicUrlAsync(target))) {
      return res.status(403).json({ error: 'Destino bloqueado por proteção anti-SSRF.' });
    }
    const r = await axios.get(target, {
      timeout: 8000,
      maxRedirects: 0,
      validateStatus: () => true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'text/html,application/xhtml+xml'
      }
    });
    res.json({ statusCode: r.status, location: r.headers.location || null, preview: String(r.data || '').substring(0, 400) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/test-kabum', requireApiAuth, async (req, res) => {
  try {
    const idx = parseInt(req.query.i || '0', 10);
    const deal = await getSpecificKabumDeal(idx);
    if (!deal) return res.status(404).json({ error: 'Oferta KaBuM não encontrada' });
    dispatchQueue.enqueue({
      type: deal.imageUrl ? 'image' : 'text',
      imageUrl: deal.imageUrl,
      text: deal.text,
      title: deal.title,
      store: deal.store,
      url: deal.url,
      source: 'TEST_KABUM',
      force: true,
      skipDedup: true
    }, { priority: true, bypassLimit: true });
    res.json({ ok: true, queued: true, store: deal.store, title: deal.title, imageUrl: deal.imageUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/groups', requireApiAuth, async (req, res) => {
  if (!waSocket) return res.json({ error: 'Socket offline' });
  try {
    const groups = await waSocket.groupFetchAllParticipating();
    const list = Object.values(groups).map((g) => ({
      id: g.id,
      subject: g.subject,
      participantsCount: g.participants?.length || 0,
      isTarget: g.id === groupJid
    }));
    res.json({ activeGroupJid: groupJid, count: list.length, groups: list });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/group-details', requireApiAuth, async (req, res) => {
  if (!waSocket) return res.status(503).json({ error: 'Socket offline' });
  const target = req.query.jid || groupJid;
  if (!target) return res.status(400).json({ error: 'Nenhum JID fornecido' });
  try {
    const meta = await waSocket.groupMetadata(target);
    const myId = waSocket.user?.id ? waSocket.user.id.split(':')[0] : null;
    const meParticipant = meta.participants?.find((p) => myId && p.id.startsWith(myId));
    res.json({
      id: meta.id,
      subject: meta.subject,
      owner: maskSensitiveData(meta.owner || ''),
      creation: meta.creation,
      desc: meta.desc?.toString(),
      restrict: meta.restrict,
      announce: meta.announce,
      botPhone: maskSensitiveData(myId || ''),
      botIsAdmin: !!(meParticipant && (meParticipant.admin === 'admin' || meParticipant.admin === 'superadmin')),
      participantsCount: meta.participants?.length || 0
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/test-send', requireApiAuth, async (req, res) => {
  if (!waSocket || !isConnected) return res.status(503).json({ error: 'Socket offline ou não conectado' });
  const target = req.query.jid || groupJid;
  const msg = req.query.text || '🧪 Mensagem de Teste PreçoSmart Bot';
  try {
    const result = await waSocket.sendMessage(target, { text: msg });
    if (result?.key?.id && result?.message) messageStore.set(result.key.id, result);
    logEntry('TEST_SEND', `Teste enviado para ${target}, id: ${result?.key?.id}`);
    res.json({ ok: true, target, key: result?.key, status: result?.status });
  } catch (err) {
    logEntry('ERROR', `Erro no teste de envio para ${target}: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/server-health', requireApiAuth, async (req, res) => {
  let diskRoot = null;
  let diskSession = null;
  try {
    if (fs.statfsSync) {
      const sRoot = fs.statfsSync(process.platform === 'win32' ? path.parse(__dirname).root : '/');
      diskRoot = {
        totalGB: ((sRoot.bsize * sRoot.blocks) / 1024 / 1024 / 1024).toFixed(2),
        freeGB: ((sRoot.bsize * sRoot.bfree) / 1024 / 1024 / 1024).toFixed(2),
        availableGB: ((sRoot.bsize * sRoot.bavail) / 1024 / 1024 / 1024).toFixed(2)
      };
      if (fs.existsSync(SESSION_DIR)) {
        const sSess = fs.statfsSync(SESSION_DIR);
        diskSession = {
          totalGB: ((sSess.bsize * sSess.blocks) / 1024 / 1024 / 1024).toFixed(2),
          freeGB: ((sSess.bsize * sSess.bfree) / 1024 / 1024 / 1024).toFixed(2),
          availableGB: ((sSess.bsize * sSess.bavail) / 1024 / 1024 / 1024).toFixed(2)
        };
      }
    }
  } catch (e) { diskRoot = { error: e.message }; }

  let sessionFilesCount = 0;
  let sessionSizeBytes = 0;
  try {
    if (fs.existsSync(SESSION_DIR)) {
      const files = fs.readdirSync(SESSION_DIR);
      sessionFilesCount = files.length;
      for (const f of files) {
        try { sessionSizeBytes += fs.statSync(path.join(SESSION_DIR, f)).size; } catch (_) {}
      }
    }
  } catch (_) {}

  res.json({
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    os: {
      platform: process.platform,
      arch: process.arch,
      totalMemMB: Math.round(os.totalmem() / 1024 / 1024),
      freeMemMB: Math.round(os.freemem() / 1024 / 1024),
      loadAvg: os.loadavg ? os.loadavg() : []
    },
    processMemoryMB: {
      rss: Math.round(process.memoryUsage().rss / 1024 / 1024),
      heapTotal: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
      heapUsed: Math.round(process.memoryUsage().heapUsed / 1024 / 1024)
    },
    disk: { root: diskRoot, sessionDisk: diskSession },
    storage: {
      hasMongoUri: !!process.env.MONGO_URI,
      sessionDirExists: fs.existsSync(SESSION_DIR),
      sessionFilesCount,
      sessionSizeMB: (sessionSizeBytes / 1024 / 1024).toFixed(2),
      lockPath: LOCK_PATH,
      lockOwner: globalSessionLock ? globalSessionLock.isOwner : false
    },
    whatsapp: {
      connected: isConnected,
      targetGroup: TARGET_GROUP,
      groupJid,
      queueLength: dispatchQueue.length,
      hourlySentCount: dispatchQueue.getHourlySentCount(),
      dedupEntries: defaultDedupStore.size
    },
    recentErrors: messageLog.filter((l) => l.type === 'ERROR' || l.type === 'WARN' || l.type === 'FATAL').slice(0, 15)
  });
});

app.post('/api/set-instagram-webhook', requireApiAuth, (req, res) => {
  const { webhookUrl } = req.body || {};
  if (webhookUrl && isSafePublicUrl(webhookUrl)) {
    instagramWebhookUrl = webhookUrl;
    logEntry('INSTAGRAM', 'Webhook do Instagram atualizado.');
    return res.json({ ok: true, webhookUrl });
  }
  res.status(400).json({ error: 'URL do webhook ausente ou inválida' });
});

app.post('/api/instagram/post-now', requireApiAuth, async (req, res) => {
  try {
    const out = await sendInstagramAutoPost('MANUAL_API');
    if (!out.ok) return res.status(400).json(out);
    return res.json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/instagram/agents', requireApiAuth, (req, res) => {
  try {
    res.json({
      ok: true,
      totalAgents: INSTAGRAM_VIRAL_AGENTS.length,
      roster: INSTAGRAM_VIRAL_AGENTS,
      state: loadAgentsState()
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/instagram/memory', requireApiAuth, (req, res) => {
  try {
    const memory = loadLearningMemory();
    const nextSel = selectNextInstagramMethod();
    res.json({
      ok: true,
      memory,
      nextSelection: {
        metodo_id: nextSel.metodo_id,
        agente: nextSel.agente,
        formato: nextSel.formato,
        modo: nextSel.modo,
        variacao_controlada: nextSel.variacao_controlada,
        motivo_escolha: nextSel.motivo_escolha,
        o_que_mudou_proximo_ciclo: nextSel.o_que_mudou_proximo_ciclo
      }
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/auth-debug', requireApiAuth, async (req, res) => {
  const client = getMongoClient();
  if (!client) return res.json({ storage: 'local', isConnected });
  try {
    const coll = client.db(process.env.MONGO_DB_NAME || 'precosmart').collection('auth_info');
    const totalDocs = await coll.countDocuments();
    const credsDoc = await coll.findOne({ _id: 'creds' });
    const sampleKeys = await coll.find({}, { projection: { _id: 1, updatedAt: 1, encryptedPayload: 1 } }).limit(10).toArray();
    res.json({
      totalDocs,
      hasCreds: !!credsDoc,
      credsHasEncryptedPayload: !!credsDoc?.encryptedPayload,
      sampleKeys: sampleKeys.map((k) => ({ id: k._id, isEncrypted: !!k.encryptedPayload, updatedAt: k.updatedAt }))
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Reset administrativo de sessão (NÃO remove logs/session.lock!)
app.post('/api/reset-session', requireApiAuth, async (req, res) => {
  try {
    logEntry('AUTH', '⚠️ Reset manual de sessão solicitado via API protegida...');
    const client = getMongoClient();
    if (client) {
      await client.db(process.env.MONGO_DB_NAME || 'precosmart').collection('auth_info').deleteMany({});
      logEntry('AUTH', '🗑️ Coleção auth_info apagada do MongoDB com sucesso!');
    }
    if (fs.existsSync(SESSION_DIR)) {
      fs.rmSync(SESSION_DIR, { recursive: true, force: true });
      logEntry('AUTH', '🗑️ Pasta de sessão local removida (trava logs/session.lock preservada)!');
    }
    isConnected = false;
    qrCodeDataUrl = null;
    reconnectAttempts = 0;
    if (waSocket) {
      try { waSocket.ev.removeAllListeners(); waSocket.end(); } catch (_) {}
      waSocket = null;
    }
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      connectWhatsApp().catch((e) => logEntry('FATAL', e.message));
    }, 1500);
    res.json({ ok: true, message: 'Sessão resetada com sucesso! Conecte-se novamente via QR Code.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Keep-Alive para Render.com ───────────────────────────────────────────────
function startKeepAlive() {
  if (!process.env.RENDER && !process.env.RENDER_EXTERNAL_URL) {
    logEntry('BOOT', 'Keep-alive desativado (execução local, fora do Render).');
    return;
  }
  const externalUrl = process.env.RENDER_EXTERNAL_URL || 'https://precosmart-b8pg.onrender.com';
  const pingUrl = `${externalUrl.replace(/\/+$/, '')}/api/health`;
  const PING_INTERVAL_MS = 4 * 60 * 1000;

  keepAliveTimer = setInterval(() => {
    try {
      const u = new URL(pingUrl);
      const client = u.protocol === 'https:' ? https : http;
      const req = client.get(pingUrl, { headers: { 'User-Agent': 'PrecoSmart-KeepAlive/3.0' }, timeout: 15000 }, (res) => {
        res.resume();
        if (res.statusCode !== 200) logEntry('WARN', `Auto-ping status: ${res.statusCode}`);
      });
      req.on('error', (err) => logEntry('WARN', `Auto-ping falhou: ${err.message}`));
      req.on('timeout', () => req.destroy());
    } catch (e) {
      logEntry('WARN', `Erro no keep-alive: ${e.message}`);
    }
  }, PING_INTERVAL_MS);
  if (typeof keepAliveTimer.unref === 'function') keepAliveTimer.unref();
  logEntry('BOOT', `Keep-alive ativo: auto-ping a cada 4 min em ${pingUrl}`);
}

// ── Agendamentos Diários (config/schedules.json + anti-ban + modo noturno) ───
function enqueueScheduledOffer(label, productFn) {
  if (!isAutoPilotActive || isNightQuietHours()) {
    logEntry('SKIP', `[${label}] Envio automático pausado ou modo noturno ativo`);
    return;
  }
  if (!isConnected || getTargetJids().length === 0) {
    logEntry('SKIP', `[${label}] Bot offline ou grupo não encontrado`);
    return;
  }
  try {
    const product = productFn();
    if (!product) return;
    const caption = buildOfferMessage(product);
    enqueueProductOffer(product, caption, { source: `CRON_${label}`, force: false });
    logEntry('CRON', `[${label}] Enfileirada oferta agendada: ${product.title}`);
  } catch (err) {
    logEntry('ERROR', `[${label}] ${err.message}`);
  }
}

function setupCronJobs() {
  if (cronJobsInitialized) return;
  cronJobsInitialized = true;

  const cfg = loadSchedulesConfig();
  const tz = getEffectiveTimezone(process.env);
  const crons = cfg.dailyCrons || {};
  const addCron = (expr, fn) => {
    if (!expr || !cron.validate(expr)) return;
    scheduledCronTasks.push(cron.schedule(expr, fn, { timezone: tz }));
  };

  // 09:00 — Resumo matinal
  addCron(crons.morningSummary || '0 9 * * *', () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    dispatchQueue.enqueue({
      type: 'text',
      text: buildMorningMessage(),
      title: 'Resumo Matinal',
      source: 'CRON_09h',
      skipDedup: true,
      skipQualityGate: true
    });
  });

  // 08:00 — Geração automática diária do Reels Top 3 Terabyte (NVENC) na pasta marketing/
  addCron(crons.dailyMarketingPack || '0 8 * * *', async () => {
    if (String(process.env.ENABLE_DAILY_CONTENT_CRON || 'false').toLowerCase() !== 'true') return;
    try {
      const res = await generateTerabyteReelsVideo();
      if (res && res.ok) {
        logEntry('MARKETING', `🎬 Reels diário Terabyte renderizado (${res.video.encoder}, ${res.video.durationSec}s): ${res.video.path}`);
        await sendOwnerPrivateMessage(
          `🎬 *REELS DIÁRIO TERABYTE PRONTO PARA POSTAR!*\n\n` +
          `📁 Vídeo: \`07_Reels_Top3_Hardware_Terabyte.mp4\` (${res.video.durationSec}s)\n` +
          `📝 Legenda + Direct: \`LEGENDA_REELS_TERABYTE.txt\`\n` +
          `📂 Pasta: \`marketing/videos-prontos\``
        );
      }
    } catch (err) {
      logEntry('WARN', `Falha ao gerar Reels diário às 08h: ${err.message}`);
    }
  });

  // 09:30 — Enquete interativa diária (aumenta engajamento e retenção orgânica no grupo)
  addCron(crons.dailyPoll || '30 9 * * *', () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    dispatchQueue.enqueue({
      type: 'poll',
      poll: buildDailyEngagementPoll(),
      title: 'Enquete Interativa Matinal',
      source: 'CRON_09h30_POLL',
      skipDedup: true,
      skipQualityGate: true
    });
  });

  // Dias 1 e 15 às 10:00 — Lembrete automático de resgate da TerabyteShop (regra de expiração de 60 dias!)
  addCron(crons.terabyteRedemptionReminder || '0 10 1,15 * *', async () => {
    const msgReminder =
      `⏰ *LEMBRETE TERABYTESHOP — RESGATE DE COMISSÕES (REGRA DOS 60 DIAS)* 🧡\n\n` +
      `Passe no seu Painel de Parceiros Terabyte para verificar comissões liberadas e resgatar antes do prazo de *60 dias* (após 60 dias sem resgate elas expiram!):\n\n` +
      `🔗 https://www.terabyteshop.com.br/Parceiro.obj#comissoes\n\n` +
      `💡 _Dica: após converter em crédito na loja, o crédito nunca expira; no CNPJ, o resgate via PIX cai em até 7 dias úteis com NFS-e (ISSQN 17.26)._`;
    await sendOwnerPrivateMessage(msgReminder);
    notifyAdmin('TERABYTE_REMINDER', 'Lembrete quinzenal de resgate TerabyteShop (60 dias) enviado ao administrador.').catch(() => {});
  });

  // 11:00 — Vitrine Oficial de Departamentos Shopee (30 links de 3% sem validade)
  addCron(crons.shopeeCategories || '0 11 * * *', () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    dispatchQueue.enqueue({
      type: 'text',
      text: buildShopeeCategoriesShowcaseMessage({ full: false }),
      title: 'Vitrine Departamentos Shopee',
      store: 'Shopee Categorias',
      source: 'CRON_11h_SHOPEE_CATS',
      skipDedup: true,
      skipQualityGate: true
    });
  });

  // 12:00 — Almoço
  addCron(crons.lunchOffer || '0 12 * * *', () => {
    enqueueScheduledOffer('12h', () => getProductByCategories(['Smartphones', 'E-readers & Tablets', 'Smartwatches', 'Saúde & Beleza', 'Supermercado']));
  });

  // 12:30 e 19:00 — Rodada Relâmpago VIP (exclusividade + urgência real + 1 oferta prioritária)
  const scheduleFlashRound = (label, cronTag) => async () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    dispatchQueue.enqueue({
      type: 'text',
      text: buildFlashRoundAnnouncement(label),
      title: label,
      source: cronTag,
      skipDedup: true,
      skipQualityGate: true,
      allowOwnInvite: true
    });
    try {
      const topDeal = await pickNextMultiCatalogCandidate();
      if (topDeal && (topDeal.text || topDeal.formattedText || topDeal.caption)) {
        dispatchQueue.enqueue({
          type: topDeal.imageUrl ? 'image' : 'text',
          imageUrl: topDeal.imageUrl || null,
          text: topDeal.text || topDeal.formattedText || topDeal.caption,
          title: topDeal.title,
          store: topDeal.store,
          url: topDeal.url || topDeal.affiliateUrl,
          canonicalIds: topDeal.rawUrl ? [extractCanonicalId(topDeal.rawUrl)].filter(Boolean) : [],
          keyword: topDeal.title,
          source: `${cronTag}_DEAL`,
          _rotationMeta: topDeal._rotationMeta || null
        }, { priority: true });
      }
    } catch (err) {
      logEntry('WARN', `Erro ao selecionar oferta prioritária (${cronTag}): ${err.message}`);
    }
  };
  addCron(crons.flashRound12h30 || '30 12 * * *', scheduleFlashRound('RODADA RELÂMPAGO DO ALMOÇO', 'CRON_12h30_FLASH_ROUND'));
  addCron(crons.flashRound19h || '0 19 * * *', scheduleFlashRound('RODADA RELÂMPAGO DA NOITE', 'CRON_19h_FLASH_ROUND'));

  // 13:00 — Boletim Diário de Cupons Ativos AWIN (somente cupons válidos com código!)
  addCron(crons.dailyVoucherBulletin || '0 13 * * *', () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    const msgText = buildVoucherBulletinMessage({ limit: 6 });
    if (!msgText) return;
    dispatchQueue.enqueue({
      type: 'text',
      text: msgText,
      title: 'Boletim Diário de Cupons Ativos',
      store: 'Cupons AWIN',
      source: 'CRON_13h_CUPONS',
      skipDedup: true,
      skipQualityGate: true
    });
  });

  // 14:00 e 15:00 — Achadinhos Shopee (prioriza ofertas ao vivo com Comissão Extra via Open API + fallback 109k)
  const scheduleShopeeSlot = (label) => async () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    try {
      const liveOrCatalogDeal = await getSpecificShopeeDeal();
      if (liveOrCatalogDeal && liveOrCatalogDeal.text) {
        dispatchQueue.enqueue({
          type: liveOrCatalogDeal.imageUrl ? 'image' : 'text',
          imageUrl: liveOrCatalogDeal.imageUrl || null,
          text: liveOrCatalogDeal.text,
          title: liveOrCatalogDeal.title,
          store: liveOrCatalogDeal.store || 'Shopee Oficial',
          url: liveOrCatalogDeal.url,
          canonicalIds: liveOrCatalogDeal.rawUrl ? [extractCanonicalId(liveOrCatalogDeal.rawUrl)].filter(Boolean) : [],
          keyword: liveOrCatalogDeal.title,
          source: `CRON_SHOPEE_${label}`
        });
        return;
      }

      const fallbackShopee = PRODUCTS.filter((item) => item.quotes.some((q) => q.store === 'Shopee'));
      const p = getNextShopeeProduct() || fallbackShopee[Math.floor(Math.random() * fallbackShopee.length)];
      if (p) {
        enqueueProductOffer(p, buildOfferMessage(p), { source: `CRON_SHOPEE_${label}` });
      }
    } catch (err) {
      logEntry('ERROR', `Erro no cron Shopee ${label}: ${err.message}`);
    }
  };
  addCron(crons.shopee14h || '0 14 * * *', scheduleShopeeSlot('14h'));
  addCron(crons.shopee15h || '0 15 * * *', scheduleShopeeSlot('15h'));

  // 16:00 — Pausa da tarde
  addCron(crons.afternoonWork || '0 16 * * *', () => {
    enqueueScheduledOffer('16h', () => getProductByCategories(['Notebooks', 'Monitores', 'Periféricos']));
  });

  // 17:30 — Vitrine TikTok Shop
  addCron(crons.tiktokShowcase || '30 17 * * *', () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    const showcaseUrl = process.env.TIKTOK_SHOWCASE_URL || 'https://vt.tiktok.com/ZS9f1p5GPeP6Q-SyLby/';
    dispatchQueue.enqueue({
      type: 'text',
      text: buildTikTokShowcaseMessage(showcaseUrl),
      title: 'Vitrine TikTok Shop',
      source: 'CRON_17h30_TIKTOK',
      skipDedup: true,
      skipQualityGate: true
    });
  });

  // 18:00 — Especial de Natal / Presentes
  addCron(crons.holidayGift || '0 18 * * *', async () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    try { await sendHolidayGiftDeal('CRON-18h'); } catch (err) { logEntry('ERROR', 'Erro no cron 18h: ' + err.message); }
  });

  // 18:30 — Kit Upgrade / Setup Completo Terabyte (Mosaico 2×2 800×800)
  addCron(crons.terabyteKitShowcase || '30 18 * * *', async () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    try {
      const kitDeal = await generateTerabyteKitDeal();
      if (!kitDeal) return;
      dispatchQueue.enqueue({
        type: 'image',
        buffer: kitDeal.buffer,
        skipStandardizeImage: true,
        text: kitDeal.text,
        title: kitDeal.title,
        store: kitDeal.store,
        discountPercent: kitDeal.discountPercent,
        source: 'CRON_18h30_TERABYTE_KIT',
        skipDedup: true
      });
    } catch (err) {
      logEntry('WARN', `Erro no cron Kit Terabyte 18h30: ${err.message}`);
    }
  });

  // 10:30, 15:30 e 20:30 — Postagem Automática no Instagram (@precos.smart via Make Webhook)
  const scheduleInstagramSlot = (label) => async () => {
    if (!isAutoPilotActive || isNightQuietHours() || !instagramWebhookUrl) return;
    try {
      await sendInstagramAutoPost(`CRON_INSTAGRAM_${label}`);
    } catch (err) {
      logEntry('WARN', `Erro no cron Instagram ${label}: ${err.message}`);
    }
  };
  addCron(crons.instagramAuto10h30 || '30 10 * * *', scheduleInstagramSlot('10h30'));
  addCron(crons.instagramAuto15h30 || '30 15 * * *', scheduleInstagramSlot('15h30'));
  addCron(crons.instagramAuto20h30 || '30 20 * * *', scheduleInstagramSlot('20h30'));

  // 19:30 — Lazer / Casa
  addCron(crons.eveningLeisure || '30 19 * * *', () => {
    enqueueScheduledOffer('19h30', () => getProductByCategories(['TV & Vídeo', 'Áudio', 'Câmeras & Drones', 'Casa Inteligente', 'Eletrodomésticos']));
  });

  // 20:00 — Resumo Diário Top 5
  addCron(crons.dailyTop5 || '0 20 * * *', () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    const stats = getAnalyticsSummary();
    if (!stats.topLinks || stats.topLinks.length === 0) return;

    let msgText = `🔥 *OFERTAS MAIS COMPRADAS HOJE!*\n\nMuita gente aproveitou essas promoções hoje. Algumas ainda estão ativas:\n\n`;
    stats.topLinks.slice(0, 5).forEach((l, i) => {
      msgText += `${i + 1}. *${l.title}*\n🔗 ${l.shortUrl || l.targetUrl || ''}\n\n`;
    });
    const vipInviteUrl = `https://chat.whatsapp.com/${GROUP_INVITE_CODE}`;
    msgText += `📲 *Curtiu os achados?* Compartilhe o grupo grátis com 1 amigo:\n🔗 ${vipInviteUrl}\n\nAmanhã tem mais! Fique de olho no radar. 🎯`;

    dispatchQueue.enqueue({
      type: 'text',
      text: msgText,
      title: 'Resumo Top 5 Diário',
      source: 'CRON_20h_TOP5',
      skipDedup: true,
      skipQualityGate: true,
      allowOwnInvite: true
    });
    notifyAdmin('DAILY_REPORT', `Resumo diário enfileirado! Cliques: ${stats.totalClicks} | Links ativos: ${stats.totalLinks}`).catch(() => {});
  });

  // 21:30 — Relatório Diário de Operação por Loja no privado do administrador
  addCron(crons.dailyOwnerReport || '30 21 * * *', async () => {
    const report = buildDailyOwnerReportText();
    await sendOwnerPrivateMessage(report);
    notifyAdmin('DAILY_OWNER_REPORT', report.slice(0, 500)).catch(() => {});
  });

  // 22:00 — Gamers e Hardware (prioriza TerabyteShop com fallback para catálogo gamer)
  addCron(crons.nightGamers || '0 22 * * *', () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours()) return;
    const teraDeal = getSpecificTerabyteDeal();
    if (teraDeal && teraDeal.text) {
      dispatchQueue.enqueue({
        type: teraDeal.imageUrl ? 'image' : 'text',
        imageUrl: teraDeal.imageUrl || null,
        text: teraDeal.text,
        title: teraDeal.title,
        store: teraDeal.store || 'TerabyteShop',
        url: teraDeal.url,
        canonicalIds: [teraDeal.id, extractCanonicalId(teraDeal.rawUrl)].filter(Boolean),
        keyword: teraDeal.title,
        source: 'CRON_22h_TERABYTE'
      });
      return;
    }
    const [top] = getTopDeals(1);
    if (top && top.discPct >= 15) {
      enqueueProductOffer(top, buildFlashSaleMessage(top), { source: 'CRON_22h_FLASH' });
    } else {
      enqueueScheduledOffer('22h', () => getProductByCategories(['Games & Consoles', 'Hardware & PC']));
    }
  });

  // Sondagem automática de aprovação da API do Mercado Livre (a cada 30 min — ativa sozinho ao sair de "Em revisão"!)
  addCron('*/30 * * * *', async () => {
    if (!isMlApiConfigured()) return;
    try {
      const check = await checkMlApprovalAndActivate();
      if (check.newlyApproved) {
        logEntry('ML_API', '🎉 App PreçoSmart APROVADO em Produção no Mercado Livre! Radar oficial, /buscarml e /mlflash ativados automaticamente!');
        notifyAdmin(
          'ML_APPROVED',
          `🎉 *API DO MERCADO LIVRE APROVADA EM PRODUÇÃO!*\n\n` +
          `✅ Token automático *Client Credentials* já está ATIVO!\n` +
          `✅ Radar oficial de descontos, \`/buscarml\` e \`/mlflash\` já estão rodando!\n\n` +
          (check.authorizeUrl ? `🔐 Opcional (conectar conta OAuth PKCE): ${check.authorizeUrl}` : '')
        ).catch(() => {});
      }
    } catch (_) {}
  });

  // Caçador Relâmpago Mercado Livre (11h15, 15h15 e 19h15 — horários de pico de vendas no Brasil!)
  addCron(crons.mlFlashHunter || '15 11,15,19 * * *', async () => {
    if (!isConnected || !isAutoPilotActive || isNightQuietHours() || !isMlApiConfigured()) return;
    try {
      const aggressive = await huntAggressiveMlDeals({ limit: 5, minDiscount: 25, forceRefresh: true });
      const top = aggressive[0];
      if (!top) return;
      const enq = dispatchQueue.enqueue({
        type: top.imageUrl ? 'image' : 'text',
        imageUrl: top.imageUrl || null,
        text: top.formattedText,
        title: top.title,
        store: top.store || 'Mercado Livre FULL',
        url: top.affiliateUrl,
        canonicalIds: top.canonicalId ? [top.canonicalId] : [],
        keyword: top.title,
        source: 'CRON_ML_FLASH'
      });
      if (enq.accepted) {
        logEntry('ML_FLASH', `⚡ Caçador ML Relâmpago enfileirou: ${top.title} (-${top.discPct}% OFF)`);
      }
    } catch (err) {
      logEntry('WARN', `Caçador ML Relâmpago indisponível: ${err.message}`);
    }
  });

  // Segunda-feira 04:30 — Sync Semanal do Feed AWIN + Hot-Reload seguro via reloadCatalog()
  addCron(crons.weeklyAwinFeedSync || '30 4 * * 1', async () => {
    if (!process.env.AWIN_FEED_API_KEY) {
      logEntry('FEED_SYNC', 'Pulado: AWIN_FEED_API_KEY não configurada.');
      return;
    }
    logEntry('FEED_SYNC', 'Iniciando sincronização semanal do catálogo AWIN...');
    try {
      const syncScript = path.join(__dirname, 'scripts', 'awin_feed_sync.js');
      const havaianasScript = path.join(__dirname, 'scripts', 'crawl_havaianas.js');
      await new Promise((resolve) => {
        execFile(process.execPath, [syncScript], { timeout: 5 * 60 * 1000 }, (err) => {
          if (err) logEntry('FEED_SYNC_WARN', 'Aviso no feed sync: ' + err.message);
          resolve();
        });
      });
      if (fs.existsSync(havaianasScript)) {
        await new Promise((resolve) => {
          execFile(process.execPath, [havaianasScript], { timeout: 3 * 60 * 1000 }, (err) => {
            if (err) logEntry('FEED_SYNC_WARN', 'Aviso no sync Havaianas: ' + err.message);
            resolve();
          });
        });
      }
      const reloaded = reloadCatalog();
      if (reloaded) {
        logEntry('FEED_SYNC', '✅ Catálogo AWIN recarregado em memória via reloadCatalog().');
        notifyAdmin('FEED_SYNC', '✅ Catálogo AWIN atualizado e recarregado automaticamente!').catch(() => {});
      }
    } catch (syncErr) {
      logEntry('FEED_SYNC_ERROR', 'Falha na sincronização semanal: ' + syncErr.message);
      notifyAdmin('FEED_SYNC_ERROR', '⚠️ Falha no sync AWIN: ' + syncErr.message).catch(() => {});
    }
  });

  logEntry('CRON', `Agendamentos carregados de config/schedules.json (${scheduledCronTasks.length} jobs ativos, tz=${tz})`);
}

// ── Baileys WhatsApp ─────────────────────────────────────────────────────────
async function findGroupJid(sock) {
  const targetEnv = (process.env.WA_GROUP_JID || '').trim();
  if (targetEnv) {
    groupJid = targetEnv.split(',')[0].trim();
    logEntry('GROUP', `Grupo oficial confirmado via env: (${groupJid})`);
    return;
  }

  const groups = await sock.groupFetchAllParticipating();

  if (GROUP_INVITE_CODE) {
    try {
      const inviteInfo = await sock.groupGetInviteInfo(GROUP_INVITE_CODE);
      if (inviteInfo?.id) {
        const expectedJid = inviteInfo.id.includes('@g.us') ? inviteInfo.id : `${inviteInfo.id}@g.us`;
        groupJid = expectedJid;
        logEntry('GROUP', `🎯 Grupo VIP identificado via convite: "${inviteInfo.subject}" (${groupJid})`);
        if (!groups[groupJid]) {
          try { await sock.groupAcceptInvite(GROUP_INVITE_CODE); } catch (_) {}
        }
        return;
      }
    } catch (_) {}
  }

  const match = Object.values(groups).find((g) => g.subject === TARGET_GROUP || g.subject.toLowerCase().includes('preçosmart'));
  if (match) {
    groupJid = match.id;
    logEntry('GROUP', `Grupo encontrado: "${match.subject}" (${groupJid})`);
    return;
  }

  if (GROUP_INVITE_CODE) {
    try {
      groupJid = await sock.groupAcceptInvite(GROUP_INVITE_CODE);
      logEntry('GROUP', `✅ Entrou no grupo via convite! JID: ${groupJid}`);
    } catch (err) {
      logEntry('ERROR', `Falha ao entrar no grupo via convite: ${err.message}`);
    }
  }
}

function isOwnerMessage(msg, remoteJid) {
  if (msg?.key?.fromMe) return true;
  const rawOwners = process.env.OWNER_NUMBER || '';
  const ownerList = rawOwners.split(/[,;\s]+/).map((n) => n.replace(/[^0-9]/g, '')).filter(Boolean);
  if (ownerList.length === 0) return false;
  const senderPhoneLocal = (msg?.key?.participant || remoteJid || '').replace(/[^0-9]/g, '');
  if (!senderPhoneLocal) return false;
  return ownerList.some((owner) => senderPhoneLocal === owner || (owner.length >= 10 && senderPhoneLocal.endsWith(owner)));
}

async function handleOwnerShopeeCommand(sock, msg, remoteJid, text) {
  const cmdId = msg?.key?.id || `${remoteJid}:${text}:${Math.floor(Date.now() / 5000)}`;
  if (processedCommandIds.has(cmdId)) return;
  processedCommandIds.set(cmdId, true);

  const reply = async (body) => {
    try {
      await sock.sendMessage(remoteJid, { text: body }, { quoted: msg });
    } catch (e) {
      logEntry('WARN', `Falha ao responder comando admin: ${e.message}`);
    }
  };

  if (!isShopeeApiConfigured()) {
    await reply('⚠️ *Shopee Open API* não está configurada no `.env` (`SHOPEE_APP_ID` / `SHOPEE_SECRET`).');
    return;
  }

  const trimmed = text.trim();
  const low = trimmed.toLowerCase();

  try {
    // 1. /comissoes [dias] ou /shopee comissoes [dias]
    const commMatch = trimmed.match(/^\/(?:comiss[oõ]es|shopee\s+comiss[oõ]es)(?:\s+(\d+))?$/i);
    if (commMatch) {
      const days = Math.min(90, Math.max(1, parseInt(commMatch[1], 10) || 7));
      const report = await fetchConversionReport({ days, limit: 50 });
      await reply(formatShopeeCommissionSummaryText(report));
      logEntry('ADMIN_CMD', `Comando /comissoes (${days}d) executado`);
      return;
    }

    // 2. /shopee ajuda
    if (/^\/shopee\s+(?:ajuda|help|\?)$/i.test(trimmed)) {
      await reply(
        `⚡ *COMANDOS ADMIN — PREÇOSMART*\n\n` +
        `🛍️ *Shopee Open API:*\n` +
        `• \`/shopee\` | \`/shopee postar\` | \`/shopee <link>\` | \`/shopee buscar <termo>\`\n` +
        `• \`/comissoes [dias]\` — Comissões reais Shopee\n` +
        `• \`/shopee categorias\` — Prévia da vitrine de departamentos Shopee (3%)\n` +
        `• \`/shopee categorias todas\` — Lista todos os 30 links de categoria\n` +
        `• \`/shopee categorias postar\` — Dispara vitrine de departamentos no Grupo VIP\n\n` +
        `🧡 *TerabyteShop (269 links com tag precosterabyte):*\n` +
        `• \`/terabyte\` | \`/terabyte postar\` | \`/terabyte <termo>\` | \`/terabyte status\`\n` +
        `• \`/kit [setup|upgrade|gpu|office]\` | \`/kit postar\` — Kit 4 peças com mosaico 2×2\n\n` +
        `🎟️ *Cupons & Busca Instantânea:*\n` +
        `• \`/cupons [loja]\` | \`/cupons postar\` — Boletim de cupons AWIN válidos\n` +
        `• \`!quero <produto>\` (público no grupo) ou \`/quero <produto>\` — Busca multi-loja\n\n` +
        `📊 *Operação:*\n` +
        `• \`/resumo\` — Relatório de entregas de hoje por loja e saúde do bot\n\n` +
        `🟡 *Mercado Livre:*\n` +
        `• \`/ml\` — Prévia ao vivo ML\n` +
        `• \`/ml postar\` — Dispara oferta ML no Grupo VIP\n` +
        `• \`/ml <link>\` — Converte meli.la/social/MLB + copy pronta\n` +
        `• \`/buscarml <produto>\` — Busca melhores descontos ML (ou \`/buscarml postar <produto>\`)\n` +
        `• \`/mlflash\` — Caçador Relâmpago ML (≥25% OFF + FULL)\n` +
        `• \`/mlstatus\` — Status da API ML, PKCE, Webhook e link OAuth\n\n` +
        `📦 *Amazon Prime (Acelerar 10 vendas):*\n` +
        `• \`/amazon\` — Prévia Amazon Prime barato\n` +
        `• \`/amazon postar\` — Dispara oferta Amazon no Grupo VIP\n` +
        `• \`/amazon <link>\` — Converte para /dp/ASIN?tag=precosmartapp-20\n\n` +
        `🚀 *Crescimento Orgânico & Instagram:*\n` +
        `• \`/enquete\` — Dispara enquete interativa no Grupo VIP\n` +
        `• \`/convite\` — Dispara convite viral de indicação no Grupo VIP\n` +
        `• \`/insta\` — Gera Pack Instagram hoje (Stories + Carrossel + Reels + Legenda)\n` +
        `• \`/instagentes\` — Status dos 12 Agentes de Crescimento Viral no Instagram\n` +
        `• \`/videoagentes\` — Status dos 5 Agentes Especializados em Vídeo Comercial\n` +
        `• \`/fbagentes\` — Status dos 5 Agentes Especializados em Facebook (Preços Smart)\n` +
        `• \`/redesagentes\` — Central de todos os agentes por rede social (27 agentes)\n` +
        `• \`/instamemoria\` — Memória de aprendizado e quarentena do Instagram\n` +
        `• \`/postarinsta\` — Dispara agora 1 ciclo dos agentes (Instagram + Facebook)`
      );
      return;
    }

    // 3. /shopee categorias [todas | postar]
    if (/^\/shopee\s+categorias?(?:\s|$)/i.test(trimmed)) {
      if (/postar|lan[cç]ar|disparar/i.test(trimmed)) {
        if (getTargetJids().length === 0) {
          await reply('⚠️ Nenhum grupo VIP configurado para disparo.');
          return;
        }
        const full = /todas|all|completo/i.test(trimmed);
        const textMsg = buildShopeeCategoriesShowcaseMessage({ full });
        const enq = dispatchQueue.enqueue({
          type: 'text',
          text: textMsg,
          title: 'Vitrine Departamentos Shopee',
          store: 'Shopee Categorias',
          source: 'ADMIN_CMD_SHOPEE_CATS',
          skipDedup: true,
          skipQualityGate: true,
          force: true
        }, { priority: true, bypassLimit: true });
        if (!enq.accepted) {
          await reply(`⚠️ Não enfileirado (${enq.reason}).`);
          return;
        }
        await reply(`✅ *Vitrine de Categorias Shopee enfileirada no Grupo VIP!* (${full ? '30 categorias' : '12 destaques'})`);
        logEntry('ADMIN_CMD', 'Comando /shopee categorias postar executado');
        return;
      }
      const full = /todas|all|completo/i.test(trimmed);
      await reply(
        `${buildShopeeCategoriesShowcaseMessage({ full })}\n\n` +
        `_Envie \`/shopee categorias postar\` para disparar no Grupo VIP ou \`/shopee categorias todas\` para ver os 30 links._`
      );
      return;
    }

    // 3.5 /shopee postar | lancar
    if (/^\/shopee\s+(?:postar|lan[cç]ar|disparar)$/i.test(trimmed)) {
      if (getTargetJids().length === 0) {
        await reply('⚠️ Nenhum grupo VIP configurado para disparo.');
        return;
      }
      const deal = await getSpecificShopeeDeal();
      if (!deal || !deal.text) {
        await reply('⚠️ Nenhuma oferta Shopee qualificada encontrada agora.');
        return;
      }
      const enq = dispatchQueue.enqueue({
        type: deal.imageUrl ? 'image' : 'text',
        imageUrl: deal.imageUrl || null,
        text: deal.text,
        title: deal.title,
        store: deal.store || 'Shopee Oficial',
        url: deal.url,
        canonicalIds: deal.rawUrl ? [extractCanonicalId(deal.rawUrl)].filter(Boolean) : [],
        keyword: deal.title,
        source: 'ADMIN_CMD_SHOPEE',
        force: true
      }, { priority: true, bypassLimit: true });

      if (!enq.accepted) {
        await reply(`⚠️ Não enfileirado (${enq.reason}).`);
        return;
      }
      await reply(
        `✅ *Achadinho Shopee enfileirado para o Grupo VIP!*\n\n` +
        `🛒 *${deal.title}*\n` +
        `💥 Preço: *${deal.price}*\n` +
        `${deal.commissionPct ? `💰 Comissão: *${deal.commissionPct}%*${deal.extraCommissionPct ? ` (+${deal.extraCommissionPct}% extra)` : ''}\n` : ''}` +
        `🔗 ${deal.url}`
      );
      logEntry('ADMIN_CMD', `Comando /shopee postar enfileirou: ${deal.title}`);
      return;
    }

    // 4. /shopee buscar <termo>
    const searchMatch = trimmed.match(/^\/shopee\s+buscar\s+(.+)$/i);
    if (searchMatch) {
      const kw = searchMatch[1].trim();
      const offers = await fetchExtraCommissionOffers({
        keyword: kw,
        limit: 15,
        minCommissionRate: 0.05,
        minRating: 4.5,
        minSales: 10
      });
      if (!offers.length) {
        await reply(`🔍 Nenhum produto qualificado com Comissão Extra encontrado para *"${kw}"*.`);
        return;
      }
      const top3 = offers.slice(0, 3);
      let out = `🔍 *TOP ${top3.length} SHOPEE COMISSÃO EXTRA — "${kw}"*\n\n`;
      for (let i = 0; i < top3.length; i++) {
        const it = top3[i];
        const short = (await generateShopeeShortLink(it.productLink, ['precosmart'], { skipExpand: true })) || it.offerLink;
        const priceFmt = Number(it.salePrice).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const estFmt = Number(it.estCommission).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        out += `*${i + 1}. ${it.title.slice(0, 72)}*\n`;
        out += `💥 ${priceFmt}${it.discPct >= 5 ? ` (${it.discPct}% OFF)` : ''} • ⭐ ${it.rating.toFixed(1)} (${it.sales} vendas)\n`;
        out += `💰 Comissão: *${it.commissionPct}%* (~${estFmt}/venda)\n`;
        out += `🔗 ${short}\n\n`;
      }
      await reply(out.trim());
      logEntry('ADMIN_CMD', `Comando /shopee buscar "${kw}" retornou ${top3.length} itens`);
      return;
    }

    // 5. /shopee <url>
    const urlMatch = trimmed.match(/https?:\/\/[^\s<>]+/i);
    if (low.startsWith('/shopee') && urlMatch) {
      const targetUrl = urlMatch[0];
      if (!/(?:shopee\.com\.br|shp\.ee|shope\.ee)/i.test(targetUrl)) {
        await reply('⚠️ Envie um link válido da Shopee (`shopee.com.br`, `s.shopee.com.br` ou `br.shp.ee`).');
        return;
      }
      const info = await lookupShopeeItemByUrl(targetUrl, ['precosmart']);
      if (!info || !info.shortLink) {
        await reply('⚠️ Não consegui converter esse link na Shopee Open API. Confira se o produto está ativo.');
        return;
      }
      if (info.enriched) {
        const priceFmt = Number(info.salePrice).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const estFmt = Number(info.estCommission).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        await reply(
          `🎯 *RAIO-X SHOPEE + LINK OFICIAL GERADO*\n\n` +
          `🛒 *${info.title}*\n` +
          `🏪 ${info.shopName}\n` +
          `💥 Preço: *${priceFmt}*${info.discPct >= 5 ? ` (${info.discPct}% OFF)` : ''}\n` +
          `⭐ Nota: *${info.rating.toFixed(1)}/5.0* • 📦 ${info.sales} vendas\n` +
          `💰 Comissão: *${info.commissionPct}%* (Extra: ${info.extraCommissionPct}%) → *~${estFmt}/venda*\n\n` +
          `🔗 *Link Curto Oficial:*\n${info.shortLink}`
        );
      } else {
        await reply(`✅ *Link Curto Oficial Shopee Gerado:*\n\n🔗 ${info.shortLink}`);
      }
      logEntry('ADMIN_CMD', `Comando /shopee <url> convertido -> ${info.shortLink}`);
      return;
    }

    // 6. /shopee (sem argumentos -> prévia de achadinho ao vivo)
    if (/^\/shopee$/i.test(trimmed)) {
      const liveDeal = await getNextLiveExtraCommissionDeal();
      if (!liveDeal) {
        await reply('⚠️ Nenhuma oferta ao vivo com Comissão Extra disponível neste instante.');
        return;
      }
      const estFmt = Number(liveDeal.estCommission || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      await reply(
        `⚡ *PRÉVIA SHOPEE COMISSÃO EXTRA* (${liveDeal.commissionPct}% • ~${estFmt}/venda)\n` +
        `_Envie \`/shopee postar\` para disparar no Grupo VIP._\n\n` +
        `${liveDeal.text}`
      );
      logEntry('ADMIN_CMD', `Comando /shopee prévia gerada: ${liveDeal.title}`);
    }
  } catch (err) {
    logEntry('ERROR', `Erro em comando admin Shopee: ${err.message}`);
    await reply(`❌ Erro na Shopee Open API: ${err.message}`);
  }
}

async function handleOwnerMlOrAmazonCommand(sock, msg, remoteJid, text) {
  const cmdId = msg?.key?.id || `${remoteJid}:${text}:${Math.floor(Date.now() / 5000)}`;
  if (processedCommandIds.has(cmdId)) return;
  processedCommandIds.set(cmdId, true);

  const reply = async (body) => {
    try {
      await sock.sendMessage(remoteJid, { text: body }, { quoted: msg });
    } catch (e) {
      logEntry('WARN', `Falha ao responder comando admin: ${e.message}`);
    }
  };

  const trimmed = text.trim();
  const isMl = /^\/(?:ml|buscarml|mlflash|mlstatus|1212|promo1212)(?:\s|$)/i.test(trimmed);

  try {
    if (isMl) {
      // /1212 ou /1212 postar — Radar Especial 12.12 (maiores quedas reais em Shopee + ML + Amazon!)
      if (/^\/(?:1212|promo1212)(?:\s|$)/i.test(trimmed)) {
        const shouldPost = /^\/(?:1212|promo1212)\s+(?:postar|disparar|lan[cç]ar)$/i.test(trimmed);
        const [shpDeals, mlDeals, amzDeals] = await Promise.all([
          isShopeeApiConfigured() ? fetchExtraCommissionOffers({ limit: 4, minCommissionRate: 0.08, minRating: 4.6, minSales: 20 }) : Promise.resolve([]),
          fetchLiveMlDeals({ limit: 4, forceRefresh: true }),
          fetchLiveAmazonDeals({ limit: 4, maxFastTicket: 150, forceRefresh: true })
        ]);

        const topShp = shpDeals[0] || null;
        const topMl = mlDeals[0] || null;
        const topAmz = amzDeals[0] || null;

        if (shouldPost) {
          if (getTargetJids().length === 0) {
            await reply('⚠️ Nenhum grupo VIP configurado.');
            return;
          }
          const queuedNames = [];
          if (topShp) {
            const shortUrl = (await generateShopeeShortLink(topShp.productLink, ['precosmart', '1212'], { skipExpand: true })) || topShp.offerLink;
            if (shortUrl) {
              const enq = dispatchQueue.enqueue({
                type: topShp.imageUrl ? 'image' : 'text',
                imageUrl: topShp.imageUrl || null,
                text: buildLiveShopeeOfferCopy(topShp, shortUrl),
                title: topShp.title,
                store: 'Shopee 12.12',
                url: shortUrl,
                canonicalIds: [topShp.id],
                keyword: topShp.title,
                source: 'EVENT_1212_SHOPEE',
                force: true
              }, { priority: true, bypassLimit: true });
              if (enq.accepted) queuedNames.push(`🟠 Shopee: ${topShp.title.slice(0, 42)} (-${topShp.discPct}% OFF)`);
            }
          }
          for (const item of [topMl, topAmz].filter(Boolean)) {
            const enq = dispatchQueue.enqueue({
              type: item.imageUrl ? 'image' : 'text',
              imageUrl: item.imageUrl || null,
              text: item.formattedText,
              title: item.title,
              store: item.store,
              url: item.affiliateUrl,
              canonicalIds: item.canonicalIds || (item.canonicalId ? [item.canonicalId] : []),
              keyword: item.title,
              source: 'EVENT_1212_LIVE',
              force: true
            }, { priority: true, bypassLimit: true });
            if (enq.accepted) queuedNames.push(`💥 ${item.store}: ${item.title.slice(0, 42)}${item.discountPercent ? ` (-${item.discountPercent}% OFF)` : ''}`);
          }
          await reply(
            queuedNames.length
              ? `🔥 *COMBO ESPECIAL 12.12 ENFILEIRADO NO GRUPO VIP!*\n\n${queuedNames.join('\n')}`
              : '⚠️ Nenhuma oferta 12.12 inédita disponível agora.'
          );
          logEntry('EVENT_1212', `Comando /1212 postar enfileirou ${queuedNames.length} oferta(s)`);
          return;
        }

        const lines = [];
        if (topShp) lines.push(`🟠 *Shopee 12.12:* ${topShp.title}\n   💥 R$ ${topShp.salePrice.toFixed(2).replace('.', ',')} *(-${topShp.discPct}% OFF • Com. ${topShp.commissionPct}%)*`);
        if (topMl) lines.push(`🟡 *Mercado Livre 12.12:* ${topMl.title}\n   💥 R$ ${topMl.priceCurrent || '–'}${topMl.discountPercent ? ` *(-${topMl.discountPercent}% OFF)*` : ''}${topMl.coupon ? ` • 🎟️ \`${topMl.coupon}\`` : ''}`);
        if (topAmz) lines.push(`📦 *Amazon 12.12:* ${topAmz.title}\n   💥 R$ ${topAmz.priceCurrent || '–'}${topAmz.discountPercent ? ` *(-${topAmz.discountPercent}% OFF)*` : ''}${topAmz.coupon ? ` • 🎟️ \`${topAmz.coupon}\`` : ''}`);

        await reply(
          `🔥 *RADAR ESPECIAL 12.12 — MAIORES DESCONTOS AGORA!*\n\n` +
          (lines.length ? lines.join('\n\n') : '⚠️ Carregando novas ofertas 12.12...') +
          `\n\n🚀 _Envie \`/1212 postar\` para disparar esse combo 12.12 direto no Grupo VIP!_`
        );
        return;
      }

      // /mlstatus ou /ml status
      if (/^\/(?:mlstatus|ml\s+status)$/i.test(trimmed)) {
        const st = getMlApiStatus();
        const authUrl = st.configured ? getMlAuthorizeUrl() : null;
        await reply(
          `🟡 *STATUS API MERCADO LIVRE (PREÇOSMART)*\n\n` +
          `• Credenciais \`.env\`: *${st.configured ? 'Configuradas ✅' : 'Pendentes ⚠️'}*\n` +
          `• Modo atual: *${st.mode === 'user_oauth_active' ? 'OAuth 2.0 Ativo ✅' : st.mode === 'client_credentials_active' ? 'Produção Ativa (Client Credentials) ✅' : 'Aguardando aprovação DevCenter ⏳ (Tag azs5603820 ativa)'}*\n` +
          `• Segurança PKCE S256: *${st.pkceEnabled ? 'Ativo ✅' : 'Desativado'}*\n` +
          `• Webhook Notificações: \`${st.notificationsUrl}\`\n` +
          (authUrl ? `\n🔐 *Link OAuth 1-clique (após aprovação):*\n${authUrl}` : '')
        );
        return;
      }

      // /mlflash — Caçador Relâmpago Mercado Livre (≥25% OFF + FULL)
      if (/^\/mlflash(?:\s|$)/i.test(trimmed)) {
        if (getTargetJids().length === 0) {
          await reply('⚠️ Nenhum grupo VIP configurado.');
          return;
        }
        let picked = null;
        if (isMlApiConfigured()) {
          const aggressive = await huntAggressiveMlDeals({ limit: 5, minDiscount: 25, forceRefresh: true });
          picked = aggressive[0] || null;
        }
        if (!picked) {
          const liveDeals = await fetchLiveMlDeals({ limit: 8, forceRefresh: true });
          picked = liveDeals.sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0))[0] || null;
        }
        if (!picked) {
          await reply('⚠️ Nenhuma oferta relâmpago do Mercado Livre disponível agora.');
          return;
        }
        const enq = dispatchQueue.enqueue({
          type: picked.imageUrl ? 'image' : 'text',
          imageUrl: picked.imageUrl || null,
          text: picked.formattedText || picked.text,
          title: picked.title,
          store: picked.store || 'Mercado Livre FULL',
          url: picked.affiliateUrl || picked.url,
          canonicalIds: picked.canonicalId ? [picked.canonicalId] : [],
          keyword: picked.title,
          source: 'ADMIN_CMD_MLFLASH',
          force: true
        }, { priority: true, bypassLimit: true });
        if (!enq.accepted) {
          await reply(`⚠️ Não enfileirado (${enq.reason}).`);
          return;
        }
        await reply(
          `⚡ *OFERTA RELÂMPAGO ML ENFILEIRADA NO GRUPO VIP!*\n\n` +
          `🛒 *${picked.title}*\n` +
          `💥 Preço: *R$ ${picked.priceCurrent || '–'}*${(picked.discPct || picked.discountPercent) ? ` *(-${picked.discPct || picked.discountPercent}% OFF)*` : ''}\n` +
          `🔗 ${picked.affiliateUrl || picked.url}`
        );
        logEntry('ADMIN_CMD', `Comando /mlflash enfileirou: ${picked.title}`);
        return;
      }

      // /buscarml <produto> ou /buscarml postar <produto>
      if (/^\/buscarml(?:\s|$)/i.test(trimmed)) {
        const rest = trimmed.replace(/^\/buscarml\s*/i, '').trim();
        const shouldPost = /^(?:postar|lan[cç]ar|disparar)\s+/i.test(rest);
        const query = rest.replace(/^(?:postar|lan[cç]ar|disparar)\s+/i, '').trim();
        if (!query) {
          await reply(
            `🔎 *USO DO COMANDO \`/buscarml\`:*\n\n` +
            `• \`/buscarml monitor 144hz\` — Lista os 3 melhores descontos reais no ML\n` +
            `• \`/buscarml postar air fryer\` — Já dispara o melhor achado no Grupo VIP com foto HD!`
          );
          return;
        }
        const res = await searchMlProductDeals(query, { limit: 4, minDiscount: 5 });
        if (!res.deals || res.deals.length === 0) {
          await reply(
            `🔎 *Busca Mercado Livre: "${query}"*\n\n` +
            (res.mode === 'awaiting_approval'
              ? `⏳ _O app PreçoSmart ainda está em aprovação no DevCenter (até 3 dias úteis). Assim que aprovar, este comando puxará ofertas com foto e preço automaticamente!_\n\n`
              : `⚠️ Nenhum desconto imediato encontrado para "${query}".\n\n`) +
            `🔗 *Link oficial de busca já com sua tag \`azs5603820\` (pronto pra enviar):*\n${res.searchAffiliateUrl}`
          );
          return;
        }
        if (shouldPost) {
          const top = res.deals[0];
          const enq = dispatchQueue.enqueue({
            type: top.imageUrl ? 'image' : 'text',
            imageUrl: top.imageUrl || null,
            text: top.formattedText,
            title: top.title,
            store: top.store || 'Mercado Livre Oficial',
            url: top.affiliateUrl,
            canonicalIds: top.canonicalId ? [top.canonicalId] : [],
            keyword: top.title,
            source: 'ADMIN_CMD_BUSCARML',
            force: true
          }, { priority: true, bypassLimit: true });
          if (!enq.accepted) {
            await reply(`⚠️ Não enfileirado (${enq.reason}).`);
            return;
          }
          await reply(`🚀 *Melhor achado de "${query}" enfileirado no Grupo VIP!*\n\n🛒 *${top.title}*\n💥 *R$ ${top.priceCurrent}*${top.discPct ? ` (-${top.discPct}% OFF)` : ''}\n🔗 ${top.affiliateUrl}`);
          logEntry('ADMIN_CMD', `Comando /buscarml postar "${query}" -> ${top.title}`);
          return;
        }
        const summary = res.deals.slice(0, 3).map((d, i) =>
          `*${i + 1}. ${d.title}*\n💥 *R$ ${d.priceCurrent}*${d.discPct ? ` (-${d.discPct}% OFF)` : ''}${d.isFull ? ' • ⚡ FULL' : ''}\n🔗 ${d.affiliateUrl}`
        ).join('\n\n');
        await reply(`🔎 *TOP ACHADOS MERCADO LIVRE — "${query.toUpperCase()}"*\n_Envie \`/buscarml postar ${query}\` para disparar o #1 no Grupo VIP!_\n\n${summary}`);
        return;
      }

      if (/^\/ml\s+(?:ajuda|help|\?)$/i.test(trimmed)) {
        await reply(
          `🟡 *COMANDOS ADMIN — MERCADO LIVRE*\n\n` +
          `• \`/ml\` — Prévia de oferta ao vivo do Mercado Livre\n` +
          `• \`/ml postar\` — Dispara oferta ML direto no Grupo VIP\n` +
          `• \`/ml <link>\` — Expande meli.la/social, injeta sua tag \`azs5603820\` e monta copy pronta\n` +
          `• \`/buscarml <produto>\` — Busca ofertas reais por palavra-chave\n` +
          `• \`/buscarml postar <produto>\` — Busca e já posta o #1 no Grupo VIP\n` +
          `• \`/mlflash\` — Caçador Relâmpago (≥25% OFF + FULL)\n` +
          `• \`/mlstatus\` — Status da API ML, PKCE, Webhook e OAuth`
        );
        return;
      }

      if (/^\/ml\s+(?:postar|lan[cç]ar|disparar)$/i.test(trimmed)) {
        if (getTargetJids().length === 0) {
          await reply('⚠️ Nenhum grupo VIP configurado.');
          return;
        }
        const deal = await getSpecificMLDeal();
        if (!deal || !deal.text) {
          await reply('⚠️ Nenhuma oferta Mercado Livre disponível neste momento.');
          return;
        }
        const enq = dispatchQueue.enqueue({
          type: deal.imageUrl ? 'image' : 'text',
          imageUrl: deal.imageUrl || null,
          text: deal.text,
          title: deal.title,
          store: deal.store || 'Mercado Livre Oficial',
          url: deal.url,
          canonicalIds: deal.rawUrl ? [extractCanonicalId(deal.rawUrl)].filter(Boolean) : [],
          keyword: deal.title,
          source: 'ADMIN_CMD_ML',
          force: true
        }, { priority: true, bypassLimit: true });
        if (!enq.accepted) {
          await reply(`⚠️ Não enfileirado (${enq.reason}).`);
          return;
        }
        await reply(`✅ *Oferta Mercado Livre enfileirada no Grupo VIP!*\n\n🛒 *${deal.title}*\n${deal.price ? `💥 Preço: *${deal.price}*\n` : ''}🔗 ${deal.url}`);
        logEntry('ADMIN_CMD', `Comando /ml postar enfileirou: ${deal.title}`);
        return;
      }

      const urlMatch = trimmed.match(/https?:\/\/[^\s<>]+/i);
      if (urlMatch) {
        const targetUrl = urlMatch[0];
        if (!/(?:mercadolivre\.com\.br|mercadolibre\.com|meli\.la)/i.test(targetUrl)) {
          await reply('⚠️ Envie um link válido do Mercado Livre (`mercadolivre.com.br` ou `meli.la`).');
          return;
        }
        const info = await lookupMlItemByUrl(targetUrl);
        if (!info || !info.affiliateUrl) {
          await reply('⚠️ Não foi possível converter esse link do Mercado Livre.');
          return;
        }
        if (info.enriched) {
          await reply(
            `🎯 *LINK MERCADO LIVRE CONVERTIDO (TAG azs5603820)*\n\n` +
            `${info.formattedCopy}`
          );
        } else {
          await reply(`✅ *Link Mercado Livre Convertido (Tag Oficial):*\n\n🔗 ${info.affiliateUrl}`);
        }
        logEntry('ADMIN_CMD', `Comando /ml <url> convertido -> ${info.mlbId || 'url'}`);
        return;
      }

      // /ml (prévia ao vivo)
      const deal = await getSpecificMLDeal();
      if (!deal || !deal.text) {
        await reply('⚠️ Nenhuma oferta Mercado Livre disponível agora.');
        return;
      }
      await reply(`🟡 *PRÉVIA MERCADO LIVRE*\n_Envie \`/ml postar\` para disparar no Grupo VIP._\n\n${deal.text}`);
      return;
    }

    // ── /amazon ──────────────────────────────────────────────────────────
    if (/^\/amazon\s+(?:ajuda|help|\?)$/i.test(trimmed)) {
      await reply(
        `📦 *COMANDOS ADMIN — AMAZON PRIME*\n\n` +
        `• \`/amazon\` — Prévia de achadinho barato Amazon Prime (giro rápido)\n` +
        `• \`/amazon postar\` — Dispara oferta Amazon no Grupo VIP\n` +
        `• \`/amazon <link>\` — Converte para \`/dp/ASIN?tag=precosmartapp-20\``
      );
      return;
    }

    if (/^\/amazon\s+(?:postar|lan[cç]ar|disparar)$/i.test(trimmed)) {
      if (getTargetJids().length === 0) {
        await reply('⚠️ Nenhum grupo VIP configurado.');
        return;
      }
      const deal = await getSpecificAmazonDeal();
      if (!deal || !deal.text) {
        await reply('⚠️ Nenhuma oferta Amazon disponível neste momento.');
        return;
      }
      const enq = dispatchQueue.enqueue({
        type: deal.imageUrl ? 'image' : 'text',
        imageUrl: deal.imageUrl || null,
        text: deal.text,
        title: deal.title,
        store: deal.store || 'Amazon Brasil Oficial',
        url: deal.url,
        canonicalIds: deal.rawUrl ? [extractCanonicalId(deal.rawUrl)].filter(Boolean) : [],
        keyword: deal.title,
        source: 'ADMIN_CMD_AMAZON',
        force: true
      }, { priority: true, bypassLimit: true });
      if (!enq.accepted) {
        await reply(`⚠️ Não enfileirado (${enq.reason}).`);
        return;
      }
      await reply(`✅ *Oferta Amazon Prime enfileirada no Grupo VIP!*\n\n🛒 *${deal.title}*\n${deal.price ? `💥 Preço: *${deal.price}*\n` : ''}🔗 ${deal.url}`);
      logEntry('ADMIN_CMD', `Comando /amazon postar enfileirou: ${deal.title}`);
      return;
    }

    const amzUrlMatch = trimmed.match(/https?:\/\/[^\s<>]+/i);
    if (amzUrlMatch) {
      const converted = await replaceAffiliateTags(amzUrlMatch[0], 'Oferta Amazon');
      if (!converted) {
        await reply('⚠️ Envie um link válido da Amazon (`amazon.com.br` ou `amzn.to`).');
        return;
      }
      await reply(`✅ *Link Amazon Oficial Gerado (tag precosmartapp-20):*\n\n🔗 ${converted}`);
      logEntry('ADMIN_CMD', 'Comando /amazon <url> convertido');
      return;
    }

    const deal = await getSpecificAmazonDeal();
    if (!deal || !deal.text) {
      await reply('⚠️ Nenhuma oferta Amazon disponível agora.');
      return;
    }
    await reply(`📦 *PRÉVIA AMAZON PRIME (GIRO RÁPIDO)*\n_Envie \`/amazon postar\` para disparar no Grupo VIP._\n\n${deal.text}`);
  } catch (err) {
    logEntry('ERROR', `Erro em comando admin ${isMl ? '/ml' : '/amazon'}: ${err.message}`);
    await reply(`❌ Erro ao processar comando: ${err.message}`);
  }
}

async function handleOwnerTerabyteCommand(sock, msg, remoteJid, text) {
  const cmdId = msg?.key?.id || `${remoteJid}:${text}:${Math.floor(Date.now() / 5000)}`;
  if (processedCommandIds.has(cmdId)) return;
  processedCommandIds.set(cmdId, true);

  const reply = async (body) => {
    try {
      await sock.sendMessage(remoteJid, { text: body }, { quoted: msg });
    } catch (e) {
      logEntry('WARN', `Falha ao responder comando Terabyte: ${e.message}`);
    }
  };

  try {
    const trimmed = String(text || '').trim();
    const argStr = trimmed.replace(/^\/(?:terabyte|tera)\b/i, '').trim();

    if (/^(?:ajuda|help|\?)$/i.test(argStr)) {
      const st = getTerabyteCatalogStats();
      await reply(
        `🧡 *COMANDOS ADMIN — TERABYTESHOP*\n` +
        `_(Código \`p=${st.partnerId}\` • Etiqueta \`${st.partnerTag}\` • ${st.totalProducts} links individuais)_\n\n` +
        `• \`/terabyte\` — Prévia da próxima oferta da rotação\n` +
        `• \`/terabyte postar\` — Dispara a próxima oferta no Grupo VIP\n` +
        `• \`/terabyte <termo>\` — Busca nos ${st.totalProducts} produtos (ex.: \`/terabyte cadeira\`, \`/terabyte rtx\`)\n` +
        `• \`/terabyte postar <termo>\` — Busca e já dispara o #1 no Grupo VIP\n` +
        `• \`/terabyte <link>\` — Converte qualquer link Terabyte (inclusive Monte seu PC) com seu \`?p=${st.partnerId}&tag=${st.partnerTag}\`\n` +
        `• \`/terabyte status\` — Estatísticas do catálogo e rotação`
      );
      return;
    }

    if (/^status$/i.test(argStr)) {
      const st = getTerabyteCatalogStats();
      const catLines = Object.entries(st.categories || {}).map(([k, v]) => `  • ${k}: ${v}`).join('\n');
      await reply(
        `🧡 *STATUS TERABYTESHOP — PREÇOSMART*\n\n` +
        `🔑 Código parceiro: \`p=${st.partnerId}\`\n` +
        `🏷️ Etiqueta ativa: \`${st.partnerTag}\`\n` +
        `📦 Produtos no catálogo: *${st.totalProducts}* (${st.totalWithLinkId} com \`&pl=\` individual)\n` +
        `⭐ Marcas próprias Terabyte: *${st.ownBrandCount}*\n` +
        `🔄 Posição atual da rotação: #${st.cursor + 1}/${st.totalProducts}\n\n` +
        `📂 *Categorias:*\n${catLines}`
      );
      return;
    }

    const urlMatch = argStr.match(/https?:\/\/[^\s<>]+/i);
    if (urlMatch) {
      const rawUrl = urlMatch[0];
      const expanded = /terabyteshop\.com/i.test(rawUrl) ? rawUrl : await expandUrl(rawUrl);
      const converted = buildTerabyteAffiliateUrl(expanded);
      if (!converted) {
        await reply('⚠️ Envie um link válido da Terabyte (`terabyteshop.com.br`).');
        return;
      }
      const saved = findTerabyteProductByUrl(expanded);
      if (saved) {
        await reply(`🧡 *LINK TERABYTE ENCONTRADO NO CATÁLOGO (COM \`&pl=${saved.pl}\`)*\n\n${buildTerabyteOfferMessage(saved)}`);
      } else {
        await reply(`✅ *Link Parceiro Terabyte Gerado:*\n\n🔗 ${converted}`);
      }
      logEntry('ADMIN_CMD', 'Comando /terabyte <url> convertido');
      return;
    }

    const postMatch = argStr.match(/^(?:postar|lan[cç]ar|disparar)(?:\s+(.+))?$/i);
    if (postMatch) {
      if (getTargetJids().length === 0) {
        await reply('⚠️ Nenhum grupo VIP configurado.');
        return;
      }
      const query = (postMatch[1] || '').trim();
      const deal = query
        ? (searchTerabyteCatalog(query, 1)[0] || getSpecificTerabyteDeal(query))
        : getSpecificTerabyteDeal();
      if (!deal || !deal.text) {
        await reply(query ? `⚠️ Nenhum produto Terabyte encontrado para "${query}".` : '⚠️ Nenhuma oferta Terabyte disponível.');
        return;
      }
      const enq = dispatchQueue.enqueue({
        type: deal.imageUrl ? 'image' : 'text',
        imageUrl: deal.imageUrl || null,
        text: deal.text,
        title: deal.title,
        store: deal.store || 'TerabyteShop',
        url: deal.url,
        canonicalIds: [deal.id, extractCanonicalId(deal.rawUrl)].filter(Boolean),
        keyword: deal.title,
        source: 'ADMIN_CMD_TERABYTE',
        force: true
      }, { priority: true, bypassLimit: true });
      if (!enq.accepted) {
        await reply(`⚠️ Não enfileirado (${enq.reason}).`);
        return;
      }
      await reply(`✅ *Oferta Terabyte enfileirada no Grupo VIP!*\n\n🛒 *${deal.title}*\n${deal.price ? `💥 Preço: *${deal.price}*\n` : ''}🔗 ${deal.url}`);
      logEntry('ADMIN_CMD', `Comando /terabyte postar enfileirou: ${deal.title}`);
      return;
    }

    if (argStr) {
      const results = searchTerabyteCatalog(argStr, 3);
      if (results.length === 0) {
        await reply(`⚠️ Nenhum produto encontrado no catálogo Terabyte para "${argStr}".`);
        return;
      }
      const list = results.map((d, i) =>
        `*${i + 1}. ${d.title}*\n📂 ${d.category} • 💥 *${d.price || 'Ver site'}*${d.discountPercent ? ` (-${d.discountPercent}% OFF)` : ''}\n🔗 ${d.url}`
      ).join('\n\n');
      await reply(`🔎 *TOP TERABYTE PARA "${argStr.toUpperCase()}"*\n_Envie \`/terabyte postar ${argStr}\` para disparar o #1 no Grupo VIP._\n\n${list}`);
      return;
    }

    const deal = getSpecificTerabyteDeal();
    if (!deal || !deal.text) {
      await reply('⚠️ Nenhuma oferta Terabyte disponível agora.');
      return;
    }
    await reply(`🧡 *PRÉVIA TERABYTESHOP*\n_Envie \`/terabyte postar\` para disparar no Grupo VIP._\n\n${deal.text}`);
  } catch (err) {
    logEntry('ERROR', `Erro em comando admin /terabyte: ${err.message}`);
    await reply(`❌ Erro ao processar /terabyte: ${err.message}`);
  }
}

async function handleOwnerGrowthCommand(sock, msg, remoteJid, text) {
  const cmdId = msg?.key?.id || `${remoteJid}:${text}:${Math.floor(Date.now() / 5000)}`;
  if (processedCommandIds.has(cmdId)) return;
  processedCommandIds.set(cmdId, true);

  const reply = async (body) => {
    try {
      await sock.sendMessage(remoteJid, { text: body }, { quoted: msg });
    } catch (e) {
      logEntry('WARN', `Falha ao responder comando growth: ${e.message}`);
    }
  };

  const trimmed = text.trim();
  try {
    if (/^\/enquete$/i.test(trimmed)) {
      if (getTargetJids().length === 0) return await reply('⚠️ Nenhum grupo VIP configurado.');
      dispatchQueue.enqueue({
        type: 'poll',
        poll: buildDailyEngagementPoll(),
        title: 'Enquete Interativa Manual',
        source: 'ADMIN_CMD_POLL',
        force: true,
        skipDedup: true,
        skipQualityGate: true
      }, { priority: true, bypassLimit: true });
      await reply('✅ *Enquete interativa enfileirada no Grupo VIP!*');
      logEntry('ADMIN_CMD', 'Comando /enquete executado');
      return;
    }

    if (/^\/convite$/i.test(trimmed)) {
      if (getTargetJids().length === 0) return await reply('⚠️ Nenhum grupo VIP configurado.');
      dispatchQueue.enqueue({
        type: 'text',
        text: buildGroupInviteMessage(),
        title: 'Convite Indicação Manual',
        source: 'ADMIN_CMD_INVITE',
        force: true,
        skipDedup: true,
        skipQualityGate: true,
        allowOwnInvite: true
      }, { priority: true, bypassLimit: true });
      await reply('✅ *Convite de indicação orgânica enfileirado no Grupo VIP!*');
      logEntry('ADMIN_CMD', 'Comando /convite executado');
      return;
    }

    if (/^\/insta(?:\s|$)/i.test(trimmed)) {
      await reply('📸 *Gerando Pack Instagram de hoje* (4 Stories + Carrossel + Reels MP4 + Legendas)... aguarde ~5s!');
      const pack = await generateDailyInstagramPack({ count: 4 });
      await reply(
        `✅ *PACK INSTAGRAM PRONTO!*\n` +
        `📁 Pasta: \`marketing/instagram-pack/latest/\`\n` +
        `🖼️ *${pack.storyFiles.length} Stories* • *${pack.carouselFiles.length} slides Carrossel*${pack.reelsFile ? ' • 🎬 *Reels MP4*' : ''}\n\n` +
        `📋 *LEGENDA PRONTA (copie e cole):*\n${pack.caption}\n\n` +
        `💬 *RESPOSTA PRONTA PRO DIRECT (quem comentar "QUERO"):*\n${pack.directReply}`
      );
      logEntry('ADMIN_CMD', `Comando /insta gerou pack em ${pack.outputDir}`);
    }
  } catch (err) {
    logEntry('ERROR', `Erro em comando admin growth: ${err.message}`);
    await reply(`❌ Erro ao executar comando: ${err.message}`);
  }
}

async function handleIncomingMessage(sock, msg) {
  if (!msg?.message) return;

  const remoteJid = msg.key.remoteJid || '';
  const explicitSourceList = (process.env.SOURCE_GROUP_JIDS || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  if ((remoteJid.endsWith('@newsletter') && !explicitSourceList.includes(remoteJid)) || remoteJid === 'status@broadcast') {
    return;
  }

  const senderJid = msg.key.participant || remoteJid;
  const isGroup = remoteJid.endsWith('@g.us');

  const text = (
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    msg.message.videoMessage?.caption ||
    ''
  ).trim();

  if (text) {
    logEntry('MSG_RECV', `[${isGroup ? 'GRUPO' : 'PRIVADO'}] de: ${senderJid} (fromMe: ${!!msg.key.fromMe}) text: "${text.substring(0, 45)}"`);
  }

  // Comandos rápidos exclusivos do administrador (/shopee, /comissoes, /ml, /amazon, /enquete, /convite, /insta)
  if (text && isOwnerMessage(msg, remoteJid)) {
    if (/^\/(?:shopee|comiss[oõ]es)(?:\s|$)/i.test(text)) {
      await handleOwnerShopeeCommand(sock, msg, remoteJid, text);
      return;
    }
    if (/^\/(?:ml|buscarml|mlflash|mlstatus|1212|promo1212|amazon)(?:\s|$)/i.test(text)) {
      await handleOwnerMlOrAmazonCommand(sock, msg, remoteJid, text);
      return;
    }
    if (/^\/(?:terabyte|tera)(?:\s|$)/i.test(text)) {
      await handleOwnerTerabyteCommand(sock, msg, remoteJid, text);
      return;
    }
    if (/^\/resumo(?:\s|$)/i.test(text)) {
      try {
        await sock.sendMessage(remoteJid, { text: buildDailyOwnerReportText() }, { quoted: msg });
      } catch (_) {}
      return;
    }
    if (/^\/testar[-_]?categorias(?:\s|$)/i.test(text)) {
      try {
        await sock.sendMessage(remoteJid, { text: '🧪 Disparando 1 oferta verificada em cada um dos 5 grupos de categoria...' }, { quoted: msg });
        const summary = await dispatchTestOfferPerCategory();
        await sock.sendMessage(remoteJid, { text: summary }, { quoted: msg });
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro no teste das categorias: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/postar[-_]?insta(?:gram)?(?:\s|$)/i.test(text)) {
      try {
        const resInsta = await sendInstagramAutoPost('ADMIN_CMD_INSTA');
        await sock.sendMessage(remoteJid, {
          text: resInsta.ok
            ? `📸 *Oferta enviada pelos 10 Agentes Virais para o @precos.smart!*\n\n🛒 ${resInsta.title}\n🏪 ${resInsta.store}\n🔥 Score viral: *${resInsta.viralScore || '-'}/100* (${resInsta.niche || 'geral'})\n🎨 Arte: \`${resInsta.imageMode || 'studio_card_4x5'}\`\n🧠 Método: \`${resInsta.metodo_id}\` (${resInsta.modo})\n🔄 Variação: \`${resInsta.variacao_controlada}\`\n➡️ Próximo ciclo: ${resInsta.o_que_mudou_proximo_ciclo}`
            : `⚠️ Não foi possível enviar ao Instagram agora (${resInsta.reason || 'erro'}).${resInsta.o_que_mudou_proximo_ciclo ? `\n➡️ ${resInsta.o_que_mudou_proximo_ciclo}` : ''}`
        }, { quoted: msg });
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro ao postar no Instagram: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/instareel(?:\s|$)/i.test(text)) {
      try {
        const resReel = await sendInstagramAutoPost('ADMIN_CMD_REEL');
        await sock.sendMessage(remoteJid, {
          text: resReel.ok
            ? `🎬 *Reel Viral 9:16 enviado pelos 12 Agentes para o @precos.smart!*\n\n🛒 ${resReel.title}\n🏪 ${resReel.store}\n🔥 Score viral: *${resReel.viralScore || '-'}/100*\n🎞️ Mídia: \`${resReel.imageMode}\` (${resReel.mediaType})\n➡️ Próximo ciclo: ${resReel.o_que_mudou_proximo_ciclo}`
            : `⚠️ Não foi possível enviar o Reel agora (${resReel.reason || 'erro'}).`
        }, { quoted: msg });
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro ao publicar Reel: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/video[-_]?agentes(?:\s|$)/i.test(text)) {
      try {
        await sock.sendMessage(remoteJid, { text: buildVideoAgentsStatusReport() }, { quoted: msg });
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro ao consultar agentes de vídeo: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/(?:fb|facebook)[-_]?agentes(?:\s|$)/i.test(text)) {
      try {
        await sock.sendMessage(remoteJid, { text: buildFacebookAgentsStatusReport() }, { quoted: msg });
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro ao consultar agentes Facebook: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/(?:redes|social)[-_]?agentes(?:\s|$)/i.test(text)) {
      try {
        await sock.sendMessage(remoteJid, { text: buildAllSocialAgentsReport() }, { quoted: msg });
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro ao consultar central de agentes: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/insta[-_]?agentes(?:\s|$)/i.test(text)) {
      try {
        await sock.sendMessage(remoteJid, { text: buildViralAgentsStatusReport() }, { quoted: msg });
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro ao consultar agentes IG: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/instamemoria(?:\s|$)/i.test(text)) {
      try {
        await sock.sendMessage(remoteJid, { text: buildLearningMemorySummary() }, { quoted: msg });
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro ao ler memória: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/instafeedback(?:\s|$)/i.test(text)) {
      try {
        const parts = text.replace(/^\/instafeedback\s*/i, '').trim().split(/\s+/);
        const kind = (parts[0] || '').toLowerCase();
        const metodoId = parts[1] || '';
        const detail = parts.slice(2).join(' ').trim();
        if (!metodoId || !['fraco', 'sucesso'].includes(kind)) {
          await sock.sendMessage(remoteJid, {
            text: 'ℹ️ *Uso:*\n• `/instafeedback fraco <metodo_id> <motivo>`\n• `/instafeedback sucesso <metodo_id> <metrica>`\n• `/instamemoria` (ver quarentena e próximo método)'
          }, { quoted: msg });
          return;
        }
        if (kind === 'fraco') {
          recordPerformanceFailure({
            metodo_id: metodoId,
            agente: 'analista',
            motivo: detail || 'Alcance/engajamento abaixo da média',
            nova_hipotese: 'Substituir abordagem e testar método inédito fora da quarentena'
          });
          await sock.sendMessage(remoteJid, {
            text: `🧠 *Tipo B registrado:* \`${metodoId}\` marcado como *SATURADO_OU_FRACO* e colocado em quarentena por 14 dias.\n\n${buildLearningMemorySummary()}`
          }, { quoted: msg });
        } else {
          recordExecutionSuccess({
            metodo_id: metodoId,
            agente: 'analista',
            metrica_subiu: detail || 'engajamento_manual_aprovado',
            o_que_funcionou: `Validado manualmente pelo admin (${detail || 'bom alcance'})`,
            promoteToValidated: true
          });
          await sock.sendMessage(remoteJid, {
            text: `✅ *Sucesso registrado:* \`${metodoId}\` promovido a *Padrão Validado* (próxima rodada fará 1 mudança controlada).\n\n${buildLearningMemorySummary()}`
          }, { quoted: msg });
        }
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro no feedback Instagram: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/kit(?:\s|$)/i.test(text)) {
      try {
        const argStr = text.replace(/^\/kit\b/i, '').trim();
        const shouldPost = /\b(?:postar|lan[cç]ar|disparar)\b/i.test(argStr);
        const presetArg = argStr.replace(/\b(?:postar|lan[cç]ar|disparar)\b/gi, '').trim() || null;
        const kitDeal = await generateTerabyteKitDeal({ presetKey: presetArg });
        if (!kitDeal) {
          await sock.sendMessage(remoteJid, { text: '⚠️ Não foi possível montar o Kit Terabyte agora.' }, { quoted: msg });
          return;
        }
        if (shouldPost) {
          const enq = dispatchQueue.enqueue({
            type: 'image',
            buffer: kitDeal.buffer,
            skipStandardizeImage: true,
            text: kitDeal.text,
            title: kitDeal.title,
            store: kitDeal.store,
            discountPercent: kitDeal.discountPercent,
            source: 'ADMIN_CMD_KIT',
            skipDedup: true,
            force: true
          }, { priority: true, bypassLimit: true });
          await sock.sendMessage(remoteJid, {
            text: enq.accepted
              ? `✅ *${kitDeal.title} enfileirado no Grupo VIP com mosaico 2×2!* (${kitDeal.price})`
              : `⚠️ Não enfileirado (${enq.reason}).`
          }, { quoted: msg });
        } else {
          await sock.sendMessage(remoteJid, {
            image: kitDeal.buffer,
            mimetype: 'image/jpeg',
            caption: `🧩 *PRÉVIA KIT TERABYTE*\n_Envie \`/kit postar ${kitDeal.kit.preset.key}\` para disparar no Grupo VIP._\n\n${kitDeal.text}`
          }, { quoted: msg });
        }
        logEntry('ADMIN_CMD', `Comando /kit executado (${kitDeal.title})`);
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro no /kit: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/cupons?(?:\s|$)/i.test(text)) {
      try {
        const argStr = text.replace(/^\/cupons?\b/i, '').trim();
        const shouldPost = /\b(?:postar|lan[cç]ar|disparar)\b/i.test(argStr);
        const storeFilter = argStr.replace(/\b(?:postar|lan[cç]ar|disparar|hoje)\b/gi, '').trim() || null;
        const bulletin = buildVoucherBulletinMessage({ storeFilter, limit: 8 });
        if (!bulletin) {
          await sock.sendMessage(remoteJid, { text: `⚠️ Nenhum cupom AWIN válido com código encontrado${storeFilter ? ` para "${storeFilter}"` : ''}.` }, { quoted: msg });
          return;
        }
        if (shouldPost) {
          const enq = dispatchQueue.enqueue({
            type: 'text',
            text: bulletin,
            title: 'Boletim de Cupons Ativos',
            store: 'Cupons AWIN',
            source: 'ADMIN_CMD_CUPONS',
            skipDedup: true,
            skipQualityGate: true,
            force: true
          }, { priority: true, bypassLimit: true });
          await sock.sendMessage(remoteJid, {
            text: enq.accepted ? '✅ *Boletim de Cupons Ativos enfileirado no Grupo VIP!*' : `⚠️ Não enfileirado (${enq.reason}).`
          }, { quoted: msg });
        } else {
          await sock.sendMessage(remoteJid, {
            text: `${bulletin}\n\n_Envie \`/cupons postar\` para disparar no Grupo VIP._`
          }, { quoted: msg });
        }
        logEntry('ADMIN_CMD', 'Comando /cupons executado');
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro no /cupons: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^[!/]quero\s+(.+)$/i.test(text)) {
      try {
        const q = text.replace(/^[!/]quero\s+/i, '').trim();
        const searchOut = await searchMultiStoreOffers(q, { limit: 4 });
        await sock.sendMessage(remoteJid, { text: formatInstantSearchReply(searchOut) }, { quoted: msg });
        logEntry('ADMIN_CMD', `Comando /quero "${q}" retornou ${searchOut.results.length} ofertas`);
      } catch (err) {
        try { await sock.sendMessage(remoteJid, { text: `❌ Erro na busca: ${err.message}` }, { quoted: msg }); } catch (_) {}
      }
      return;
    }
    if (/^\/(?:enquete|convite|insta)(?:\s|$)/i.test(text)) {
      await handleOwnerGrowthCommand(sock, msg, remoteJid, text);
      return;
    }
  }

  if (msg.key.fromMe) return;

  const ownedGroupJids = defaultCategoryCoordinator.getAllOwnedGroupJids(getTargetJids());
  if (ownedGroupJids.has(remoteJid)) {
    // Moderação anti-link no grupo VIP
    const rawOwners = process.env.OWNER_NUMBER || '';
    const ownerList = rawOwners.split(/[,;\s]+/).map((n) => n.replace(/[^0-9]/g, '')).filter(Boolean);
    const senderPhoneLocal = (msg.key.participant || remoteJid).replace(/[^0-9]/g, '');
    const isSenderAuthorized = Boolean(
      ownerList.length > 0 && ownerList.some((owner) => {
        if (!owner || !senderPhoneLocal) return false;
        return senderPhoneLocal === owner || (owner.length >= 10 && senderPhoneLocal.endsWith(owner));
      })
    );

    // Comando público !quero <produto> para membros do Grupo VIP (busca multi-loja com anti-spam)
    const msgTextVip = (msg.message.conversation || msg.message.extendedTextMessage?.text || '').trim();
    if (/^[!/]quero\s+(.+)$/i.test(msgTextVip)) {
      const q = msgTextVip.replace(/^[!/]quero\s+/i, '').trim();
      const cd = checkSearchCooldown(senderPhoneLocal, { isOwner: isSenderAuthorized, isGroup: true });
      if (cd.allowed && q.length >= 2 && !/https?:\/\//i.test(q)) {
        try {
          const searchOut = await searchMultiStoreOffers(q, { limit: 3 });
          await waSocket.sendMessage(remoteJid, { text: formatInstantSearchReply(searchOut) }, { quoted: msg });
          logEntry('QUERO_VIP', `Membro ${senderPhoneLocal} buscou "${q}" -> ${searchOut.results.length} achados`);
        } catch (qErr) {
          logEntry('WARN', `Erro no !quero público: ${qErr.message}`);
        }
      }
      return;
    }

    if (!isSenderAuthorized) {
      const msgText = (msg.message.conversation || msg.message.extendedTextMessage?.text || '').trim();
      if (/https?:\/\//i.test(msgText)) {
        try {
          const processedText = await processMessageText(msgText);
          if (processedText && processedText.trim() && /https?:\/\//i.test(processedText)) {
            let replyMsg = `🛒 *Link processado pelo PreçoSmart!*\n\nComprando por esse link você apoia o grupo e garante os melhores preços.\n\n🔗 ${processedText.trim()}`;
            if (replyMsg.length > 600) {
              replyMsg = `🔗 *PreçoSmart* • Link com afiliado:\n${processedText.trim()}`;
            }
            await waSocket.sendMessage(remoteJid, { text: replyMsg, quoted: msg });
            logEntry('AFFILIATE', `Link de membro convertido com afiliado no grupo VIP: ${senderPhoneLocal}`);
          } else {
            await waSocket.sendMessage(remoteJid, { delete: msg.key });
            await waSocket.sendMessage(remoteJid, {
              text: '⚠️ Links externos não são permitidos. Apenas ofertas de lojas parceiras são aceitas!'
            });
            logEntry('MOD', `Link não-parceiro deletado do grupo VIP: ${senderPhoneLocal}`);
          }
        } catch (affiliateErr) {
          try { await waSocket.sendMessage(remoteJid, { delete: msg.key }); } catch (_) {}
          logEntry('WARN', `Erro ao moderar link do membro: ${affiliateErr.message}`);
        }
      }
    }
    return;
  }

  // Ingestão de grupos/canais fonte e canal oficial da Nike
  const nikeGroupJids = [
    '120363400174291332@g.us',
    '120363401387826946@g.us',
    ...(process.env.NIKE_GROUP_JIDS || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
  ];
  const isFromNikeSource = nikeGroupJids.includes(remoteJid);

  if (!sourceGroupJids.includes(remoteJid) && !isFromNikeSource) return;
  if (!isAutoPilotActive) return;

  try {
    let rawIncoming = text;
    if (isFromNikeSource && rawIncoming && !/https?:\/\//i.test(rawIncoming)) {
      if (/cupom|desconto|off|promoc|promoção|snkrs|oferta|black friday|frete|curadoria|flash|liquida/i.test(rawIncoming)) {
        rawIncoming += '\n\n👉 *Compre no site oficial Nike:* https://www.nike.com.br';
      }
    }

    if (!rawIncoming || !/https?:\/\//i.test(rawIncoming)) return;

    const newText = await processMessageText(rawIncoming);
    if (!newText || !newText.trim()) return;

    const productKeyword = extractProductKeyword(rawIncoming);
    const allUrls = `${rawIncoming} ${newText}`.match(/(https?:\/\/[^\s]+)/g) || [];
    const canonicalIds = allUrls.map(extractCanonicalId).filter(Boolean);

    // Pré-checagem de duplicidade (o registro definitivo ocorre só após entrega real na fila!)
    if (defaultDedupStore.isDuplicate({ canonicalIds, keyword: productKeyword, rawText: rawIncoming })) {
      logEntry('SKIP', `Anti-Duplicação: oferta já postada ignorada [${productKeyword || 'Produto'}]`);
      return;
    }

    let mediaType = 'text';
    let buffer = null;
    if (msg.message.imageMessage) {
      mediaType = 'image';
      const stream = await downloadContentFromMessage(msg.message.imageMessage, 'image');
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      buffer = Buffer.concat(chunks);
    } else if (msg.message.videoMessage) {
      mediaType = 'video';
      const stream = await downloadContentFromMessage(msg.message.videoMessage, 'video');
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      buffer = Buffer.concat(chunks);
    }

    const communityCategory = classifyOfferCategory({
      title: productKeyword || '',
      text: newText,
      source: isFromNikeSource ? 'NIKE_MONITOR' : 'MIRROR',
      store: isFromNikeSource ? 'Nike Brasil' : ''
    });

    const r = dispatchQueue.enqueue({
      type: mediaType,
      buffer,
      text: newText,
      title: productKeyword || 'Oferta Espelhada',
      store: isFromNikeSource ? 'Nike Brasil' : '',
      communityCategory,
      canonicalIds,
      keyword: productKeyword,
      source: isFromNikeSource ? 'NIKE_MONITOR' : 'MIRROR'
    }, { priority: isFromNikeSource });

    if (r.accepted) {
      logEntry(isFromNikeSource ? 'NIKE_MONITOR' : 'QUEUE', `Oferta enfileirada na posição #${r.position} [${productKeyword || 'Oferta'}]`);
    }
  } catch (err) {
    logEntry('DEAL', 'Erro ao processar oferta recebida: ' + err.message);
  }
}

async function connectWhatsApp() {
  if (isShuttingDown) return;

  if (!globalSessionLock || !globalSessionLock.isOwner) {
    logEntry('FATAL', '[SESSION-LOCK] Perda de propriedade da trava exclusiva — abortando conexão Baileys.');
    await gracefulShutdown('lost_session_lock', 1);
    return;
  }

  if (waSocket) {
    try {
      waSocket.ev.removeAllListeners();
      waSocket.end();
    } catch (_) {}
    waSocket = null;
  }

  let state, saveCreds;

  if (process.env.MONGO_URI) {
    try {
      const mongoReady = await initDatabase();
      const client = getMongoClient();
      if (!mongoReady || !client) {
        throw new Error('MongoDB indisponível no initDatabase()');
      }
      const collection = client.db(process.env.MONGO_DB_NAME || 'precosmart').collection('auth_info');
      const auth = await useMongoDBAuthState(collection);
      state = auth.state;
      saveCreds = auth.saveCreds;
      logEntry('BOOT', 'Sessão carregada do MongoDB singleton com sucesso!');

      try {
        await initAnalytics();
        await initAlerts();
        logEntry('BOOT', '✅ Analytics e alertas restaurados do MongoDB.');
      } catch (storeErr) {
        logEntry('WARN', 'Stores MongoDB: fallback local — ' + storeErr.message);
      }
    } catch (dbErr) {
      logEntry('FATAL', 'Falha ao conectar no MongoDB. Usando fallback local: ' + dbErr.message);
      if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true });
      const auth = await useMultiFileAuthState(SESSION_DIR);
      state = auth.state;
      saveCreds = auth.saveCreds;
    }
  } else {
    logEntry('BOOT', 'Operando com sessão local em disco (logs/session.lock protegido).');
    if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true });
    const auth = await useMultiFileAuthState(SESSION_DIR);
    state = auth.state;
    saveCreds = auth.saveCreds;
  }

  // Protege contra queda de internet/GitHub no fetchLatestBaileysVersion
  let version = FALLBACK_WA_VERSION;
  try {
    const fetched = await fetchLatestBaileysVersion();
    if (fetched && Array.isArray(fetched.version)) {
      version = fetched.version;
    }
  } catch (verErr) {
    logEntry('WARN', `fetchLatestBaileysVersion falhou (${verErr.message}) — usando versão fallback ${FALLBACK_WA_VERSION.join('.')}`);
  }

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'warn' }),
    browser: ['Ubuntu', 'Chrome', '22.04.4'],
    syncFullHistory: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    getMessage: async (key) => {
      const stored = messageStore.get(key.id);
      return stored?.message || undefined;
    },
    cachedGroupMetadata: async (jid) => {
      const cached = groupMetadataCache.get(jid);
      if (cached) return cached;
      try {
        const meta = await sock.groupMetadata(jid);
        groupMetadataCache.set(jid, meta);
        return meta;
      } catch (_) {
        return undefined;
      }
    }
  });

  waSocket = sock;
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('messages.update', (updates) => {
    for (const u of updates) {
      if (u.update?.status) {
        logEntry('MSG_STATUS', `Msg ${u.key.id?.substring(0, 12)} status: ${u.update.status}`);
      }
    }
  });

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (isShuttingDown) return;

    if (qr) {
      qrCodeDataUrl = await QRCode.toDataURL(qr, {
        width: 240,
        margin: 4,
        color: { dark: '#000000', light: '#FFFFFF' }
      });
      if (!qrOneTimeToken) qrOneTimeToken = crypto.randomBytes(16).toString('hex');
      isConnected = false;
      const qrPath = `/qr-connect/${qrOneTimeToken}`;
      logEntry('QR', `Novo QR Code 240x240 gerado! Link direto temporario (porta ${PORT}): ${qrPath}`);
      notifyAdmin('QR_READY', 'Novo QR Code gerado! Acesse o painel para escanear.').catch(() => {});
      try {
        const terminalQr = await QRCode.toString(qr, { type: 'terminal', small: true, margin: 2 });
        console.log(`\n📲 QR CODE LIMPO (240x240 fundo branco): http://51.75.118.165:${PORT}${qrPath}`);
        console.log(terminalQr);
      } catch (_) {}
    }

    if (connection === 'open') {
      isConnected = true;
      qrCodeDataUrl = null;
      qrOneTimeToken = null;
      reconnectAttempts = 0;
      logEntry('CONNECTED', 'WhatsApp conectado com sucesso!');
      await findGroupJid(sock);
      notifyAdmin('CONNECTED', `Bot WhatsApp conectado! Grupo: ${groupJid || 'buscando...'}`).catch(() => {});

      setTimeout(() => dispatchQueue.trigger(), 3000);

      // Varredura inicial única do Pechinchou (nunca empilha em reconexões!)
      if (!initialPechinchouDone) {
        initialPechinchouDone = true;
        setTimeout(() => {
          if (isConnected && !isNightQuietHours() && !isShuttingDown) {
            autoUpdatePechinchouDeals({ force: false }).catch(() => {});
          }
        }, 45000);
      }

      if (!initialDispatchDone) {
        initialDispatchDone = true;
        setTimeout(() => {
          if (isConnected && !isNightQuietHours() && !isShuttingDown) {
            logEntry('BOOT', '🚀 Enfileiramento inicial pós-conexão...');
            dispatchNextAwinRotation({ force: false }).catch((err) => logEntry('WARN', 'Erro no disparo inicial: ' + err.message));
          }
        }, 15000);
      }

      if (!groupsSynced) {
        groupsSynced = true;
        setTimeout(async () => {
          try {
            if (!isConnected || !sock || isShuttingDown) return;
            const participating = await sock.groupFetchAllParticipating();
            const promoKeywords = [
              'oferta', 'promo', 'promocao', 'promoção', 'desconto', 'achado', 'achadinho',
              'garimpo', 'barato', 'cupom', 'vip', 'radar', 'afiliado', 'afiliados', 'nike',
              'comunidade', 'parceiro', 'avisos'
            ];
            const explicitSources = (process.env.SOURCE_GROUP_JIDS || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);

            const ownedJids = defaultCategoryCoordinator.getAllOwnedGroupJids(getTargetJids());

            sourceGroupJids = Object.values(participating)
              .filter((g) => {
                if (!g?.id || g.id === groupJid || ownedJids.has(g.id)) return false;
                if (explicitSources.includes(g.id)) return true;
                const sub = (g.subject || '').toLowerCase();
                return promoKeywords.some((kw) => sub.includes(kw));
              })
              .map((g) => g.id);

            logEntry('GROUP', `Fontes sincronizadas (${sourceGroupJids.length} canais de ofertas; ${ownedJids.size} grupos próprios protegidos contra eco)`);
            for (const code of SOURCE_INVITE_CODES) {
              try {
                const jid = await sock.groupAcceptInvite(code);
                if (jid && !sourceGroupJids.includes(jid) && jid !== groupJid && !ownedJids.has(jid)) {
                  sourceGroupJids.push(jid);
                }
              } catch (_) {}
            }
          } catch (gErr) {
            logEntry('WARN', 'Aviso ao mapear canais dinamicamente: ' + gErr.message);
          }
        }, 60000);
      }

      setupCronJobs();
    }

    if (connection === 'close') {
      isConnected = false;
      groupJid = null;
      try {
        if (waSocket) {
          waSocket.ev.removeAllListeners();
          waSocket.end();
          waSocket = null;
        }
      } catch (_) {}

      const code = lastDisconnect?.error?.output?.statusCode;
      const isLoggedOut = code === DisconnectReason.loggedOut;
      const isConflict440 = code === DisconnectReason.connectionReplaced || code === 440;

      logEntry('DISCONNECTED', `Desconectado (código ${code}). LoggedOut: ${isLoggedOut} | Conflict440: ${isConflict440}`);
      notifyAdmin('DISCONNECTED', `Bot desconectado! Código: ${code}`).catch(() => {});

      if (isConflict440) {
        logEntry('FATAL', '[CONFLICT 440] Sessão substituída por outra conexão! Parando reconexão automática para evitar guerra de sessões.');
        notifyAdmin('CONFLICT_440', 'CRÍTICO: Conflito 440 detectado! Encerrando instância para supervisão segura.').catch(() => {});
        await gracefulShutdown('conflict_440', 2);
        return;
      }

      if (isLoggedOut) {
        try {
          fs.rmSync(SESSION_DIR, { recursive: true, force: true });
          const client = getMongoClient();
          if (client) {
            await client.db(process.env.MONGO_DB_NAME || 'precosmart').collection('auth_info').deleteMany({});
          }
          logEntry('BOOT', 'Sessão expirada (401) limpa com segurança (logs/session.lock mantido). Gerando novo QR Code...');
        } catch (e) {
          logEntry('WARN', 'Erro ao limpar sessão após 401: ' + e.message);
        }
        reconnectAttempts = 0;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          connectWhatsApp().catch((e) => logEntry('FATAL', e.message));
        }, 3000);
        return;
      }

      // Reconexão com backoff exponencial + jitter (5s -> 10s -> 20s -> 40s -> 80s -> 120s)
      reconnectAttempts++;
      const baseDelay = Math.min(120000, 5000 * Math.pow(2, Math.min(reconnectAttempts - 1, 5)));
      const jitter = Math.floor(Math.random() * 3000);
      const waitMs = baseDelay + jitter;
      logEntry('RECONNECT', `Reagendando reconexão #${reconnectAttempts} em ${Math.round(waitMs / 1000)}s...`);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        connectWhatsApp().catch((e) => logEntry('FATAL', e.message));
      }, waitMs);
    }
  });

  sock.ev.on('group-participants.update', async (update) => {
    const jidsToSend = getTargetJids();
    if (!jidsToSend.includes(update.id)) return;
    if (update.action === 'add') {
      try {
        const welcomeMsg = `👋 Bem-vindo(a) ao *PreçoSmart Ofertas*! 🔥\nAcompanhe aqui os melhores descontos, cupons e achadinhos em tempo real! 🛒`;
        await waSocket.sendMessage(update.id, { text: welcomeMsg, mentions: update.participants });
        logEntry('WELCOME', 'Boas-vindas enviadas no grupo VIP');
      } catch (err) {
        logEntry('WARN', `Falha ao dar boas-vindas no grupo VIP: ${err.message}`);
      }
    }
  });

  // Processa TODAS as mensagens do lote (corrige descarte de messages[1..N])
  sock.ev.on('messages.upsert', async ({ messages }) => {
    if (!Array.isArray(messages) || messages.length === 0) return;
    for (const m of messages) {
      if (m?.key?.id && m?.message) {
        messageStore.set(m.key.id, m);
      }
    }
    for (const msg of messages) {
      try {
        await handleIncomingMessage(sock, msg);
      } catch (err) {
        logEntry('WARN', `Erro ao processar mensagem recebida: ${err.message}`);
      }
    }
  });
}

// ── Graceful Shutdown & Fail-Fast Handlers ───────────────────────────────────
async function gracefulShutdown(reason, exitCode = 0) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logEntry('SHUTDOWN', `Encerrando bot de forma graciosa (motivo: ${reason}, código: ${exitCode})...`);

  try { dispatchQueue.stop(); } catch (_) {}
  try { stopHourlyGitSync(); } catch (_) {}
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (rotationLoopTimer) { clearTimeout(rotationLoopTimer); rotationLoopTimer = null; }
  if (pechinchouLoopTimer) { clearTimeout(pechinchouLoopTimer); pechinchouLoopTimer = null; }
  if (awinSyncLoopTimer) { clearTimeout(awinSyncLoopTimer); awinSyncLoopTimer = null; }
  if (holidayTestTimer) { clearTimeout(holidayTestTimer); holidayTestTimer = null; }
  if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
  if (cmdTriggerTimer) { clearInterval(cmdTriggerTimer); cmdTriggerTimer = null; }
  for (const task of scheduledCronTasks) {
    try { task.stop(); } catch (_) {}
  }

  try { dealScore.saveHistorySync(); } catch (_) {}
  try { await rotationState.save(); } catch (_) {}

  if (waSocket) {
    try {
      waSocket.ev.removeAllListeners();
      waSocket.end();
    } catch (_) {}
    waSocket = null;
  }

  if (httpServer) {
    await new Promise((resolve) => {
      try {
        httpServer.close(() => resolve());
        setTimeout(resolve, 1500);
      } catch (_) { resolve(); }
    });
  }

  try { await closeDatabase(); } catch (_) {}
  try { if (globalSessionLock) globalSessionLock.release(); } catch (_) {}

  process.exit(exitCode);
}

process.on('SIGINT', () => { gracefulShutdown('SIGINT', 0).catch(() => process.exit(0)); });
process.on('SIGTERM', () => { gracefulShutdown('SIGTERM', 0).catch(() => process.exit(0)); });

// Fail-fast em uncaughtException (permite que guardian.js reinicie um processo limpo em vez de zumbi corrompido)
process.on('uncaughtException', (err) => {
  console.error('[FATAL uncaughtException]', err);
  try { logEntry('FATAL', `uncaughtException: ${err.message}`); } catch (_) {}
  try { dealScore.saveHistorySync(); } catch (_) {}
  try { dispatchQueue.stop(); } catch (_) {}
  try { if (globalSessionLock) globalSessionLock.release(); } catch (_) {}
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('[WARN unhandledRejection]', reason);
  try { logEntry('WARN', `unhandledRejection: ${reason?.message || reason}`); } catch (_) {}
});

let categoryTestInFlight = false;

async function pickVerifiedTestDealForCategory(categoryId) {
  const tryGetters = async (fns) => {
    for (const fn of fns) {
      try {
        const d = await fn();
        if (d && (d.text || d.formattedText)) {
          const text = d.text || d.formattedText;
          const check = validateOfferBeforeDispatch({ ...d, text });
          if (check.valid) return { ...d, text };
        }
      } catch (_) {}
    }
    return null;
  };

  if (categoryId === 'moda_calcados') {
    return tryGetters([getSpecificNikeDeal, getSpecificMizunoDeal, getSpecificPumaDeal, getSpecificOlympikusDeal, getSpecificCeaDeal, getSpecificHavaianasDeal]);
  }
  if (categoryId === 'hardware_gamer') {
    return tryGetters([() => getSpecificTerabyteDeal(), getSpecificKabumDeal]);
  }
  if (categoryId === 'casa_eletro') {
    return tryGetters([
      getSpecificStanleyDeal,
      getSpecificLGDeal,
      getSpecificNinjaDeal,
      () => {
        const mag = getNextMagaluProduct();
        if (!mag || !mag.quotes?.length) return null;
        return { id: mag.id, store: mag.quotes[0].store, title: mag.title, text: buildOfferMessage(mag), imageUrl: mag.imageUrl, url: mag.quotes[0].url };
      }
    ]);
  }
  if (categoryId === 'beleza_cuidados') {
    return tryGetters([
      getSpecificVenancioDeal,
      () => {
        const botProd = (PRODUCTS || []).find((p) => /botic|eudora|beleza|perfum/i.test(`${p.title} ${p.quotes?.[0]?.store || ''}`));
        if (!botProd) return null;
        return { id: botProd.id, store: botProd.quotes?.[0]?.store || 'O Boticário', title: botProd.title, text: buildOfferMessage(botProd), imageUrl: botProd.imageUrl, url: botProd.quotes?.[0]?.url };
      }
    ]);
  }
  if (categoryId === 'shopee_cupons') {
    return tryGetters([
      getSpecificShopeeDeal,
      () => {
        const p = getNextShopeeProduct();
        if (!p) return null;
        return { id: p.id, store: 'Shopee Oficial', title: p.title, text: buildOfferMessage(p), imageUrl: p.imageUrl, url: p.directAffiliateUrl || p.quotes?.[0]?.url };
      }
    ]);
  }
  return null;
}

async function dispatchTestOfferPerCategory() {
  if (categoryTestInFlight) return '⚠️ Teste de categorias já está em andamento.';
  if (!isConnected || !waSocket) return '⚠️ WhatsApp ainda não está conectado.';
  categoryTestInFlight = true;
  const results = [];
  try {
    const cfg = defaultCategoryCoordinator.getConfig();
    const agents = cfg.categoryAgents.filter((a) => a.enabled && a.jid);
    logEntry('TEST_CATS', `🧪 Iniciando disparo de teste: 1 oferta em cada uma das ${agents.length} categorias...`);
    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      if (i > 0) await new Promise((r) => setTimeout(r, 4000));
      const deal = await pickVerifiedTestDealForCategory(ag.id);
      if (!deal) {
        logEntry('TEST_CATS', `⚠️ [${ag.name}] Nenhuma oferta qualificada encontrada.`);
        results.push(`⚠️ *${ag.name}:* sem oferta disponível`);
        continue;
      }
      const res = await executeQueuedDelivery({
        id: `test_${ag.id}_${Date.now()}`,
        type: deal.imageUrl ? 'image' : 'text',
        imageUrl: deal.imageUrl || null,
        text: deal.text,
        title: deal.title,
        store: deal.store || ag.name,
        url: deal.url || '',
        targetJids: [ag.jid],
        communityCategory: ag.id,
        source: 'TEST_CATEGORY',
        force: true,
        skipDedup: true
      });
      if (res && res.delivered > 0) {
        logEntry('TEST_CATS', `✅ [${ag.name}] Entregue: ${deal.title} (${deal.store || ''})`);
        results.push(`✅ *${ag.name}:* ${deal.title}`);
      } else {
        logEntry('TEST_CATS', `❌ [${ag.name}] Falhou (${res?.reason || 'erro'})`);
        results.push(`❌ *${ag.name}:* falhou (${res?.reason || 'erro'})`);
      }
    }
    const summary = `🧪 *TESTE DAS 5 CATEGORIAS CONCLUÍDO:*\n\n${results.join('\n')}`;
    logEntry('TEST_CATS', `🏁 Fim do teste das categorias (${results.filter((r) => r.startsWith('✅')).length}/${agents.length} entregues).`);
    return summary;
  } finally {
    categoryTestInFlight = false;
  }
}

let cmdTriggerTimer = null;
const CMD_TRIGGER_PATH = path.join(__dirname, 'logs', 'cmd.trigger');

async function exportCommunityInviteLinks() {
  if (!isConnected || !waSocket) return null;
  const cfg = defaultCategoryCoordinator.getConfig();
  const out = { exportedAt: new Date().toISOString(), mainVip: null, communityHubs: [], categories: {} };
  const tryInvite = async (jid) => {
    if (!jid) return null;
    try {
      const code = await waSocket.groupInviteCode(jid);
      return code ? `https://chat.whatsapp.com/${code}` : null;
    } catch (e) {
      return `ERR:${e?.message || 'forbidden'}`;
    }
  };
  if (cfg.mainVipJid) out.mainVip = { jid: cfg.mainVipJid, inviteUrl: await tryInvite(cfg.mainVipJid) };
  for (const hub of cfg.communityHubJids || []) {
    out.communityHubs.push({ jid: hub, inviteUrl: await tryInvite(hub) });
  }
  for (const ag of cfg.categoryAgents || []) {
    out.categories[ag.id] = {
      id: ag.id,
      name: ag.name,
      jid: ag.jid,
      inviteUrl: await tryInvite(ag.jid)
    };
  }
  const dest = path.join(__dirname, 'logs', 'community_invites.json');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, JSON.stringify(out, null, 2), 'utf8');
  logEntry('INVITES_EXPORTED', `Links da comunidade exportados em logs/community_invites.json (${Object.keys(out.categories).length} categorias)`);
  return out;
}

let instagramPostInFlight = false;

async function isInstagramCompatibleImage(url) {
  const s = String(url || '').trim();
  if (!s || !/^https:\/\//i.test(s)) return false;
  if (/terabyteshop\.com/i.test(s)) return false; // Cláusula 8.7: sem requisições automatizadas na Terabyte
  if (/(?:placeholder|coming[-_ ]?soon|no[-_ ]?image|sem[-_ ]?foto|medicamento|fbitsstatic\.net)/i.test(s)) return false;
  if (!isSafePublicUrl(s)) return false;
  const chromeUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const isOkHeaders = (res) => {
    const ct = String(res.headers['content-type'] || '').toLowerCase();
    const cc = String(res.headers['cache-control'] || '');
    const xc = String(res.headers['x-cache'] || '');
    const cl = Number(res.headers['content-length'] || 0);
    // Bloqueia na largada o placeholder "Picture coming soon..." da Puma (49448 bytes + no-store)
    if (/images\.puma\.net/i.test(s) && (cl === 49448 || /no-store/i.test(cc) || /PRIVATE_NOSTORE/i.test(xc))) {
      return false;
    }
    return ct.includes('image/jpeg') || ct.includes('image/jpg') || ct.includes('image/png') || ct.includes('image/webp');
  };
  try {
    const res = await axios.head(s, {
      timeout: 5000,
      maxRedirects: 3,
      headers: { 'User-Agent': chromeUa },
      validateStatus: (st) => st >= 200 && st < 400
    });
    return isOkHeaders(res);
  } catch (_) {
    try {
      const res = await axios.get(s, {
        timeout: 5000,
        maxRedirects: 3,
        headers: { 'User-Agent': chromeUa, Range: 'bytes=0-32' },
        responseType: 'arraybuffer',
        validateStatus: (st) => st >= 200 && st < 300
      });
      return isOkHeaders(res);
    } catch (_) {
      return false;
    }
  }
}

function buildInstagramAutoCaption(deal) {
  const siteUrl = String(process.env.PUBLIC_SITE_URL || 'https://precosmart.pages.dev').trim().replace(/\/+$/, '');
  const title = String(deal.title || 'Oferta Especial PreçoSmart').trim();
  const store = String(deal.store || 'Loja Parceira Oficial').trim();
  const textRaw = String(deal.text || deal.formattedText || '');
  const priceMatch = textRaw.match(/POR(?:\s+APENAS)?:\s*\*?(R\$\s*[\d.,]+)|POR\s+\*?(R\$\s*[\d.,]+)/i);
  const oldMatch = textRaw.match(/De\s+~?(R\$\s*[\d.,]+)~/i);
  const discMatch = textRaw.match(/-\s*(\d{1,2})%\s*OFF/i);
  const couponMatch = textRaw.match(/Cupom:\*?\s*`([^`]+)`/i);

  const priceStr = deal.price || (priceMatch ? (priceMatch[1] || priceMatch[2]) : '');
  const oldStr = deal.oldPrice || (oldMatch ? oldMatch[1] : '');
  const discStr = deal.discountPercent || (discMatch ? Number(discMatch[1]) : 0);
  const couponStr = deal.coupon || (couponMatch ? couponMatch[1] : '');

  const lines = [
    `🔥 ACHADO VERIFICADO DO DIA • PREÇOSMART! ⚡`,
    ``,
    `🛒 ${title}`,
    `🏪 Loja oficial: ${store}`
  ];

  if (oldStr && priceStr) {
    lines.push(`📉 De ${oldStr} → POR ${priceStr}${discStr >= 5 ? ` (-${discStr}% OFF!)` : ''}`);
  } else if (priceStr) {
    lines.push(`💥 POR APENAS ${priceStr}`);
  }
  if (couponStr) {
    lines.push(`🎟️ Cupom ativo: ${couponStr}`);
  }

  lines.push(``);
  lines.push(`👇 QUER PEGAR ESSE DESCONTO AGORA?`);
  lines.push(`🔗 Toque no LINK DA BIO (${siteUrl.replace(/^https?:\/\//, '')}) para ir direto na oferta e entrar grátis no Grupo VIP do WhatsApp!`);
  lines.push(``);
  lines.push(`⚠️ Preço dinâmico sujeito a alteração na loja oficial. Curadoria independente com links de afiliado.`);
  lines.push(``);
  lines.push(`#promocao #ofertas #desconto #achadinhos #precosmart #cupom #comprasonline #economia`);

  return {
    caption: lines.join('\n'),
    price: priceStr || '',
    oldPrice: oldStr || '',
    discountPercent: Number(discStr) || 0
  };
}

async function sendInstagramAutoPost(source = 'CRON_INSTAGRAM') {
  if (instagramPostInFlight) return { ok: false, reason: 'already_in_flight' };
  if (!instagramWebhookUrl || !isSafePublicUrl(instagramWebhookUrl)) {
    return { ok: false, reason: 'webhook_not_configured' };
  }

  instagramPostInFlight = true;
  try {
    // 1. Coleta instantânea (~2ms, ZERO chamadas ao encurtador Awin/tidd.ly!) de até 10 marcas reais do catálogo local
    const candidates = [];
    const seenTitles = new Set();
    const withTimeout = (promise, ms) =>
      Promise.race([
        Promise.resolve().then(() => promise),
        new Promise((resolve) => setTimeout(() => resolve(null), ms))
      ]);

    const rawPool = [];
    try {
      const awinData = awinCatalog.awinMasterData || {};
      const brandSources = [
        { key: 'nikeDeals',      store: 'Nike Brasil' },
        { key: 'kabumDeals',     store: 'KaBuM' },
        { key: 'pumaDeals',      store: 'Puma Brasil' },
        { key: 'mizunoDeals',    store: 'Mizuno Brasil' },
        { key: 'olympikusDeals', store: 'Olympikus' },
        { key: 'ceaDeals',       store: 'C&A Brasil' },
        { key: 'lgDeals',        store: 'LG Brasil' },
        { key: 'legoDeals',      store: 'LEGO Brasil' },
        { key: 'decathlonDeals', store: 'Decathlon' },
        { key: 'lacosteDeals',   store: 'Lacoste Brasil' },
        { key: 'amazonDeals',    store: 'Amazon Brasil' },
        { key: 'mlDeals',        store: 'Mercado Livre' },
        { key: 'products',       store: '' }
      ];
      const offsetSeed = Math.floor(Date.now() / 60000);
      const parseAwinBRL = (val) => {
        if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
        const s = String(val || '').replace(/[^\d.,]/g, '').trim();
        if (!s) return 0;
        return s.includes(',') ? (parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0) : (parseFloat(s) || 0);
      };
      for (const src of brandSources) {
        const list = Array.isArray(awinData[src.key]) ? awinData[src.key] : [];
        if (list.length === 0) continue;
        const startIdx = offsetSeed % list.length;
        const discountedItems = [];
        const fallbackItems = [];
        for (let step = 0; step < Math.min(list.length, 160) && discountedItems.length < 2; step++) {
          const p = list[(startIdx + step * 7) % list.length];
          const img = String(p?.imageUrl || p?.image || '').trim().replace(/^http:\/\//i, 'https://');
          if (!p?.title || !/^https:\/\//i.test(img)) continue;
          if (/fbitsstatic\.net|medicamento|coming[-_ ]?soon|placeholder/i.test(img)) continue;
          const cur = parseAwinBRL(p.priceCurrent || p.priceNum || p.price);
          const old = parseAwinBRL(p.priceOriginal || p.oldPriceNum || p.oldPrice);
          if (!(cur > 15)) continue;
          const fmtPrice = `R$ ${cur.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          const fmtOld = old > cur ? `R$ ${old.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '';
          const disc = old > cur ? Math.round(((old - cur) / old) * 100) : (parseInt(String(p.discount || p.discountPercent || '0').replace(/[^\d]/g, ''), 10) || 0);
          const itemObj = {
            title: String(p.title).trim(),
            store: src.store || String(p.advertiser || p.store || 'Loja Parceira Oficial').trim(),
            price: fmtPrice,
            oldPrice: fmtOld,
            discountPercent: disc,
            imageUrl: img,
            url: p.deeplinkTracking || p.affiliateUrl || p.deeplink || p.url || (process.env.PUBLIC_SITE_URL || 'https://precosmart.pages.dev'),
            text: `${p.title}\nPOR: ${fmtPrice}`
          };
          if (disc >= 15) discountedItems.push(itemObj);
          else if (fallbackItems.length < 1) fallbackItems.push(itemObj);
        }
        const picked = discountedItems.length > 0 ? discountedItems : fallbackItems;
        for (const it of picked) rawPool.push(it);
      }
    } catch (e) {
      logEntry('WARN', `Erro ao coletar pool Awin para Instagram: ${e.message}`);
    }

    // 2. Complementa em paralelo com Shopee + Amazon + ML ao vivo (timeout curto de 6s, sem travar se demorar)
    const liveExtras = await Promise.all([
      withTimeout(Promise.resolve().then(() => getSpecificShopeeDeal()).catch(() => null), 6000),
      withTimeout(Promise.resolve().then(() => getSpecificAmazonDeal()).catch(() => null), 6000),
      withTimeout(Promise.resolve().then(() => getSpecificMLDeal()).catch(() => null), 6000)
    ]);
    for (const d of liveExtras) {
      if (d && d.title && d.imageUrl) {
        // Insere no início da fila para nunca ser cortado pelo slice()
        rawPool.unshift({ ...d, imageUrl: String(d.imageUrl).replace(/^http:\/\//i, 'https://') });
      }
    }

    // 3. Filtro rápido sem congestionar CPU/TLS (0.25 vCPU): remove URLs inseguras/placeholder e entrega até 24
    // candidatos diversos ao pipeline de 12 Agentes (onde o Agente 11 valida HTTP 200, headers, SHA-256 e entropia)
    for (const d of rawPool.slice(0, 24)) {
      if (!d || !d.title || !d.imageUrl) continue;
      const imgStr = String(d.imageUrl).trim();
      if (!/^https:\/\//i.test(imgStr) || !isSafePublicUrl(imgStr)) continue;
      if (/terabyteshop\.com|placeholder|coming[-_ ]?soon|no[-_ ]?image|sem[-_ ]?foto|medicamento|fbitsstatic\.net/i.test(imgStr)) continue;
      const normTitle = String(d.title).toLowerCase().slice(0, 40);
      if (seenTitles.has(normTitle)) continue;
      seenTitles.add(normTitle);
      candidates.push(d);
    }

    const result = await runInstagramViralPipeline({
      source,
      candidates,
      webhookUrl: instagramWebhookUrl,
      env: process.env
    });

    if (result.ok) {
      logEntry(
        'INSTAGRAM',
        `🚀 10 Agentes Virais -> Make (${result.status}) | score=${result.viralScore}/100 (${result.niche}) | arte=${result.imageMode} | metodo=${result.metodo_id} (${result.modo}/${result.variacao_controlada}) | ${result.title} (${result.store})`
      );
    } else {
      logEntry('WARN', `Pipeline 10 Agentes Instagram (${source}): ${result.reason} | ${result.o_que_mudou_proximo_ciclo || ''}`);
    }
    return result;
  } catch (err) {
    logEntry('WARN', `Falha no pipeline de 10 Agentes Instagram: ${err.message}`);
    return { ok: false, reason: err.message };
  } finally {
    instagramPostInFlight = false;
  }
}

function executeConsoleCommand(rawCmd) {
  const cmd = String(rawCmd || '').trim().toLowerCase();
  if (!cmd) return;
  if (cmd === 'testar-categorias' || cmd === '/testarcategorias' || cmd === '/testar-categorias') {
    dispatchTestOfferPerCategory().catch((err) => logEntry('ERROR', `Erro no teste console: ${err.message}`));
  } else if (cmd === 'export-invites') {
    exportCommunityInviteLinks().catch((err) => logEntry('ERROR', `Erro ao exportar convites: ${err.message}`));
  } else if (cmd === 'post-instagram') {
    sendInstagramAutoPost('CONSOLE_TEST').catch((err) => logEntry('ERROR', `Erro no post Instagram: ${err.message}`));
  } else if (cmd === 'post-instagram-reel') {
    sendInstagramAutoPost('CONSOLE_REEL').catch((err) => logEntry('ERROR', `Erro no Reel Instagram: ${err.message}`));
  } else if (cmd === 'status') {
    logEntry('STATUS', `connected=${isConnected} queue=${dispatchQueue.length} catAgents=${defaultCategoryCoordinator.getStatus().activeCategoryAgents}`);
  }
}

function attachConsoleCommands() {
  if (process.stdin && typeof process.stdin.on === 'function') {
    try {
      process.stdin.setEncoding('utf8');
      if (typeof process.stdin.resume === 'function') process.stdin.resume();
      let buf = '';
      process.stdin.on('data', (chunk) => {
        buf += String(chunk || '');
        const lines = buf.split(/\r\n|\n|\r/);
        buf = lines.pop() || '';
        for (const raw of lines) executeConsoleCommand(raw);
      });
    } catch (_) {}
  }

  // Fallback imune a TTY/wrapper de containers Docker/Pterodactyl: arquivo one-shot logs/cmd.trigger
  if (!cmdTriggerTimer) {
    cmdTriggerTimer = setInterval(() => {
      if (isShuttingDown) return;
      try {
        if (!fs.existsSync(CMD_TRIGGER_PATH)) return;
        const raw = fs.readFileSync(CMD_TRIGGER_PATH, 'utf8').trim();
        if (!raw) {
          try { fs.unlinkSync(CMD_TRIGGER_PATH); } catch (_) {}
          return;
        }
        const needsWa = !/^(?:post-instagram(?:-reel)?|status)$/i.test(raw);
        if (needsWa && (!isConnected || !waSocket)) return;
        try { fs.unlinkSync(CMD_TRIGGER_PATH); } catch (_) {}
        for (const line of raw.split(/\r\n|\n|\r/)) {
          executeConsoleCommand(line);
        }
      } catch (_) {}
    }, 3000);
    if (typeof cmdTriggerTimer.unref === 'function') cmdTriggerTimer.unref();
  }
}

// ── Bootstrap Seguro: 1) Lock Exclusivo -> 2) Estado -> 3) HTTP -> 4) Baileys ─
async function bootstrap() {
  logEntry('BOOT', '🚀 PreçoSmart WhatsApp Bot v3.0 iniciando...');
  attachConsoleCommands();

  // 1. Adquire trava exclusiva ANTES de abrir porta HTTP, loops ou Baileys!
  globalSessionLock = new SessionLock({
    lockPath: LOCK_PATH,
    heartbeatMs: 5000,
    staleTimeoutMs: 30000
  });
  const lockRes = globalSessionLock.acquire();
  if (!lockRes.success) {
    logEntry('FATAL', `[SESSION-LOCK] 🛑 Inicialização abortada: ${lockRes.reason}. Encerrando imediatamente para impedir processo zumbi ou conflito 440.`);
    process.exit(1);
  }
  logEntry('BOOT', `✅ [SESSION-LOCK] Trava exclusiva ativa em ${LOCK_PATH} (PID ${process.pid}).`);

  // 2. Restaura estado persistido do piloto automático
  try {
    const st = await rotationState.load();
    if (st && typeof st.isAutoPilotActive === 'boolean') {
      isAutoPilotActive = st.isAutoPilotActive;
      logEntry('BOOT', `Piloto automático restaurado: ${isAutoPilotActive ? 'ATIVO' : 'PAUSADO'}`);
    }
  } catch (e) {
    logEntry('WARN', `Não foi possível restaurar rotationState: ${e.message}`);
  }

  // 3. Inicia servidor HTTP com tratamento fail-fast de EADDRINUSE
  await new Promise((resolve, reject) => {
    httpServer = app.listen(PORT, '0.0.0.0', () => {
      logEntry('SERVER', `Dashboard rodando na porta ${PORT} (http://localhost:${PORT})`);
      resolve();
    });
    httpServer.on('error', (err) => {
      logEntry('FATAL', `Erro fatal no servidor HTTP porta ${PORT}: ${err.code || err.message}`);
      try { if (globalSessionLock) globalSessionLock.release(); } catch (_) {}
      reject(err);
    });
  });

  // 4. Inicia loops de fundo anti-sobreposição, crons e keep-alive
  startKeepAlive();
  startBackgroundLoops();
  setupCronJobs();

  // 5. Conecta no WhatsApp via Baileys
  await connectWhatsApp();
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('[FATAL BOOTSTRAP]', err);
    try { if (globalSessionLock) globalSessionLock.release(); } catch (_) {}
    process.exit(1);
  });
}

module.exports = {
  app,
  isValidImageBuffer,
  prepareWhatsAppImage,
  clampBatchCount,
  dispatchQueue,
  gracefulShutdown
};
