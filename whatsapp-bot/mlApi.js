/**
 * @file mlApi.js — Cliente Oficial Mercado Livre (OAuth 2.0 + Conversor Anti-Vazamento + Raio-X de Produto)
 * @description Funciona em dois modos integrados:
 *   1. Modo Imediato (sem aguardar DevCenter):
 *      - Expande encurtadores meli.la e links /social/ de terceiros (zero vazamento de comissão)
 *      - Injeta sempre a tag oficial PreçoSmart (matt_word=azs5603820 & matt_tool=12773754)
 *      - Extrai título, preço, desconto e foto HD via HTML/JSON-LD/OG do Mercado Livre
 *      - Gera copy direta de alta conversão pronta para o Grupo VIP
 *   2. Modo OpenPlatform OAuth 2.0 (ativa automaticamente ao preencher ML_APP_ID e ML_SECRET_KEY no .env):
 *      - Fluxo OAuth oficial via /api/ml/callback com persistência segura em .ml_tokens.json (gitignorado)
 *      - Renovação automática de access_token via refresh_token
 *      - Consulta oficial GET https://api.mercadolibre.com/items/{MLB_ID}
 *
 * Segurança: ML_APP_ID, ML_SECRET_KEY e tokens NUNCA são logados ou expostos em respostas HTTP.
 */
'use strict';

require('./envLoader');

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

const brl = (v) =>
  (!v || Number.isNaN(Number(v)))
    ? 'R$ 0,00'
    : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

/**
 * Verifica se as credenciais OAuth do Mercado Livre DevCenter estão configuradas no .env.
 */
function isMlApiConfigured(env = process.env) {
  const appId = String(env.ML_APP_ID || '').trim();
  const secret = String(env.ML_SECRET_KEY || env.ML_CLIENT_SECRET || '').trim();
  return appId.length > 0 && secret.length > 0;
}

/**
 * Retorna a Redirect URI oficial cadastrada no Mercado Livre DevCenter.
 */
function getMlRedirectUri(env = process.env) {
  return String(env.ML_REDIRECT_URI || 'https://precosmart-b8pg.onrender.com/api/ml/callback').trim();
}

/**
 * Gera a URL oficial de autorização OAuth 2.0 para consentimento único do dono da conta.
 */
function getMlAuthorizeUrl(env = process.env) {
  const appId = String(env.ML_APP_ID || '').trim();
  if (!appId) return null;
  const redirect = encodeURIComponent(getMlRedirectUri(env));
  return `${ML_AUTH_URL}?response_type=code&client_id=${encodeURIComponent(appId)}&redirect_uri=${redirect}`;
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
 */
async function exchangeMlOAuthCode(code, opts = {}) {
  const env = opts.env || process.env;
  if (!isMlApiConfigured(env)) throw new Error('ML_API_NOT_CONFIGURED');
  const httpClient = opts.httpClient || axios;

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: String(env.ML_APP_ID).trim(),
    client_secret: String(env.ML_SECRET_KEY || env.ML_CLIENT_SECRET).trim(),
    code: String(code || '').trim(),
    redirect_uri: getMlRedirectUri(env)
  });

  const res = await httpClient.post(ML_TOKEN_URL, body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
    timeout: opts.timeoutMs || 12000,
    validateStatus: () => true
  });

  if (res.status < 200 || res.status >= 300 || !res.data?.access_token) {
    throw new Error(`Mercado Livre OAuth HTTP ${res.status}`);
  }
  const saved = saveStoredTokens(res.data, opts.tokenPath || TOKEN_STORE_PATH);
  return { ok: true, userId: saved.user_id, expiresAt: saved.expires_at };
}

/**
 * Obtém um access_token válido (renovando automaticamente com refresh_token quando expirado).
 */
async function getValidMlAccessToken(opts = {}) {
  const env = opts.env || process.env;
  if (!isMlApiConfigured(env)) return null;
  const tokenPath = opts.tokenPath || TOKEN_STORE_PATH;
  const stored = loadStoredTokens(tokenPath);
  if (!stored) return null;

  if (stored.access_token && stored.expires_at && Date.now() < stored.expires_at) {
    return stored.access_token;
  }
  if (!stored.refresh_token) return null;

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
  return null;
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

  return `${header}

🛒 *${title}*

${priceBlock}🏪 Mercado Livre Oficial • ⚡ _Entrega Full + Compra Garantida_

👇 *PEGUE NO MERCADO LIVRE ANTES QUE ACABE:*
🔗 ${item.affiliateUrl}

⏳ _Poucas unidades nesse valor — pode subir a qualquer minuto!_`;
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
 * em link afiliado oficial + consulta metadados ao vivo (API OAuth se ativa, senão HTML/JSON-LD).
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

  // 1. Tenta API oficial do Mercado Livre se OAuth estiver ativo e houver ID MLB (não MLBU)
  if (mlbId && /^MLB\d+$/.test(mlbId) && isMlApiConfigured(opts.env)) {
    try {
      const token = await getValidMlAccessToken(opts);
      if (token) {
        const res = await httpClient.get(`${ML_API_BASE}/items/${mlbId}`, {
          headers: { Authorization: `Bearer ${token}` },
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
            imageUrl: (d.pictures?.[0]?.secure_url || d.pictures?.[0]?.url || d.thumbnail || '').replace(/^http:/, 'https:')
          };
          source = 'ml_official_api';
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

module.exports = {
  ML_API_BASE,
  ML_AUTH_URL,
  ML_TOKEN_URL,
  isMlApiConfigured,
  getMlRedirectUri,
  getMlAuthorizeUrl,
  exchangeMlOAuthCode,
  getValidMlAccessToken,
  extractMlbId,
  buildMlAffiliateUrl,
  parseMlProductHtml,
  buildMlOfferCopy,
  lookupMlItemByUrl
};
