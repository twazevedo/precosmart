/**
 * @file mlApi.js — Cliente Oficial Mercado Livre (OAuth 2.0 + PKCE S256 + Client Credentials + Radar API)
 * @description Funciona em dois modos integrados com transição automática:
 *   1. Modo Imediato / Fallback (funciona 24/7 mesmo enquanto app aguarda aprovação):
 *      - Expande encurtadores meli.la e links /social/ de terceiros (zero vazamento de comissão)
 *      - Injeta sempre a tag oficial PreçoSmart (matt_word=azs5603820 & matt_tool=12773754)
 *      - Extrai título, preço, desconto e foto HD via HTML/JSON-LD/OG do Mercado Livre
 *      - Gera copy direta de alta conversão pronta para o Grupo VIP
 *   2. Modo OpenPlatform OAuth 2.0 Oficial (ML_APP_ID + ML_SECRET_KEY no .env):
 *      - Suporte completo a PKCE S256 (code_verifier + code_challenge + state CSRF)
 *      - Fluxo Authorization Code via /api/ml/callback com persistência segura em .ml_tokens.json (gitignorado)
 *      - Renovação automática de access_token via refresh_token (offline_access)
 *      - Fluxo automático Client Credentials (ativa sozinho assim que o app entra em Produção!)
 *      - Consulta oficial GET /items/{MLB_ID}, /products/{MLB_ID} e busca de ofertas GET /sites/MLB/search
 *
 * Segurança: ML_APP_ID, ML_SECRET_KEY, code_verifier e tokens NUNCA são logados ou expostos em respostas HTTP.
 */
'use strict';

require('./envLoader');

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { AFFILIATE } = require('./catalog');
const { expandUrl, resolveMLSocialToDirect, isSafePublicUrlAsync } = require('./mirror');
const { cleanText, cleanProductTitle } = require('./textSanitizer');
const LRUCache = require('./lruCache');

const ML_API_BASE = 'https://api.mercadolibre.com';
const ML_AUTH_URL = 'https://auth.mercadolivre.com.br/authorization';
const ML_TOKEN_URL = 'https://api.mercadolibre.com/oauth/token';
const TOKEN_STORE_PATH = path.join(__dirname, '.ml_tokens.json');

const lookupCache = new LRUCache({ maxSize: 300, ttlMs: 15 * 60 * 1000 });
const pkceStore = new LRUCache({ maxSize: 50, ttlMs: 15 * 60 * 1000 });
const dealsApiCache = new LRUCache({ maxSize: 10, ttlMs: 8 * 60 * 1000 });

let lastPkceState = null;
let clientCredState = {
  accessToken: null,
  expiresAt: 0,
  failedUntil: 0,
  lastStatus: null
};

const ML_API_SEARCH_SEEDS = [
  'monitor gamer ips',
  'fone bluetooth tws',
  'air fryer',
  'ssd nvme',
  'smartwatch',
  'teclado mecanico',
  'suporte monitor pistao',
  'carregador turbo usb c',
  'mouse gamer sem fio',
  'creatina monohidratada',
  'caixa de som bluetooth',
  'aspirador robo',
  'cadeira ergonomica',
  'webcam full hd',
  'power bank',
  'cafeteira eletrica'
];

let mlSeedCursor = 0;
let mlApprovedAnnounced = false;

const brl = (v) =>
  (!v || Number.isNaN(Number(v)))
    ? 'R$ 0,00'
    : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Gera par PKCE S256 criptograficamente seguro (RFC 7636).
 */
function createPkcePair() {
  const codeVerifier = toBase64Url(crypto.randomBytes(48));
  const codeChallenge = toBase64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = toBase64Url(crypto.randomBytes(18));
  return { codeVerifier, codeChallenge, codeChallengeMethod: 'S256', state };
}

/**
 * Verifica se as credenciais da OpenPlatform do Mercado Livre estão configuradas no ambiente.
 */
function isMlApiConfigured(env = process.env) {
  const appId = String(env.ML_APP_ID || '').trim();
  const secret = String(env.ML_SECRET_KEY || env.ML_CLIENT_SECRET || '').trim();
  return appId.length > 0 && secret.length > 0;
}

/**
 * Indica se o fluxo OAuth deve exigir PKCE S256 (recomendado pelo DevCenter para segurança 100%).
 */
function isMlPkceEnabled(env = process.env) {
  const raw = String(env.ML_USE_PKCE || '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

/**
 * Retorna a Redirect URI oficial cadastrada no Mercado Livre DevCenter.
 */
function getMlRedirectUri(env = process.env) {
  return String(env.ML_REDIRECT_URI || 'https://precosmart-b8pg.onrender.com/api/ml/callback').trim();
}

/**
 * Retorna a URL oficial de notificações (Webhook) cadastrada no Mercado Livre DevCenter.
 */
function getMlNotificationsUrl(env = process.env) {
  return String(env.ML_NOTIFICATIONS_URL || 'https://precosmart-b8pg.onrender.com/api/ml/notifications').trim();
}

/**
 * Gera a URL oficial de autorização OAuth 2.0 (com PKCE S256 + state CSRF quando ML_USE_PKCE=true).
 */
function getMlAuthorizeUrl(env = process.env, opts = {}) {
  const appId = String(env.ML_APP_ID || '').trim();
  if (!appId) return null;
  const redirect = encodeURIComponent(getMlRedirectUri(env));
  let url = `${ML_AUTH_URL}?response_type=code&client_id=${encodeURIComponent(appId)}&redirect_uri=${redirect}`;

  const usePkce = opts.usePkce !== undefined ? Boolean(opts.usePkce) : isMlPkceEnabled(env);
  if (usePkce) {
    const pair = opts.pkcePair || createPkcePair();
    pkceStore.set(pair.state, { codeVerifier: pair.codeVerifier, createdAt: Date.now() });
    lastPkceState = pair.state;
    url += `&code_challenge=${encodeURIComponent(pair.codeChallenge)}&code_challenge_method=S256&state=${encodeURIComponent(pair.state)}`;
  }
  return url;
}

function loadStoredTokens(tokenPath = TOKEN_STORE_PATH) {
  try {
    if (!fs.existsSync(tokenPath)) return null;
    const raw = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
    if (raw && raw.access_token) return raw;
  } catch (_) {}
  return null;
}

function saveStoredTokens(tokenData, tokenPath = TOKEN_STORE_PATH) {
  const payload = {
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token || '',
    user_id: tokenData.user_id || null,
    expires_at: Date.now() + Math.max(60, Number(tokenData.expires_in) || 21600) * 1000 - 60000,
    updated_at: new Date().toISOString()
  };
  fs.writeFileSync(tokenPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  return payload;
}

/**
 * Troca o authorization code retornado em /api/ml/callback por access_token + refresh_token.
 * Anexa automaticamente `code_verifier` quando PKCE S256 está ativo.
 */
async function exchangeMlOAuthCode(code, opts = {}) {
  const env = opts.env || process.env;
  if (!isMlApiConfigured(env)) throw new Error('ML_API_NOT_CONFIGURED');
  const httpClient = opts.httpClient || axios;

  const params = {
    grant_type: 'authorization_code',
    client_id: String(env.ML_APP_ID).trim(),
    client_secret: String(env.ML_SECRET_KEY || env.ML_CLIENT_SECRET).trim(),
    code: String(code || '').trim(),
    redirect_uri: getMlRedirectUri(env)
  };

  // Resolve PKCE code_verifier por opts.codeVerifier, por state, ou pelo último fluxo pendente
  let verifier = opts.codeVerifier ? String(opts.codeVerifier).trim() : '';
  const stateKey = opts.state ? String(opts.state).trim() : '';
  if (!verifier && stateKey) {
    const rec = pkceStore.get(stateKey);
    if (rec?.codeVerifier) {
      verifier = rec.codeVerifier;
      pkceStore.delete(stateKey);
    }
  }
  if (!verifier && isMlPkceEnabled(env) && lastPkceState) {
    const rec = pkceStore.get(lastPkceState);
    if (rec?.codeVerifier) {
      verifier = rec.codeVerifier;
      pkceStore.delete(lastPkceState);
      lastPkceState = null;
    }
  }
  if (verifier) {
    params.code_verifier = verifier;
  }

  const body = new URLSearchParams(params);
  const res = await httpClient.post(ML_TOKEN_URL, body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
    timeout: opts.timeoutMs || 12000,
    validateStatus: () => true
  });

  if (res.status < 200 || res.status >= 300 || !res.data?.access_token) {
    throw new Error(`Mercado Livre OAuth HTTP ${res.status}`);
  }
  const saved = saveStoredTokens(res.data, opts.tokenPath || TOKEN_STORE_PATH);
  return { ok: true, userId: saved.user_id, expiresAt: saved.expires_at, pkceUsed: Boolean(verifier) };
}

/**
 * Obtém token automático via fluxo OAuth `client_credentials` (com cache e proteção de cooldown
 * enquanto o app ainda estiver em revisão no DevCenter).
 */
async function getMlClientCredentialsToken(opts = {}) {
  const env = opts.env || process.env;
  if (!isMlApiConfigured(env)) return null;

  const now = Date.now();
  const bypassCache = Boolean(opts.forceRefresh || opts.httpClient);
  if (!bypassCache) {
    if (clientCredState.accessToken && now < clientCredState.expiresAt) {
      return clientCredState.accessToken;
    }
    if (now < clientCredState.failedUntil) {
      return null;
    }
  }

  try {
    const httpClient = opts.httpClient || axios;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: String(env.ML_APP_ID).trim(),
      client_secret: String(env.ML_SECRET_KEY || env.ML_CLIENT_SECRET).trim()
    });
    const res = await httpClient.post(ML_TOKEN_URL, body.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
      timeout: opts.timeoutMs || 10000,
      validateStatus: () => true
    });

    if (res.status >= 200 && res.status < 300 && res.data?.access_token) {
      const expiresIn = Math.max(60, Number(res.data.expires_in) || 21600);
      if (!opts.httpClient) {
        clientCredState = {
          accessToken: res.data.access_token,
          expiresAt: now + expiresIn * 1000 - 60000,
          failedUntil: 0,
          lastStatus: res.status
        };
      }
      return res.data.access_token;
    }
    if (!opts.httpClient) {
      clientCredState.failedUntil = now + (opts.failureCooldownMs || 5 * 60 * 1000);
      clientCredState.lastStatus = res.status;
    }
  } catch (_) {
    if (!opts.httpClient) {
      clientCredState.failedUntil = now + (opts.failureCooldownMs || 5 * 60 * 1000);
      clientCredState.lastStatus = 'network_error';
    }
  }
  return null;
}

/**
 * Obtém um access_token válido:
 *   1. Token de usuário armazenado em .ml_tokens.json (renovando automaticamente via refresh_token)
 *   2. Fallback automático via Client Credentials (ativa sozinho assim que o DevCenter aprovar!)
 */
async function getValidMlAccessToken(opts = {}) {
  const env = opts.env || process.env;
  if (!isMlApiConfigured(env)) return null;
  const tokenPath = opts.tokenPath || TOKEN_STORE_PATH;
  const stored = loadStoredTokens(tokenPath);

  if (stored) {
    if (stored.access_token && stored.expires_at && Date.now() < stored.expires_at) {
      return stored.access_token;
    }
    if (stored.refresh_token) {
      try {
        const httpClient = opts.httpClient || axios;
        const body = new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: String(env.ML_APP_ID).trim(),
          client_secret: String(env.ML_SECRET_KEY || env.ML_CLIENT_SECRET).trim(),
          refresh_token: stored.refresh_token
        });
        const res = await httpClient.post(ML_TOKEN_URL, body.toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
          timeout: opts.timeoutMs || 12000,
          validateStatus: () => true
        });
        if (res.status >= 200 && res.status < 300 && res.data?.access_token) {
          const updated = saveStoredTokens(res.data, tokenPath);
          return updated.access_token;
        }
      } catch (err) {
        console.warn(`[ML-API] Falha ao renovar OAuth token: ${err.message}`);
      }
    }
  }

  if (opts.allowClientCredentials !== false) {
    return getMlClientCredentialsToken(opts);
  }
  return null;
}

/**
 * Retorna diagnóstico seguro (ZERO segredos / tokens expostos) do estado da API do Mercado Livre.
 */
function getMlApiStatus(opts = {}) {
  const env = opts.env || process.env;
  const configured = isMlApiConfigured(env);
  const stored = loadStoredTokens(opts.tokenPath || TOKEN_STORE_PATH);
  const now = Date.now();
  const hasUserToken = Boolean(stored?.access_token);
  const userTokenValid = Boolean(stored?.access_token && stored?.expires_at && now < stored.expires_at);
  const hasClientToken = Boolean(clientCredState.accessToken && now < clientCredState.expiresAt);

  let mode = 'affiliate_tag_only';
  if (userTokenValid) mode = 'user_oauth_active';
  else if (hasClientToken) mode = 'client_credentials_active';
  else if (configured) mode = 'configured_awaiting_review_or_oauth';

  return {
    configured,
    pkceEnabled: isMlPkceEnabled(env),
    redirectUri: getMlRedirectUri(env),
    notificationsUrl: getMlNotificationsUrl(env),
    hasUserToken,
    userTokenValid,
    hasClientToken,
    lastClientCredStatus: clientCredState.lastStatus,
    mode
  };
}

/**
 * Extrai o ID MLB (ex.: MLB5486774159 ou MLBU5750261428) de qualquer URL do Mercado Livre.
 */
function extractMlbId(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return null;

  // Prioriza item_id ou wid em query/hash (frequentemente é o anúncio real do produto)
  const itemParam = clean.match(/(?:item_id(?:%3A|:)|[?&#]wid=)(MLBU?\d{6,14})/i);
  if (itemParam) return itemParam[1].toUpperCase();

  // Padrões diretos de URL: /p/MLB..., /MLB-123456..., /up/MLBU...
  const direct = clean.match(/\/(?:p|up)\/(MLBU?\d{6,14})/i) || clean.match(/(MLB-?\d{6,14})/i);
  if (direct) return direct[1].replace('-', '').toUpperCase();

  return null;
}

/**
 * Converte miniatura padrão `-I.jpg` do ML para imagem HD `-O.jpg`.
 */
function upgradeMlThumbToHd(url) {
  const u = String(url || '').trim().replace(/^http:/i, 'https:');
  if (!u) return '';
  return u.replace(/-I\.(jpg|jpeg|webp)$/i, '-O.$1');
}

/**
 * Limpa parâmetros de terceiros e injeta sempre a etiqueta oficial PreçoSmart no Mercado Livre
 * (`matt_word=azs5603820&matt_tool=12773754`).
 */
async function buildMlAffiliateUrl(rawUrl, opts = {}) {
  const env = opts.env || process.env;
  const mlWord = String(env.AFFILIATE_ML || AFFILIATE.ml || 'azs5603820').trim();
  const mlTool = String(env.AFFILIATE_ML_TOOL || AFFILIATE.mlTool || '12773754').trim();

  let working = String(rawUrl || '').trim().replace(/[.,;:!?*_~)\]}>]+$/, '');
  if (!working) return '';

  // Expande encurtadores (meli.la, mercadolivre.com/sec/...)
  if (opts.skipExpand !== true && /(?:meli\.la|mercadolivre\.com\/sec\/|bit\.ly)/i.test(working)) {
    try {
      const expander = opts.expandFn || expandUrl;
      working = await expander(working);
    } catch (_) {}
  }

  let parsed;
  try {
    parsed = new URL(working);
  } catch (_) {
    return '';
  }

  const host = parsed.hostname.toLowerCase();
  if (!host.includes('mercadolivre.') && !host.includes('mercadolibre.')) {
    return '';
  }

  // Nunca preserva links /social/ de terceiros — converte para URL direta do produto
  if (parsed.pathname.includes('/social/')) {
    const isOwn =
      parsed.pathname.toLowerCase().includes(`/social/${mlWord.toLowerCase()}`) ||
      (parsed.searchParams.get('matt_word') || '').toLowerCase() === mlWord.toLowerCase();
    if (!isOwn) {
      const resolver = opts.resolveSocialFn || resolveMLSocialToDirect;
      const direct = await resolver(working, opts.keyword || '');
      if (!direct) return '';
      working = direct;
      try { parsed = new URL(working); } catch (_) { return ''; }
    }
  }

  // Remove tracking concorrente e ruídos de carrinho/navegação mantendo item_id se útil
  ['ref', 'tracking_id', 'ua', 'matt_word', 'matt_tool', 'forceInApp', 'deal_print_id', 'position', 'type'].forEach((k) => {
    parsed.searchParams.delete(k);
  });
  parsed.hash = '';
  parsed.searchParams.set('matt_word', mlWord);
  parsed.searchParams.set('matt_tool', mlTool);
  return parsed.toString();
}

/**
 * Monta copy direta focada em venda para ofertas do Mercado Livre (mobile-first).
 */
function buildMlOfferCopy(item) {
  const title = cleanProductTitle(item.title || 'Oferta Especial Mercado Livre');
  const salePrice = Number(item.salePrice) || 0;
  const origPrice = Number(item.origPrice) || 0;
  const hasDisc = origPrice > salePrice && salePrice > 0;
  const savings = hasDisc ? Number((origPrice - salePrice).toFixed(2)) : 0;
  const discPct = item.discPct || (hasDisc ? Math.round((savings / origPrice) * 100) : 0);

  let header = '🟡 *ACHADO NO MERCADO LIVRE • ENTREGA RÁPIDA!* ⚡';
  if (discPct >= 40) {
    header = `🚨 *PREÇO DESPENCOU NO MERCADO LIVRE (-${discPct}% OFF)!* 💥`;
  } else if (salePrice > 0 && salePrice <= 39.90) {
    header = `🪙 *ACHADINHO DE ${brl(salePrice)} NO MERCADO LIVRE!* 🔥`;
  } else if (discPct >= 20) {
    header = `💥 *OFERTA RELÂMPAGO NO MERCADO LIVRE (-${discPct}% OFF)!* ⚡`;
  }

  let installmentInline = '';
  if (salePrice >= 80) {
    const maxParcels = Math.min(12, Math.max(2, Math.floor(salePrice / 25)));
    installmentInline = ` • 💳 até ${maxParcels}x de ${brl(salePrice / maxParcels)}`;
  }

  let priceBlock = '';
  if (hasDisc) {
    priceBlock =
      `📉 De ~${brl(origPrice)}~ → 🔥 *POR ${brl(salePrice)}*${discPct >= 5 ? ` *(-${discPct}% OFF)*` : ''}\n` +
      (savings >= 1 ? `💰 *Economia imediata: ${brl(savings)}*${installmentInline}\n` : '');
  } else if (salePrice > 0) {
    priceBlock = `🔥 *POR APENAS: ${brl(salePrice)}*${installmentInline}\n`;
  } else {
    priceBlock = `🔥 *Preço promocional ativo agora no Mercado Livre!*\n`;
  }

  const logisticsLine = item.isFull
    ? '🏪 Mercado Livre Oficial • ⚡ *Entrega FULL* + 🚚 _Frete Grátis_'
    : (item.freeShipping
      ? '🏪 Mercado Livre Oficial • 🚚 _Frete Grátis + Compra Garantida_'
      : '🏪 Mercado Livre Oficial • ⚡ _Entrega Rápida + Compra Garantida_');

  return `${header}

🛒 *${title}*

${priceBlock}${logisticsLine}

👇 *PEGUE NO MERCADO LIVRE ANTES QUE ACABE:*
🔗 ${item.affiliateUrl}

⏳ _Poucas unidades nesse valor — pode subir a qualquer minuto!_`;
}

/**
 * Pontua o potencial real de conversão de uma oferta do Mercado Livre em grupos de WhatsApp.
 */
function scoreMlDeal(item) {
  const disc = Number(item.discPct || item.discountPercent) || 0;
  const price = Number(item.salePrice) || 0;
  let score = disc * 1.4;
  if (disc >= 30) score += 15;
  if (item.isFull) score += 18;
  if (item.freeShipping) score += 8;
  if (price >= 30 && price <= 350) score += 14;
  else if (price > 350 && price <= 700) score += 6;
  if (item.interestFree) score += 6;
  return Math.round(score);
}

/**
 * Invalida entradas de cache quando o Webhook /api/ml/notifications reporta atualização de preço/item.
 */
function invalidateMlCacheByResource(resource) {
  const id = extractMlbId(resource || '');
  if (!id) return false;
  dealsApiCache.clear();
  return true;
}

/**
 * Sondagem segura de aprovação no DevCenter: detecta automaticamente quando o app muda de
 * "Em revisão" para "Produção" (client_credentials passa a responder 200 OK).
 */
async function checkMlApprovalAndActivate(opts = {}) {
  const env = opts.env || process.env;
  if (!isMlApiConfigured(env)) return { active: false, newlyApproved: false, reason: 'not_configured' };

  const wasActive = Boolean(mlApprovedAnnounced || (clientCredState.accessToken && Date.now() < clientCredState.expiresAt));
  const token = await getMlClientCredentialsToken({ ...opts, forceRefresh: true });
  if (!token) {
    return { active: false, newlyApproved: false, status: clientCredState.lastStatus || 'pending_review' };
  }

  const newlyApproved = !wasActive;
  if (!opts.httpClient) mlApprovedAnnounced = true;
  return {
    active: true,
    newlyApproved,
    authorizeUrl: getMlAuthorizeUrl(env)
  };
}

/**
 * Extrai metadados de produto de uma página HTML do Mercado Livre (JSON-LD + OpenGraph).
 */
function parseMlProductHtml(html) {
  const s = String(html || '');
  if (!s) return {};

  let title = '';
  let salePrice = 0;
  let origPrice = 0;
  let imageUrl = '';

  // 1. JSON-LD Product schema
  const ldMatches = s.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const tag of ldMatches) {
    try {
      const inner = tag.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '').trim();
      const obj = JSON.parse(inner);
      const nodes = Array.isArray(obj) ? obj : [obj];
      for (const n of nodes) {
        if (n && (n['@type'] === 'Product' || n.offers)) {
          if (!title && n.name) title = cleanProductTitle(String(n.name));
          if (!imageUrl && n.image) {
            imageUrl = Array.isArray(n.image) ? String(n.image[0] || '') : String(n.image);
          }
          const offers = Array.isArray(n.offers) ? n.offers[0] : n.offers;
          if (offers && !salePrice) {
            const p = parseFloat(offers.price || offers.lowPrice || 0);
            if (p > 0) salePrice = p;
          }
        }
      }
    } catch (_) {}
  }

  // 2. Fallback OpenGraph
  if (!title) {
    const ogT = s.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)
      || s.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (ogT) {
      title = cleanProductTitle(ogT[1].replace(/\s*[-|]\s*Mercado\s*Livre.*$/i, '').trim());
    }
  }
  if (!imageUrl) {
    const ogImg = s.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i);
    if (ogImg) imageUrl = ogImg[1];
  }
  if (!origPrice) {
    const origM = s.match(/"original_price"\s*:\s*([\d.]+)/);
    if (origM) origPrice = parseFloat(origM[1]) || 0;
  }
  if (!salePrice) {
    const priceM = s.match(/"price"\s*:\s*([\d.]+)/);
    if (priceM) salePrice = parseFloat(priceM[1]) || 0;
  }

  const discPct = origPrice > salePrice && salePrice > 0
    ? Math.round(((origPrice - salePrice) / origPrice) * 100)
    : 0;

  return { title, salePrice, origPrice, discPct, imageUrl };
}

/**
 * Converte qualquer link do Mercado Livre (produto, /p/MLB, /up/MLBU, meli.la, /social/)
 * em link afiliado oficial + consulta metadados ao vivo (API OAuth/Client Credentials se ativa,
 * com suporte a /items/{id} e catálogo /products/{id}; senão fallback HTML/JSON-LD).
 */
async function lookupMlItemByUrl(rawUrl, opts = {}) {
  const affiliateUrl = await buildMlAffiliateUrl(rawUrl, opts);
  if (!affiliateUrl) return null;

  const cacheKey = affiliateUrl.split('?')[0];
  if (!opts.noCache) {
    const cached = lookupCache.get(cacheKey);
    if (cached) return { ...cached, affiliateUrl };
  }

  const mlbId = extractMlbId(affiliateUrl) || extractMlbId(rawUrl);
  const httpClient = opts.httpClient || axios;
  let meta = { title: '', salePrice: 0, origPrice: 0, discPct: 0, imageUrl: '' };
  let source = 'affiliate_only';

  // 1. Tenta API oficial do Mercado Livre se OAuth/Client Credentials estiver ativo e houver ID MLB
  if (mlbId && /^MLB\d+$/.test(mlbId) && isMlApiConfigured(opts.env)) {
    try {
      const token = opts.accessToken || (await getValidMlAccessToken(opts));
      if (token) {
        const headers = { Authorization: `Bearer ${token}` };
        const res = await httpClient.get(`${ML_API_BASE}/items/${mlbId}`, {
          headers,
          timeout: opts.timeoutMs || 10000,
          validateStatus: () => true
        });
        if (res.status === 200 && res.data?.title) {
          const d = res.data;
          const salePrice = Number(d.price) || 0;
          const origPrice = Number(d.original_price) || 0;
          meta = {
            title: cleanProductTitle(d.title),
            salePrice,
            origPrice: origPrice > salePrice ? origPrice : 0,
            discPct: origPrice > salePrice && salePrice > 0 ? Math.round(((origPrice - salePrice) / origPrice) * 100) : 0,
            imageUrl: upgradeMlThumbToHd(d.pictures?.[0]?.secure_url || d.pictures?.[0]?.url || d.thumbnail || '')
          };
          source = 'ml_official_api';
        } else if (res.status === 404) {
          // Links /p/MLB... frequentemente são Product IDs de catálogo (/products/{id})
          const prodRes = await httpClient.get(`${ML_API_BASE}/products/${mlbId}`, {
            headers,
            timeout: opts.timeoutMs || 10000,
            validateStatus: () => true
          });
          if (prodRes.status === 200 && prodRes.data?.name) {
            const p = prodRes.data;
            const buyBox = p.buy_box_winner || {};
            const salePrice = Number(buyBox.price) || 0;
            const origPrice = Number(buyBox.original_price) || 0;
            meta = {
              title: cleanProductTitle(p.name),
              salePrice,
              origPrice: origPrice > salePrice ? origPrice : 0,
              discPct: origPrice > salePrice && salePrice > 0 ? Math.round(((origPrice - salePrice) / origPrice) * 100) : 0,
              imageUrl: upgradeMlThumbToHd(p.pictures?.[0]?.url || '')
            };
            source = 'ml_catalog_api';
          }
        }
      }
    } catch (_) {}
  }

  // 2. Fallback inteligente via página pública (JSON-LD / OpenGraph)
  if (!meta.title && opts.skipScrape !== true) {
    try {
      const cleanPageUrl = affiliateUrl.split('?')[0];
      if (opts.httpClient || (await isSafePublicUrlAsync(cleanPageUrl))) {
        const res = await httpClient.get(cleanPageUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept-Language': 'pt-BR,pt;q=0.9'
          },
          timeout: opts.timeoutMs || 8000,
          validateStatus: () => true
        });
        if (res.status >= 200 && res.status < 300 && typeof res.data === 'string') {
          meta = parseMlProductHtml(res.data);
          if (meta.title) source = 'ml_public_meta';
        }
      }
    } catch (_) {}
  }

  const enriched = Boolean(meta.title && meta.title.length >= 4);
  const result = {
    ok: true,
    mlbId: mlbId || null,
    title: meta.title || cleanText(opts.fallbackTitle || ''),
    salePrice: meta.salePrice || 0,
    origPrice: meta.origPrice || 0,
    discPct: meta.discPct || 0,
    imageUrl: meta.imageUrl || null,
    affiliateUrl,
    enriched,
    source,
    formattedCopy: buildMlOfferCopy({ ...meta, affiliateUrl })
  };

  if (enriched) lookupCache.set(cacheKey, result);
  return result;
}

/**
 * Busca ofertas reais com desconto direto na API oficial do Mercado Livre (`/sites/MLB/search`).
 * Retorna `[]` silenciosamente se o app ainda estiver aguardando aprovação no DevCenter.
 */
async function searchMlDealsByApi(opts = {}) {
  const limit = Math.min(20, Math.max(1, Number(opts.limit) || 10));
  const minDiscount = Math.max(5, Number(opts.minDiscount) || 15);
  const minPrice = Math.max(10, Number(opts.minPrice) || 25);
  const keywords = Array.isArray(opts.keywords) && opts.keywords.length > 0
    ? opts.keywords
    : ML_API_SEARCH_SEEDS.slice(0, 3);

  const cacheKey = `${keywords.join('|')}:${limit}:${minDiscount}`;
  if (!opts.forceRefresh && !opts.httpClient) {
    const cached = dealsApiCache.get(cacheKey);
    if (cached) return cached;
  }

  const token = opts.accessToken || (await getValidMlAccessToken(opts));
  if (!token) return [];

  const httpClient = opts.httpClient || axios;
  const seen = new Set();
  const deals = [];

  for (const kw of keywords) {
    if (deals.length >= limit) break;
    try {
      const url = `${ML_API_BASE}/sites/MLB/search?q=${encodeURIComponent(kw)}&condition=new&limit=18`;
      const res = await httpClient.get(url, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: opts.timeoutMs || 10000,
        validateStatus: () => true
      });
      if (res.status !== 200 || !Array.isArray(res.data?.results)) continue;

      for (const r of res.data.results) {
        if (deals.length >= limit) break;
        const id = String(r.id || '').toUpperCase();
        if (!id || seen.has(id)) continue;

        const salePrice = Number(r.price) || 0;
        const origPrice = Number(r.original_price) || 0;
        if (salePrice < minPrice || origPrice <= salePrice) continue;

        const discPct = Math.round(((origPrice - salePrice) / origPrice) * 100);
        if (discPct < minDiscount || discPct > 85) continue;

        const rawUrl = String(r.permalink || '').trim();
        const affiliateUrl = await buildMlAffiliateUrl(rawUrl, { env: opts.env, skipExpand: true });
        if (!affiliateUrl) continue;

        const title = cleanProductTitle(r.title || '');
        if (!title || title.length < 6) continue;

        const imageUrl = upgradeMlThumbToHd(r.thumbnail || '');
        const isFull = String(r.shipping?.logistic_type || '').toLowerCase() === 'fulfillment';
        const freeShipping = Boolean(r.shipping?.free_shipping);
        const interestFree = Boolean(r.installments && Number(r.installments.rate) === 0 && Number(r.installments.quantity) >= 2);
        const item = {
          id,
          canonicalId: `ml_${id}`,
          store: isFull ? 'Mercado Livre FULL' : 'Mercado Livre',
          title,
          salePrice,
          origPrice,
          discPct,
          priceCurrent: salePrice.toFixed(2).replace('.', ','),
          priceOld: origPrice.toFixed(2).replace('.', ','),
          discountPercent: discPct,
          rawUrl,
          affiliateUrl,
          imageUrl,
          isFull,
          freeShipping,
          interestFree,
          source: 'ml_official_api',
          formattedText: buildMlOfferCopy({ title, salePrice, origPrice, discPct, affiliateUrl, isFull, freeShipping })
        };
        item.conversionScore = scoreMlDeal(item);
        seen.add(id);
        deals.push(item);
      }
    } catch (_) {}
  }

  deals.sort((a, b) => (b.conversionScore - a.conversionScore) || (b.discPct - a.discPct));
  const finalDeals = deals.slice(0, limit);
  if (finalDeals.length > 0 && !opts.httpClient) {
    dealsApiCache.set(cacheKey, finalDeals);
  }
  return finalDeals;
}

/**
 * Caçador rotativo de descontos agressivos (>= 25% OFF + prioridade FULL e ticket rápido).
 * Rotaciona automaticamente 4 categorias campeãs de conversão por ciclo sem repetir sementes.
 */
async function huntAggressiveMlDeals(opts = {}) {
  const limit = Math.min(15, Math.max(1, Number(opts.limit) || 6));
  const minDiscount = Math.max(10, Number(opts.minDiscount) || 25);
  const batchSize = Math.min(6, Math.max(2, Number(opts.seedBatchSize) || 4));
  let keywords = Array.isArray(opts.keywords) && opts.keywords.length > 0 ? opts.keywords : [];

  if (!keywords.length) {
    for (let i = 0; i < batchSize; i++) {
      keywords.push(ML_API_SEARCH_SEEDS[(mlSeedCursor + i) % ML_API_SEARCH_SEEDS.length]);
    }
    mlSeedCursor = (mlSeedCursor + batchSize) % ML_API_SEARCH_SEEDS.length;
  }

  return searchMlDealsByApi({
    ...opts,
    keywords,
    limit,
    minDiscount
  });
}

/**
 * Busca sob demanda por termo (usada por `/buscarml <produto>` e `GET /api/ml/search?q=...`).
 * Quando a API oficial está ativa, retorna ofertas reais ordenadas por potencial de conversão.
 * Enquanto aguarda aprovação no DevCenter, devolve link oficial de busca afiliado para não perder venda.
 */
async function searchMlProductDeals(query, opts = {}) {
  const cleanQuery = cleanText(query || '').slice(0, 80);
  if (!cleanQuery) return { ok: false, error: 'Informe um produto para buscar.', deals: [] };

  const slug = cleanQuery
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const rawSearchUrl = `https://lista.mercadolivre.com.br/${encodeURIComponent(slug || 'ofertas')}`;
  const searchAffiliateUrl = await buildMlAffiliateUrl(rawSearchUrl, { env: opts.env, skipExpand: true });

  const limit = Math.min(12, Math.max(1, Number(opts.limit) || 5));
  const minDiscount = Math.max(0, Number(opts.minDiscount ?? 5));
  const token = opts.accessToken || (await getValidMlAccessToken(opts));

  if (!token) {
    return {
      ok: true,
      query: cleanQuery,
      mode: isMlApiConfigured(opts.env) ? 'awaiting_approval' : 'affiliate_tag_only',
      searchAffiliateUrl,
      deals: []
    };
  }

  // Primeiro tenta ofertas com desconto real; se não houver, aceita resultados relevantes bem avaliados
  let deals = await searchMlDealsByApi({
    ...opts,
    accessToken: token,
    keywords: [cleanQuery],
    limit,
    minDiscount: Math.max(5, minDiscount),
    minPrice: 15,
    forceRefresh: true
  });

  if (deals.length === 0 && minDiscount <= 5) {
    const httpClient = opts.httpClient || axios;
    try {
      const url = `${ML_API_BASE}/sites/MLB/search?q=${encodeURIComponent(cleanQuery)}&condition=new&limit=12`;
      const res = await httpClient.get(url, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: opts.timeoutMs || 10000,
        validateStatus: () => true
      });
      if (res.status === 200 && Array.isArray(res.data?.results)) {
        for (const r of res.data.results) {
          if (deals.length >= limit) break;
          const salePrice = Number(r.price) || 0;
          if (salePrice < 15) continue;
          const origPrice = Number(r.original_price) > salePrice ? Number(r.original_price) : 0;
          const discPct = origPrice > salePrice ? Math.round(((origPrice - salePrice) / origPrice) * 100) : 0;
          const affiliateUrl = await buildMlAffiliateUrl(r.permalink || '', { env: opts.env, skipExpand: true });
          if (!affiliateUrl) continue;
          const title = cleanProductTitle(r.title || '');
          const isFull = String(r.shipping?.logistic_type || '').toLowerCase() === 'fulfillment';
          const freeShipping = Boolean(r.shipping?.free_shipping);
          const item = {
            id: String(r.id || '').toUpperCase(),
            canonicalId: `ml_${String(r.id || '').toUpperCase()}`,
            store: isFull ? 'Mercado Livre FULL' : 'Mercado Livre',
            title,
            salePrice,
            origPrice,
            discPct,
            priceCurrent: salePrice.toFixed(2).replace('.', ','),
            priceOld: origPrice ? origPrice.toFixed(2).replace('.', ',') : '',
            discountPercent: discPct,
            rawUrl: r.permalink || '',
            affiliateUrl,
            imageUrl: upgradeMlThumbToHd(r.thumbnail || ''),
            isFull,
            freeShipping,
            source: 'ml_official_api',
            formattedText: buildMlOfferCopy({ title, salePrice, origPrice, discPct, affiliateUrl, isFull, freeShipping })
          };
          item.conversionScore = scoreMlDeal(item);
          deals.push(item);
        }
      }
    } catch (_) {}
  }

  return {
    ok: true,
    query: cleanQuery,
    mode: 'ml_official_api',
    searchAffiliateUrl,
    deals
  };
}

module.exports = {
  ML_API_BASE,
  ML_AUTH_URL,
  ML_TOKEN_URL,
  ML_API_SEARCH_SEEDS,
  createPkcePair,
  isMlApiConfigured,
  isMlPkceEnabled,
  getMlRedirectUri,
  getMlNotificationsUrl,
  getMlAuthorizeUrl,
  exchangeMlOAuthCode,
  getMlClientCredentialsToken,
  getValidMlAccessToken,
  getMlApiStatus,
  invalidateMlCacheByResource,
  checkMlApprovalAndActivate,
  scoreMlDeal,
  extractMlbId,
  upgradeMlThumbToHd,
  buildMlAffiliateUrl,
  parseMlProductHtml,
  buildMlOfferCopy,
  lookupMlItemByUrl,
  searchMlDealsByApi,
  huntAggressiveMlDeals,
  searchMlProductDeals
};
