/**
 * @file liveDealsService.js — Motor de Atualização Contínua de Promoções em Tempo Real
 * @description Busca automaticamente novas promoções a cada 10 minutos (e sob demanda com cooldown),
 * expande encurtadores com proteção anti-SSRF, substitui 100% das tags de terceiros pelas tags
 * oficiais do PreçoSmart via `affiliateLinks.js`, rejeita links não verificáveis e persiste
 * o cache em `backend/data/live_deals_cache.json`.
 *
 * Conformidade legal:
 * - Nunca faz scraping em `terabyteshop.com.br` (Cláusula 8.7).
 * - Nunca repassa shortlink de terceiros (`s.shopee.com.br/<outro>`, `meli.la`, `amzn.to`) sem expandir
 *   para o domínio da loja e re-assinar com o ID oficial do PreçoSmart.
 */

import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  decorateAffiliateUrl,
  getAffiliateConfig,
  validateAffiliateUrl,
} from './affiliateLinks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_DATA_DIR = path.resolve(__dirname, '../../whatsapp-bot');
const CACHE_FILE = path.resolve(__dirname, '../data/live_deals_cache.json');

const PECHINCHOU_BASE = 'https://pechinchou.com.br';
const DEAL_MAX_AGE_MS = 48 * 60 * 60 * 1000;
const MANUAL_REFRESH_COOLDOWN_MS = 60 * 1000;
const MAX_LIVE_ITEMS = 80;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
};

// Slugs públicos monitorados no agregador (JAMAIS incluir TerabyteShop — Cláusula 8.7)
const LIVE_STORE_SLUGS = [
  { slug: 'amazon.com.br', storeName: 'Amazon Brasil' },
  { slug: 'mercadolivre.com.br', storeName: 'Mercado Livre' },
  { slug: 'shopee.com.br', storeName: 'Shopee Brasil' },
  { slug: 'magazineluiza.com.br', storeName: 'Magazine Luiza' },
  { slug: 'kabum.com.br', storeName: 'KaBuM! Brasil' },
  { slug: 'nike.com.br', storeName: 'Nike Brasil' },
  { slug: 'olympikus.com.br', storeName: 'Olympikus' },
  { slug: 'stanley1913.com.br', storeName: 'Stanley Brasil' },
  { slug: 'cea.com.br', storeName: 'C&A Brasil' },
  { slug: 'boticario.com.br', storeName: 'O Boticário' },
];

const SHORTENER_HOSTS = [
  'amzn.to',
  'meli.la',
  'tidd.ly',
  'divulgador.magalu.com',
  'magalu.lu',
  's.shopee.com.br',
  'br.shp.ee',
  'shp.ee',
  'shope.ee',
  'pechinchou.com.br',
  'bit.ly',
  'tinyurl.com',
  'a.co',
];

const FILLER_RX =
  /\b(fita\s+dupla[\s-]*face|fita\s+adesiva|fita\s+crepe|papel\s+higi[eê]nico|sabonete\s+em\s+barra|detergente\s+l[ií]quido|esponja\s+de\s+a[cç]o|palito\s+de\s+dente|borracha\s+escolar|l[aá]pis\s+preto\s+hb|clipe\s+de\s+papel)\b/i;

let liveState = {
  items: [],
  coupons: [],
  syncedAt: null,
  syncedAtMs: 0,
  lastAttemptMs: 0,
  lastError: null,
  sourcesChecked: 0,
};
let inFlightRefresh = null;
let autoSyncTimer = null;

function loadDiskCache() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (Array.isArray(raw?.items)) {
      const nowMs = Date.now();
      liveState.items = raw.items.filter((it) => {
        const ts = Date.parse(it.publishedAt || it.foundAt || '');
        return !Number.isFinite(ts) || nowMs - ts < DEAL_MAX_AGE_MS;
      });
      liveState.coupons = Array.isArray(raw.coupons) ? raw.coupons : [];
      liveState.syncedAt = raw.syncedAt || null;
      liveState.syncedAtMs = raw.syncedAt ? Date.parse(raw.syncedAt) || 0 : 0;
      liveState.sourcesChecked = Number(raw.sourcesChecked) || 0;
    }
  } catch {
    // ignora cache corrompido
  }
}

function saveDiskCache() {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    const tmp = `${CACHE_FILE}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          syncedAt: liveState.syncedAt,
          sourcesChecked: liveState.sourcesChecked,
          items: liveState.items,
          coupons: liveState.coupons,
        },
        null,
        2
      ),
      'utf8'
    );
    fs.renameSync(tmp, CACHE_FILE);
  } catch {
    // falha de disco não quebra resposta em RAM
  }
}

loadDiskCache();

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

export function isSafePublicHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase().trim().replace(/^\[|\]$/g, '');
    if (!h || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0') return false;
    if (h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (net.isIPv4(h)) {
      const [a, b] = h.split('.').map(Number);
      if (a === 0 || a === 10 || a === 127) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a >= 224) return false;
    }
    if (net.isIPv6(h) && (h.startsWith('fe80') || h.startsWith('fc') || h.startsWith('fd'))) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isShortenerHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return SHORTENER_HOSTS.some((s) => h === s || h.endsWith(`.${s}`));
}

/**
 * Expande redirects de encurtadores (amzn.to, meli.la, tidd.ly, s.shopee.com.br de terceiros, etc.)
 * com limite de saltos e proteção anti-SSRF.
 */
export async function resolveExternalShortlink(rawUrl, maxHops = 5) {
  let current = String(rawUrl || '').trim();
  if (!isSafePublicHttpUrl(current)) return '';

  // Se já for um link awin1.com de terceiro, extrai o destino `ued` para re-assinar com nosso ID
  try {
    const parsed = new URL(current);
    if (parsed.hostname.toLowerCase().includes('awin1.com')) {
      const ued = parsed.searchParams.get('ued');
      if (ued && isSafePublicHttpUrl(ued)) return ued;
    }
  } catch {
    return '';
  }

  for (let hop = 0; hop < maxHops; hop += 1) {
    let parsed;
    try {
      parsed = new URL(current);
    } catch {
      return '';
    }
    const host = parsed.hostname.toLowerCase();
    const isMlSec = host.includes('mercadolivre.com') && parsed.pathname.startsWith('/sec/');
    if (!isShortenerHost(host) && !isMlSec) {
      return current;
    }

    // Nunca fazer requisição automatizada para domínios da TerabyteShop
    if (host.includes('terabyteshop.com')) return '';

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: BROWSER_HEADERS,
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      const loc = res.headers.get('location');
      if (loc) {
        const nextUrl = new URL(loc, current).toString();
        if (!isSafePublicHttpUrl(nextUrl)) return '';
        current = nextUrl;
        continue;
      }

      // Se respondeu 200 sem redirect no próprio encurtador, tenta extrair canonical/og:url ou aborta
      return current;
    } catch {
      return '';
    }
  }

  return current;
}

/**
 * Converte uma URL externa (já expandida) na URL oficial de afiliado do PreçoSmart.
 * Rejeita rigorosamente encurtadores não expandidos de terceiros e lojas não aprovadas.
 */
export function convertLiveExternalUrl(expandedUrl, approvedMerchants = [], env = process.env) {
  const clean = String(expandedUrl || '').trim();
  if (!isSafePublicHttpUrl(clean)) return null;

  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();

  // Nunca aceita TerabyteShop de agregador externo (catálogo Terabyte vem exclusivamente do painel oficial)
  if (host.includes('terabyteshop.com')) return null;

  // Encurtadores não expandidos (ex.: s.shopee.com.br de concorrente, meli.la, amzn.to) são rejeitados!
  if (isShortenerHost(host)) return null;
  if (host.includes('mercadolivre.com') && parsed.pathname.startsWith('/sec/')) return null;

  // Limpa parâmetros de rastreio concorrentes antes de decorar
  [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_content',
    'utm_term',
    'gclid',
    'fbclid',
    'srsltid',
    'awc',
    'clickref',
    'aff_id',
    'affiliate_id',
  ].forEach((k) => parsed.searchParams.delete(k));
  parsed.hash = '';
  const strippedUrl = parsed.toString();

  // 1. Tenta decorar diretamente pelas 6 redes nativas suportadas (Amazon, ML, Shopee, Magalu, Boticário, AWIN)
  const cfg = getAffiliateConfig(env);
  const directDecorated = decorateAffiliateUrl(strippedUrl, env);
  const directCheck = validateAffiliateUrl(directDecorated, env);
  if (directCheck.ok) {
    return {
      affiliateUrl: directDecorated,
      network: directCheck.network,
      storeName: inferNativeStoreName(host),
    };
  }

  // 2. Verifica se pertence a uma loja AWIN aprovada em `config/stores.json` e envolve em cread.php oficial
  for (const m of approvedMerchants) {
    const domains = Array.isArray(m.domains) ? m.domains : [];
    const excluded = Array.isArray(m.excludeDomains) ? m.excludeDomains : [];
    if (excluded.some((ex) => host.includes(String(ex).toLowerCase()))) continue;
    if (domains.some((dom) => host.includes(String(dom).toLowerCase()))) {
      const awinUrl = `https://www.awin1.com/cread.php?awinmid=${m.mid}&awinaffid=${cfg.awin}&clickref=precosmart_web&ued=${encodeURIComponent(strippedUrl)}`;
      const decorated = decorateAffiliateUrl(awinUrl, env);
      const check = validateAffiliateUrl(decorated, env);
      if (check.ok) {
        return {
          affiliateUrl: decorated,
          network: 'awin',
          storeName: m.name,
          storeKey: m.brandKey,
        };
      }
    }
  }

  return null;
}

function inferNativeStoreName(host) {
  if (host.includes('amazon.com.br')) return 'Amazon Brasil';
  if (host.includes('mercadolivre.com.br')) return 'Mercado Livre';
  if (host.includes('shopee.com.br')) return 'Shopee Brasil';
  if (host.includes('magazineluiza.com.br') || host.includes('magazinevoce.com.br') || host.includes('influenciadormagalu.com.br')) {
    return 'Magazine Luiza';
  }
  if (host.includes('eudora.com')) return 'Eudora';
  if (host.includes('quemdisseberenice.com')) return 'Quem Disse, Berenice?';
  if (host.includes('ouiparis.com')) return 'O.U.i Paris';
  if (host.includes('boticario.com')) return 'O Boticário';
  return 'Loja Parceira';
}

export function inferLiveCategory(title, storeName) {
  const t = String(title || '').toLowerCase();
  if (/\b(rtx|rx\s*\d|ryzen|core\s*i\d|ssd|nvme|mem[oó]ria\s*ram|placa[- ]m[aã]e|gabinete|fonte\s*\d+w|water\s*cooler|monitor|teclado|mouse|headset|notebook|pc\s*gamer|cadeira\s*gamer)\b/i.test(t)) {
    return 'Hardware & PC Gamer';
  }
  if (/\b(t[eê]nis|chinelo|sand[aá]lia|bota|cal[cç]ado|bermuda|camiseta|jaqueta|cal[cç]a|moletom|vestido|cueca|calcinha|suti[aã]|meia|bon[eé]|mochila)\b/i.test(t)) {
    return 'Moda & Calçados';
  }
  if (/\b(perfume|col[oô]nia|shampoo|condicionador|protetor\s*solar|creme|hidratante|maquiagem|batom|sabonete|s[eé]rum|skincare|escova\s*secadora|modelador)\b/i.test(t)) {
    return 'Beleza & Cuidados';
  }
  if (/\b(tv|smart\s*tv|ar[- ]?condicionado|air\s*fryer|cafeteira|liquidificador|aspirador|geladeira|micro[- ]?ondas|panela|toalha|len[cç]ol|copo\s*t[eé]rmico|garrafa\s*t[eé]rmica|stanley|alexa|echo|fire\s*tv)\b/i.test(t)) {
    return 'Casa & Eletrodomésticos';
  }
  if (/\b(smartphone|celular|iphone|galaxy|redmi|poco|fone|bluetooth|smartwatch|carregador|power\s*bank|caixa\s*de\s*som|jbl|console|ps5|xbox|nintendo)\b/i.test(t)) {
    return 'Eletrônicos';
  }
  if (/botic[aá]rio|eudora|berenice|ven[aâ]ncio/i.test(storeName)) return 'Beleza & Cuidados';
  if (/nike|olympikus|mizuno|puma|c&a|havaianas|lacoste/i.test(storeName)) return 'Moda & Calçados';
  if (/stanley|lg|ninja|giuliana/i.test(storeName)) return 'Casa & Eletrodomésticos';
  return 'Ofertas ao Vivo';
}

export function parsePriceNum(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const s = String(val).replace(/[^0-9.,]/g, '').trim();
  if (!s) return 0;
  if (s.includes(',')) {
    const n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

export function formatBRL(num) {
  const n = Number(num) || 0;
  if (n <= 0) return null;
  return `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function cleanLiveImageUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  if (s.startsWith('//')) s = `https:${s}`;
  if (!/^https?:\/\//i.test(s)) return null;
  return s.replace(/^http:\/\//i, 'https://').replace(/\s+/g, '%20');
}

export async function fetchPechinchouPagePromos(url) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetch(url, {
      headers: { ...BROWSER_HEADERS, 'Cache-Control': 'no-cache' },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const html = await res.text();
    const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!match) return [];
    const nextData = JSON.parse(match[1]);
    const pp = nextData?.props?.pageProps || {};
    const list = pp?.promos?.results || pp?.products?.results || [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Busca e atualiza as promoções mais recentes em tempo real de todas as lojas afiliadas elegíveis.
 */
export async function refreshLiveDeals({
  force = false,
  env = process.env,
  onUpdated = null,
} = {}) {
  if (inFlightRefresh) return inFlightRefresh;

  const nowMs = Date.now();
  if (!force && liveState.lastAttemptMs && nowMs - liveState.lastAttemptMs < MANUAL_REFRESH_COOLDOWN_MS) {
    return {
      skipped: true,
      reason: 'cooldown',
      syncedAt: liveState.syncedAt,
      totalItems: liveState.items.length,
    };
  }

  liveState.lastAttemptMs = nowMs;

  inFlightRefresh = (async () => {
    const approvedMerchants = loadApprovedAwinMerchants(env);
    const urls = [
      { url: `${PECHINCHOU_BASE}/`, storeHint: null },
      ...LIVE_STORE_SLUGS.map((s) => ({
        url: `${PECHINCHOU_BASE}/lojas/${s.slug}`,
        storeHint: s.storeName,
      })),
    ];

    const rawCandidates = [];
    const seenRawId = new Set();
    let sourcesChecked = 0;

    // Pool controlado de 4 requisições simultâneas (leve e respeitoso)
    let cursor = 0;
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (cursor < urls.length) {
          const entry = urls[cursor];
          cursor += 1;
          const promos = await fetchPechinchouPagePromos(entry.url);
          if (promos.length > 0) sourcesChecked += 1;
          for (const p of promos.slice(0, 12)) {
            if (!p || !p.id || !p.title) continue;
            if (p.status && String(p.status).toUpperCase() !== 'ACTIVE') continue;
            const rawKey = String(p.id);
            if (seenRawId.has(rawKey)) continue;
            seenRawId.add(rawKey);
            rawCandidates.push({ promo: p, storeHint: entry.storeHint });
          }
        }
      })
    );

    const processed = [];
    const seenTitle = new Set();
    const seenUrl = new Set();

    // Converte links e valida com concorrência 6
    let pCursor = 0;
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        while (pCursor < rawCandidates.length) {
          const { promo: p, storeHint } = rawCandidates[pCursor];
          pCursor += 1;

          const title = String(p.title || '').replace(/\s+/g, ' ').trim();
          if (!title || title.length < 5) continue;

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

          const converted = convertLiveExternalUrl(expanded, approvedMerchants, env);
          if (!converted) continue;

          const normTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 56);
          if (seenTitle.has(normTitle) || seenUrl.has(converted.affiliateUrl)) continue;
          seenTitle.add(normTitle);
          seenUrl.add(converted.affiliateUrl);

          const publishedAt = p.created_at || p.updated_at || new Date().toISOString();
          const storeName = converted.storeName || storeHint || p.store?.name || 'Loja Parceira';

          processed.push({
            id: `live_${p.id}`,
            productId: String(p.id),
            store: storeName,
            storeKey: converted.storeKey || converted.network,
            network: converted.network,
            category: inferLiveCategory(title, storeName),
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
      })
    );

    if (processed.length > 0) {
      // Ordena pelas promoções mais recentes primeiro
      processed.sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));

      // Mescla com itens anteriores ainda dentro de 48h para não perder variedade se uma página oscilar
      const nowIso = new Date().toISOString();
      const merged = [...processed];
      const existingIds = new Set(processed.map((x) => x.id));
      for (const old of liveState.items) {
        if (merged.length >= MAX_LIVE_ITEMS) break;
        if (existingIds.has(old.id)) continue;
        const ts = Date.parse(old.publishedAt || old.foundAt || '');
        if (Number.isFinite(ts) && Date.now() - ts >= DEAL_MAX_AGE_MS) continue;
        // Revalida o link salvo em cache
        const check = validateAffiliateUrl(old.affiliateUrl, env);
        if (!check.ok) continue;
        merged.push(old);
      }

      liveState.items = merged.slice(0, MAX_LIVE_ITEMS);
      liveState.syncedAt = nowIso;
      liveState.syncedAtMs = Date.now();
      liveState.sourcesChecked = sourcesChecked;
      liveState.lastError = null;
      saveDiskCache();
      if (typeof onUpdated === 'function') {
        try {
          onUpdated(liveState);
        } catch {
          // ignora erro no callback
        }
      }
    } else if (sourcesChecked === 0) {
      liveState.lastError = 'Nenhuma fonte ao vivo respondeu nesta tentativa.';
    }

    return {
      skipped: false,
      syncedAt: liveState.syncedAt,
      fetchedNow: processed.length,
      totalItems: liveState.items.length,
      sourcesChecked,
    };
  })()
    .catch((err) => {
      liveState.lastError = err.message;
      return {
        skipped: false,
        error: err.message,
        syncedAt: liveState.syncedAt,
        totalItems: liveState.items.length,
      };
    })
    .finally(() => {
      inFlightRefresh = null;
    });

  return inFlightRefresh;
}

export function getLiveDealsSnapshot() {
  const nowMs = Date.now();
  const active = liveState.items.filter((it) => {
    const ts = Date.parse(it.publishedAt || it.foundAt || '');
    return !Number.isFinite(ts) || nowMs - ts < DEAL_MAX_AGE_MS;
  });
  return {
    items: active,
    syncedAt: liveState.syncedAt,
    syncedAtMs: liveState.syncedAtMs,
    sourcesChecked: liveState.sourcesChecked,
    lastError: liveState.lastError,
  };
}

export function startLiveDealsAutoSync({
  intervalMs = 10 * 60 * 1000,
  env = process.env,
  onUpdated = null,
} = {}) {
  if (autoSyncTimer) return autoSyncTimer;

  // Primeira busca imediata em background no boot
  refreshLiveDeals({ force: true, env, onUpdated }).catch(() => null);

  autoSyncTimer = setInterval(() => {
    refreshLiveDeals({ force: true, env, onUpdated }).catch(() => null);
  }, intervalMs);
  if (typeof autoSyncTimer.unref === 'function') {
    autoSyncTimer.unref();
  }
  return autoSyncTimer;
}

export function stopLiveDealsAutoSync() {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
}
