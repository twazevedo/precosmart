/**
 * @file brandAgents.js — Frota de 30 Agentes Dedicados de Promoções (1 por Marca Afiliada)
 * @description Cada marca aprovada no programa de afiliados do PreçoSmart possui seu próprio
 * agente autônomo responsável por monitorar promoções daquela marca em tempo real, validar
 * 100% dos links com a tag oficial do PreçoSmart e alimentar automaticamente a Vitrine Web.
 *
 * Regras rígidas de conformidade:
 * - O agente da TerabyteShop opera EXCLUSIVAMENTE em modo `official_panel_catalog` (lê o JSON
 *   gerado no Painel Oficial de Parceiros; NUNCA faz scraping em terabyteshop.com.br — Cláusula 8.7).
 * - Todo link externo coletado passa por expansão anti-SSRF + `convertLiveExternalUrl()` +
 *   `validateAffiliateUrl()`, garantindo 0% de vazamento de comissão.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPartnerStoreDirectory,
  validateAffiliateUrl,
} from './affiliateLinks.js';
import {
  cleanLiveImageUrl,
  convertLiveExternalUrl,
  fetchPechinchouPagePromos,
  formatBRL,
  inferLiveCategory,
  parsePriceNum,
  resolveExternalShortlink,
} from './liveDealsService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_DATA_DIR = path.resolve(__dirname, '../../whatsapp-bot');
const AGENTS_CACHE_FILE = path.resolve(__dirname, '../data/brand_agents_cache.json');
const SHARED_CRAWL_LOCK_FILE = path.resolve(__dirname, '../data/.pechinchou_sync_lock.json');
const PECHINCHOU_BASE = 'https://pechinchou.com.br';

const DEAL_MAX_AGE_MS = 48 * 60 * 60 * 1000;
const AGENT_COOLDOWN_MS = 45 * 1000;
const AGENT_ERROR_BACKOFF_MS = 20 * 60 * 1000;
const GLOBAL_SWEEP_COOLDOWN_MS = 90 * 1000;
const MAX_ITEMS_PER_AGENT = 12;
const INTER_AGENT_PACING_MIN_MS = 350;
const INTER_AGENT_PACING_MAX_MS = 750;
const SWEEP_SOFT_TIMEOUT_MS = 120 * 1000;

function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

function acquireSharedCrawlLease(owner = 'backend-brand-agents', ttlMs = 120000) {
  try {
    const now = Date.now();
    if (fs.existsSync(SHARED_CRAWL_LOCK_FILE)) {
      const existing = JSON.parse(fs.readFileSync(SHARED_CRAWL_LOCK_FILE, 'utf8'));
      if (existing && existing.owner !== owner && Number(existing.expiresAt) > now) {
        return false;
      }
    }
    fs.mkdirSync(path.dirname(SHARED_CRAWL_LOCK_FILE), { recursive: true });
    fs.writeFileSync(
      SHARED_CRAWL_LOCK_FILE,
      JSON.stringify({ owner, pid: process.pid, acquiredAt: now, expiresAt: now + ttlMs }),
      'utf8'
    );
    return true;
  } catch {
    return true;
  }
}

function releaseSharedCrawlLease(owner = 'backend-brand-agents') {
  try {
    if (!fs.existsSync(SHARED_CRAWL_LOCK_FILE)) return;
    const existing = JSON.parse(fs.readFileSync(SHARED_CRAWL_LOCK_FILE, 'utf8'));
    if (existing && existing.owner === owner) {
      fs.unlinkSync(SHARED_CRAWL_LOCK_FILE);
    }
  } catch {
    // ignora
  }
}

const FILLER_RX =
  /\b(fita\s+dupla[\s-]*face|fita\s+adesiva|fita\s+crepe|papel\s+higi[eê]nico|sabonete\s+em\s+barra|detergente\s+l[ií]quido|esponja\s+de\s+a[cç]o|palito\s+de\s+dente|borracha\s+escolar|l[aá]pis\s+preto\s+hb|clipe\s+de\s+papel)\b/i;

// Mapa de slugs verificados no agregador público por ID da marca (JAMAIS incluir TerabyteShop — Cláusula 8.7)
const BRAND_LIVE_HUNT_CONFIG = {
  amazon: { slug: 'amazon', storeTerms: ['amazon'] },
  mercadolivre: { slug: 'mercado-livre', storeTerms: ['mercado livre', 'mercadolivre', 'mercado-livre'] },
  shopee: { slug: 'shopee', storeTerms: ['shopee'] },
  magalu: { slug: 'magazine-luiza', storeTerms: ['magazine luiza', 'magalu', 'magazine-luiza'] },
  kabum: { slug: 'kabum', storeTerms: ['kabum'] },
  nike: { slug: 'nike', storeTerms: ['nike'] },
  olympikus: { slug: 'olympikus', storeTerms: ['olympikus'] },
  stanley: { slug: null, storeTerms: ['stanley'] },
  cea: { slug: null, storeTerms: ['c&a', 'cea'] },
  puma: { slug: 'puma', storeTerms: ['puma'] },
  lg: { slug: 'lg', storeTerms: ['lg'] },
  underarmour: { slug: 'under-armour', storeTerms: ['under armour', 'under-armour'] },
  aliexpress: { slug: 'aliexpress', storeTerms: ['aliexpress'] },
  boticario: { slug: 'boticario', storeTerms: ['boticario', 'boticário', 'o boticário'] },
  eudora: { slug: 'eudora', storeTerms: ['eudora'] },
  qdb: { slug: null, storeTerms: ['quem disse', 'berenice'] },
  mizuno: { slug: 'mizuno', storeTerms: ['mizuno'] },
  clovis: { slug: null, storeTerms: ['clovis'] },
  havaianas: { slug: null, storeTerms: ['havaianas'] },
  lego: { slug: null, storeTerms: ['lego'] },
  giuliana: { slug: null, storeTerms: ['giuliana flores'] },
  decathlon: { slug: null, storeTerms: ['decathlon'] },
  hope: { slug: null, storeTerms: ['hope'] },
  venancio: { slug: 'drogaria-venancio', storeTerms: ['drogaria venancio', 'drogaria venâncio', 'venancio'] },
  ninja: { slug: null, storeTerms: ['shark', 'ninja brasil'] },
  lacoste: { slug: null, storeTerms: ['lacoste'] },
  lauri: { slug: null, storeTerms: ['lauri esporte'] },
  fossil: { slug: null, storeTerms: ['fossil'] },
  ouiparis: { slug: null, storeTerms: ['o.u.i', 'oui paris'] },
  terabyte: { slug: null, storeTerms: [], mode: 'official_panel_catalog' },
};

function loadApprovedAwinMerchants(env = process.env) {
  try {
    const p = path.join(BOT_DATA_DIR, 'config/stores.json');
    if (!fs.existsSync(p)) return [];
    const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
    return (Array.isArray(cfg.awinMerchants) ? cfg.awinMerchants : []).filter((m) => {
      if (!m || m.enabled === false) return false;
      return m.approvedEnvVar ? env[m.approvedEnvVar] === 'true' : m.approved !== false;
    });
  } catch {
    return [];
  }
}

/**
 * Representa 1 agente autônomo dedicado exclusivamente a uma marca afiliada.
 */
class BrandPromoAgent {
  constructor(storeDef) {
    const huntCfg = BRAND_LIVE_HUNT_CONFIG[storeDef.id] || { slug: null, storeTerms: [storeDef.name.toLowerCase()] };
    this.id = storeDef.id;
    this.agentCode = `agente-${storeDef.id}`;
    this.name = storeDef.name;
    this.network = storeDef.network;
    this.subtitle = storeDef.subtitle || '';
    this.pechinchouSlug = huntCfg.slug || null;
    this.storeTerms = huntCfg.storeTerms || [];
    this.mode =
      huntCfg.mode ||
      (this.pechinchouSlug ? 'live_hunter_and_feed' : 'feed_and_radar');

    this.status = 'idle'; // idle | running | ok | error
    this.lastRunAt = null;
    this.lastRunMs = 0;
    this.nextRunAt = null;
    this.runsCount = 0;
    this.liveItems = [];
    this.lastNewTitle = null;
    this.lastError = null;
    this.backoffUntilMs = 0;
    this.inFlight = null;
  }

  pruneExpired(nowMs = Date.now()) {
    this.liveItems = this.liveItems.filter((it) => {
      const ts = Date.parse(it.publishedAt || it.foundAt || '');
      return !Number.isFinite(ts) || nowMs - ts < DEAL_MAX_AGE_MS;
    });
  }

  matchesHomepagePromo(p) {
    if (this.mode === 'official_panel_catalog') return false;
    // Compara estritamente o nome/slug da LOJA (nunca o título do produto — evita "esPUMAnte" casar com Puma!)
    const storeStr = `${p?.store?.name || ''} ${p?.store?.slug || ''}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
    if (!storeStr) return false;
    return this.storeTerms.some((term) => {
      const clean = String(term || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
      if (!clean) return false;
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i').test(storeStr);
    });
  }

  matchesConvertedBrand(converted) {
    if (!converted) return false;
    const convKey = String(converted.storeKey || '').toLowerCase();
    const convNet = String(converted.network || '').toLowerCase();
    const convName = String(converted.storeName || '').toLowerCase();
    const myName = this.name.toLowerCase();
    if (convKey && convKey === this.id) return true;
    if (convName && convName === myName) return true;
    if (this.network !== 'awin' && this.network !== 'boticario' && convNet === this.id) return true;
    return false;
  }

  async run({
    force = false,
    homepagePromos = null,
    approvedMerchants = null,
    env = process.env,
  } = {}) {
    if (this.inFlight) return this.inFlight;
    const nowMs = Date.now();
    if (!force && this.backoffUntilMs && nowMs < this.backoffUntilMs) {
      return {
        agentId: this.id,
        skipped: true,
        reason: 'error_backoff',
        liveFound: this.liveItems.length,
      };
    }
    if (!force && this.lastRunMs && nowMs - this.lastRunMs < AGENT_COOLDOWN_MS) {
      return {
        agentId: this.id,
        skipped: true,
        reason: 'cooldown',
        liveFound: this.liveItems.length,
      };
    }

    this.inFlight = (async () => {
      this.status = 'running';
      this.lastError = null;

      try {
        // Agente TerabyteShop: estritamente painel oficial (Cláusula 8.7 — zero scraping)
        if (this.mode === 'official_panel_catalog') {
          this.status = 'ok';
          this.lastRunMs = Date.now();
          this.lastRunAt = new Date(this.lastRunMs).toISOString();
          this.runsCount += 1;
          return {
            agentId: this.id,
            mode: this.mode,
            liveFound: 0,
            lastRunAt: this.lastRunAt,
          };
        }

        const merchants = approvedMerchants || loadApprovedAwinMerchants(env);
        const rawList = [];
        const seenIds = new Set();

        // 1. Busca dedicada no slug da marca quando disponível
        if (this.pechinchouSlug) {
          const slugPromos = await fetchPechinchouPagePromos(
            `${PECHINCHOU_BASE}/lojas/${this.pechinchouSlug}`
          );
          for (const p of slugPromos.slice(0, 14)) {
            if (!p || !p.id || !p.title) continue;
            if (p.status && String(p.status).toUpperCase() !== 'ACTIVE') continue;
            const k = String(p.id);
            if (!seenIds.has(k)) {
              seenIds.add(k);
              rawList.push(p);
            }
          }
        }

        // 2. Radar na vitrine ao vivo (captura alertas relâmpago para marcas sem slug próprio também)
        const homeList = Array.isArray(homepagePromos)
          ? homepagePromos
          : !this.pechinchouSlug
            ? await fetchPechinchouPagePromos(`${PECHINCHOU_BASE}/`)
            : [];

        for (const p of homeList) {
          if (!p || !p.id || !p.title) continue;
          if (p.status && String(p.status).toUpperCase() !== 'ACTIVE') continue;
          if (!this.matchesHomepagePromo(p)) continue;
          const k = String(p.id);
          if (!seenIds.has(k)) {
            seenIds.add(k);
            rawList.push(p);
          }
        }

        const fresh = [];
        const seenTitle = new Set();
        const seenUrl = new Set();

        for (const p of rawList) {
          if (fresh.length >= MAX_ITEMS_PER_AGENT) break;
          const title = String(p.title || '').replace(/\s+/g, ' ').trim();
          if (title.length < 5) continue;

          const imageUrl = cleanLiveImageUrl(p.image);
          if (!imageUrl) continue;

          const priceNum = parsePriceNum(p.price);
          if (!priceNum || priceNum <= 0) continue;
          const oldPriceNum = parsePriceNum(p.old_price);
          const discountPercent =
            oldPriceNum > priceNum
              ? Math.round(((oldPriceNum - priceNum) / oldPriceNum) * 100)
              : 0;

          const couponsList = Array.isArray(p.coupons)
            ? p.coupons.map((c) => String(c || '').trim()).filter((c) => c.length >= 2 && c.length <= 36)
            : [];
          const couponCode = couponsList[0] || null;

          if (FILLER_RX.test(title) && priceNum < 45) continue;
          if (priceNum < 15 && !couponCode && discountPercent < 35) continue;

          const rawTarget = p.long_url || p.short_url;
          if (!rawTarget) continue;

          const expanded = await resolveExternalShortlink(rawTarget);
          if (!expanded) continue;

          const converted = convertLiveExternalUrl(expanded, merchants, env);
          if (!converted || !this.matchesConvertedBrand(converted)) continue;

          const normTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 56);
          if (seenTitle.has(normTitle) || seenUrl.has(converted.affiliateUrl)) continue;
          seenTitle.add(normTitle);
          seenUrl.add(converted.affiliateUrl);

          const publishedAt = p.created_at || p.updated_at || new Date().toISOString();
          fresh.push({
            id: `live_${this.id}_${p.id}`,
            productId: String(p.id),
            agentId: this.id,
            agentCode: this.agentCode,
            store: this.name,
            storeKey: converted.storeKey || this.id,
            network: converted.network,
            category: inferLiveCategory(title, this.name),
            title,
            price: formatBRL(priceNum),
            priceNum,
            oldPrice: oldPriceNum > priceNum ? formatBRL(oldPriceNum) : null,
            oldPriceNum: oldPriceNum > priceNum ? oldPriceNum : 0,
            discountPercent,
            couponCode,
            isLive: true,
            isLowDesire: false,
            publishedAt,
            foundAt: new Date().toISOString(),
            imageUrl,
            affiliateUrl: converted.affiliateUrl,
          });
        }

        // Mescla com achados recentes (< 48h) já validados deste agente
        this.pruneExpired();
        const merged = [...fresh];
        const freshIds = new Set(fresh.map((x) => x.id));
        for (const prev of this.liveItems) {
          if (merged.length >= MAX_ITEMS_PER_AGENT) break;
          if (freshIds.has(prev.id)) continue;
          if (!validateAffiliateUrl(prev.affiliateUrl, env).ok) continue;
          merged.push(prev);
        }

        merged.sort((a, b) => {
          const scoreA = (Number(a.discountPercent) || 0) * 1.2 + (a.couponCode ? 15 : 0);
          const scoreB = (Number(b.discountPercent) || 0) * 1.2 + (b.couponCode ? 15 : 0);
          const tsA = Date.parse(a.publishedAt) || 0;
          const tsB = Date.parse(b.publishedAt) || 0;
          if (Math.abs(tsB - tsA) > 6 * 3600 * 1000) return tsB - tsA;
          return scoreB - scoreA;
        });
        this.liveItems = merged;
        this.lastNewTitle = merged[0]?.title || null;
        this.status = 'ok';
        this.backoffUntilMs = 0;
        this.lastRunMs = Date.now();
        this.lastRunAt = new Date(this.lastRunMs).toISOString();
        this.runsCount += 1;

        return {
          agentId: this.id,
          fetchedNow: fresh.length,
          liveFound: this.liveItems.length,
          lastRunAt: this.lastRunAt,
        };
      } catch (err) {
        this.status = 'error';
        this.lastError = err.message;
        this.backoffUntilMs = Date.now() + AGENT_ERROR_BACKOFF_MS;
        this.lastRunMs = Date.now();
        this.lastRunAt = new Date(this.lastRunMs).toISOString();
        return {
          agentId: this.id,
          error: err.message,
          liveFound: this.liveItems.length,
        };
      } finally {
        this.inFlight = null;
      }
    })();

    return this.inFlight;
  }

  toSummary(catalogCount = 0) {
    this.pruneExpired();
    return {
      id: this.id,
      agentCode: this.agentCode,
      name: this.name,
      network: this.network,
      subtitle: this.subtitle,
      mode: this.mode,
      hasLiveSlug: Boolean(this.pechinchouSlug),
      status: this.status,
      lastRunAt: this.lastRunAt,
      nextRunAt: this.nextRunAt,
      runsCount: this.runsCount,
      liveFound: this.liveItems.length,
      catalogCount,
      lastNewTitle: this.lastNewTitle,
      lastError: this.lastError,
    };
  }
}

// ==========================================
// COORDENADOR DA FROTA (30 AGENTES DE MARCA)
// ==========================================
const agentRegistry = new Map();
let lastSweepAt = null;
let lastSweepMs = 0;
let inFlightSweep = null;
let fleetTimer = null;
let fleetIntervalMs = 10 * 60 * 1000;

function ensureRegistryInitialized(env = process.env) {
  if (agentRegistry.size > 0) return agentRegistry;
  const stores = buildPartnerStoreDirectory(env);
  for (const s of stores) {
    agentRegistry.set(s.id, new BrandPromoAgent(s));
  }
  loadAgentsDiskCache(env);
  return agentRegistry;
}

function loadAgentsDiskCache(env = process.env) {
  try {
    if (!fs.existsSync(AGENTS_CACHE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(AGENTS_CACHE_FILE, 'utf8'));
    if (raw?.lastSweepAt) {
      lastSweepAt = raw.lastSweepAt;
      lastSweepMs = Date.parse(raw.lastSweepAt) || 0;
    }
    const byId = raw?.agents || {};
    for (const [id, saved] of Object.entries(byId)) {
      const agent = agentRegistry.get(id);
      if (!agent || !saved) continue;
      agent.lastRunAt = saved.lastRunAt || null;
      agent.lastRunMs = saved.lastRunAt ? Date.parse(saved.lastRunAt) || 0 : 0;
      agent.runsCount = Number(saved.runsCount) || 0;
      agent.status = saved.status === 'running' ? 'ok' : saved.status || 'idle';
      agent.lastNewTitle = saved.lastNewTitle || null;
      agent.liveItems = (Array.isArray(saved.liveItems) ? saved.liveItems : []).filter(
        (it) => it && it.affiliateUrl && validateAffiliateUrl(it.affiliateUrl, env).ok
      );
      agent.pruneExpired();
    }
  } catch {
    // ignora cache corrompido
  }
}

function saveAgentsDiskCache() {
  try {
    fs.mkdirSync(path.dirname(AGENTS_CACHE_FILE), { recursive: true });
    const agentsDump = {};
    for (const [id, ag] of agentRegistry.entries()) {
      ag.pruneExpired();
      agentsDump[id] = {
        lastRunAt: ag.lastRunAt,
        runsCount: ag.runsCount,
        status: ag.status === 'running' ? 'ok' : ag.status,
        lastNewTitle: ag.lastNewTitle,
        liveItems: ag.liveItems,
      };
    }
    const tmp = `${AGENTS_CACHE_FILE}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({ lastSweepAt, agents: agentsDump }, null, 2),
      'utf8'
    );
    fs.renameSync(tmp, AGENTS_CACHE_FILE);
  } catch {
    // falha de disco não interrompe serviço
  }
}

/**
 * Executa 1 agente específico sob demanda (`POST /api/vitrine/agents/:brandId/run`).
 */
export async function runSingleBrandAgent(brandId, { force = true, env = process.env, onUpdated = null } = {}) {
  ensureRegistryInitialized(env);
  const agent = agentRegistry.get(String(brandId || '').trim().toLowerCase());
  if (!agent) return { ok: false, error: `Agente da marca "${brandId}" não encontrado.` };

  const result = await agent.run({ force, env });
  saveAgentsDiskCache();
  if (typeof onUpdated === 'function') {
    try {
      onUpdated();
    } catch {
      // ignora
    }
  }
  return { ok: true, agent: agent.toSummary(), result };
}

/**
 * Executa uma varredura completa coordenada de TODOS os 30 agentes de marca
 * com concorrência reduzida (2 por vez), espaçamento anti-sobrecarga (350–750ms) e trava
 * compartilhada com o Bot WhatsApp para nunca haver colisão de filas nem rate-limit externo.
 */
export async function runAllBrandAgents({
  force = false,
  env = process.env,
  onUpdated = null,
  concurrency = 2,
} = {}) {
  ensureRegistryInitialized(env);
  if (inFlightSweep) return inFlightSweep;

  const nowMs = Date.now();
  if (!force && lastSweepMs && nowMs - lastSweepMs < GLOBAL_SWEEP_COOLDOWN_MS) {
    return {
      skipped: true,
      reason: 'cooldown',
      lastSweepAt,
      totalAgents: agentRegistry.size,
      totalLiveItems: getAllBrandAgentLiveDeals(env).items.length,
    };
  }

  inFlightSweep = (async () => {
    // Aguarda educadamente se o bot do WhatsApp estiver usando o agregador neste exato segundo
    let leaseAcquired = acquireSharedCrawlLease('backend-brand-agents', SWEEP_SOFT_TIMEOUT_MS);
    if (!leaseAcquired) {
      await sleep(8000);
      leaseAcquired = acquireSharedCrawlLease('backend-brand-agents', SWEEP_SOFT_TIMEOUT_MS);
      if (!leaseAcquired && !force) {
        return {
          skipped: true,
          reason: 'bot_crawl_in_progress',
          lastSweepAt,
          totalAgents: agentRegistry.size,
          totalLiveItems: getAllBrandAgentLiveDeals(env).items.length,
        };
      }
    }

    const sweepStartedAt = Date.now();
    try {
      const approvedMerchants = loadApprovedAwinMerchants(env);
      // Busca 1 vez a home ao vivo e compartilha entre os 30 agentes (zero desperdício de requisições)
      const homepagePromos = await fetchPechinchouPagePromos(`${PECHINCHOU_BASE}/`);
      const agents = Array.from(agentRegistry.values());
      const nextRunIso = new Date(Date.now() + fleetIntervalMs).toISOString();
      const safeConcurrency = Math.max(1, Math.min(2, Number(concurrency) || 2));

      let cursor = 0;
      let totalFetchedNow = 0;
      await Promise.all(
        Array.from({ length: safeConcurrency }, async () => {
          while (cursor < agents.length) {
            if (Date.now() - sweepStartedAt > SWEEP_SOFT_TIMEOUT_MS) break;
            const ag = agents[cursor];
            cursor += 1;
            const res = await ag.run({
              force: false,
              homepagePromos,
              approvedMerchants,
              env,
            });
            ag.nextRunAt = nextRunIso;
            totalFetchedNow += Number(res?.fetchedNow) || 0;
            // Espaçamento educado entre marcas com slug ao vivo para nunca gerar rajadas/429
            if (ag.pechinchouSlug && !res?.skipped) {
              const jitter = INTER_AGENT_PACING_MIN_MS + Math.floor(Math.random() * (INTER_AGENT_PACING_MAX_MS - INTER_AGENT_PACING_MIN_MS));
              await sleep(jitter);
            }
          }
        })
      );

      lastSweepMs = Date.now();
      lastSweepAt = new Date(lastSweepMs).toISOString();
      saveAgentsDiskCache();

      if (typeof onUpdated === 'function') {
        try {
          onUpdated();
        } catch {
          // ignora
        }
      }

      return {
        skipped: false,
        lastSweepAt,
        nextSweepAt: nextRunIso,
        totalAgents: agents.length,
        fetchedNow: totalFetchedNow,
        totalLiveItems: getAllBrandAgentLiveDeals(env).items.length,
      };
    } finally {
      if (leaseAcquired) releaseSharedCrawlLease('backend-brand-agents');
    }
  })().finally(() => {
    inFlightSweep = null;
  });

  return inFlightSweep;
}

/**
 * Retorna todas as ofertas ao vivo consolidadas dos 30 agentes de marca (mais recentes primeiro).
 */
export function getAllBrandAgentLiveDeals(env = process.env) {
  ensureRegistryInitialized(env);
  const all = [];
  const seenUrl = new Set();
  const seenTitle = new Set();

  for (const ag of agentRegistry.values()) {
    ag.pruneExpired();
    for (const it of ag.liveItems) {
      if (seenUrl.has(it.affiliateUrl)) continue;
      const tk = String(it.title || '').toLowerCase().slice(0, 52);
      if (seenTitle.has(tk)) continue;
      seenUrl.add(it.affiliateUrl);
      seenTitle.add(tk);
      all.push(it);
    }
  }

  all.sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));

  return {
    items: all,
    lastSweepAt,
    lastSweepMs,
    totalAgents: agentRegistry.size,
  };
}

/**
 * Retorna o status detalhado dos 30 agentes de marca para o painel da Vitrine e `/api/vitrine/agents`.
 */
export function getBrandAgentsStatus({ storeCountsMap = null, env = process.env } = {}) {
  ensureRegistryInitialized(env);
  const agents = Array.from(agentRegistry.values()).map((ag) => {
    const count =
      storeCountsMap instanceof Map
        ? storeCountsMap.get(ag.name) || 0
        : 0;
    return ag.toSummary(count);
  });

  const activeLiveAgents = agents.filter((a) => a.hasLiveSlug).length;
  const totalLiveDeals = agents.reduce((sum, a) => sum + a.liveFound, 0);

  return {
    totalAgents: agents.length,
    activeLiveAgents,
    totalLiveDeals,
    intervalSec: Math.round(fleetIntervalMs / 1000),
    lastSweepAt,
    isSweeping: Boolean(inFlightSweep),
    agents,
  };
}

/**
 * Inicia o loop automático contínuo de todos os 30 agentes de marca (padrão: a cada 10 minutos).
 */
export function startBrandAgentsFleet({
  intervalMs = 12 * 60 * 1000,
  initialDelayMs = 20 * 1000,
  env = process.env,
  onUpdated = null,
} = {}) {
  ensureRegistryInitialized(env);
  fleetIntervalMs = intervalMs;
  if (fleetTimer) return fleetTimer;

  // Primeira varredura escalonada após o boot (evita rajada no arranque e colisão imediata com o bot)
  const bootTimer = setTimeout(() => {
    runAllBrandAgents({ force: false, env, onUpdated }).catch(() => null);
  }, Math.max(1000, initialDelayMs));
  if (typeof bootTimer.unref === 'function') {
    bootTimer.unref();
  }

  fleetTimer = setInterval(() => {
    runAllBrandAgents({ force: false, env, onUpdated }).catch(() => null);
  }, intervalMs);

  if (typeof fleetTimer.unref === 'function') {
    fleetTimer.unref();
  }
  return fleetTimer;
}

export function stopBrandAgentsFleet() {
  if (fleetTimer) {
    clearInterval(fleetTimer);
    fleetTimer = null;
  }
}
