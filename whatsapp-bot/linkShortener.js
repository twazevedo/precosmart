/**
 * @file linkShortener.js — Encurtador Limpo, Resiliente e Anti-Memory-Leak PreçoSmart
 * @description Conecta à Link Builder API oficial da AWIN (tidd.ly) com proteção contra
 * HTTP 429 (Retry-After) e circuit-breaker em token inválido (401/403), usando is.gd (301)
 * como fallback e LRUCache com limite de memória e TTL.
 */
'use strict';

const https = require('https');
const LRUCache = require('./lruCache');
const { isShopeeApiConfigured, generateShortLink: generateShopeeShortLink } = require('./shopeeApi');

const shortLinkCache = new LRUCache({ maxSize: 2500, ttlMs: 24 * 60 * 60 * 1000 });

// Circuit-breakers para evitar rajadas em rate-limit (429) ou token inválido (401/403)
let awinCooldownUntil = 0;
let awinAuthBlockedUntil = 0;
let isgdCooldownUntil = 0;

function sanitizeClickRef(ref) {
  const clean = String(ref || 'PILOTO_AUTO').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  return clean || 'PILOTO_AUTO';
}

function stripTrailingPunctuation(url) {
  return String(url || '').replace(/[.,;:!?*_~)\]}>]+$/, '');
}

/**
 * Encurta via is.gd (301 Moved Permanently direto, sem anúncios).
 */
function shortenWithIsGd(targetUrl) {
  if (Date.now() < isgdCooldownUntil) return Promise.resolve(null);
  return new Promise((resolve) => {
    const encoded = encodeURIComponent(targetUrl);
    const options = {
      hostname: 'is.gd',
      path: `/create.php?format=simple&url=${encoded}`,
      method: 'GET',
      headers: { 'User-Agent': 'PrecoSmart-Bot/3.0' },
      timeout: 4500
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        const trimmed = (data || '').trim();
        if (res.statusCode === 429 || /rate limit/i.test(trimmed)) {
          const retrySec = parseInt(res.headers['retry-after'] || '120', 10) || 120;
          isgdCooldownUntil = Date.now() + Math.min(retrySec, 600) * 1000;
          console.warn(`[SHORTENER] is.gd em rate-limit; pausando is.gd por ${retrySec}s.`);
          return resolve(null);
        }
        if (res.statusCode >= 200 && res.statusCode < 300 && /^https:\/\/is\.gd\/[A-Za-z0-9_]+$/.test(trimmed)) {
          return resolve(trimmed);
        }
        resolve(null);
      });
    });

    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.end();
  });
}

function callAwinLinkBuilderOnce(publisherId, token, payload) {
  return new Promise((resolve) => {
    const postData = JSON.stringify(payload);
    const options = {
      hostname: 'api.awin.com',
      path: `/publishers/${publisherId}/linkbuilder/generate`,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token.trim()}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'User-Agent': 'PrecoSmart-Bot/3.0'
      },
      timeout: 5500
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        if (res.statusCode === 429) {
          const retrySec = parseInt(res.headers['retry-after'] || '60', 10) || 60;
          return resolve({ ok: false, status: 429, retryAfterMs: Math.min(retrySec, 300) * 1000 });
        }
        if (res.statusCode === 401 || res.statusCode === 403) {
          return resolve({ ok: false, status: res.statusCode, authError: true });
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            const json = JSON.parse(data);
            if (json.shortUrl && typeof json.shortUrl === 'string') {
              return resolve({ ok: true, shortUrl: json.shortUrl });
            }
          } catch (_) {}
        }
        resolve({ ok: false, status: res.statusCode });
      });
    });

    req.on('error', () => resolve({ ok: false, networkError: true }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, timeout: true });
    });

    req.write(postData);
    req.end();
  });
}

/**
 * Encurta uma URL de afiliado usando AWIN Link Builder (tidd.ly) ou is.gd (301 limpo).
 */
async function shortenUrl(longUrl) {
  if (!longUrl || typeof longUrl !== 'string') return longUrl;
  const cleanUrl = stripTrailingPunctuation(longUrl.trim());
  if (!cleanUrl) return longUrl;

  if (
    cleanUrl.includes('tidd.ly') ||
    cleanUrl.includes('is.gd/') ||
    cleanUrl.includes('amzn.to') ||
    cleanUrl.includes('mercadolivre.com/sec/') ||
    /^https?:\/\/s\.shopee\.com\.br\/[A-Za-z0-9_-]{4,16}$/.test(cleanUrl)
  ) {
    return cleanUrl;
  }

  const cached = shortLinkCache.get(cleanUrl);
  if (cached) return cached;

  // 1. Tentativa Oficial AWIN (tidd.ly) com circuit-breaker
  const token = process.env.AWIN_API_TOKEN || '';
  const publisherId = process.env.AFFILIATE_AWIN || process.env.AWIN_PUBLISHER_ID || '3077915';
  const now = Date.now();

  if (token && token.trim() && cleanUrl.includes('awin1.com') && now >= awinCooldownUntil && now >= awinAuthBlockedUntil) {
    const midMatch = cleanUrl.match(/[?&]awinmid=(\d+)/);
    const uedMatch = cleanUrl.match(/[?&]ued=([^&]+)/);

    if (midMatch && uedMatch) {
      const advertiserId = parseInt(midMatch[1], 10);
      let destinationUrl = '';
      try {
        destinationUrl = decodeURIComponent(uedMatch[1]);
      } catch (e) {
        destinationUrl = uedMatch[1];
      }

      const clickMatch = cleanUrl.match(/[?&]clickref=([^&]+)/);
      let rawClickRef = 'PILOTO_AUTO';
      if (clickMatch) {
        try { rawClickRef = decodeURIComponent(clickMatch[1]); } catch (_) { rawClickRef = clickMatch[1]; }
      }
      const clickRef = sanitizeClickRef(rawClickRef);

      const res = await callAwinLinkBuilderOnce(publisherId, token, {
        advertiserId,
        destinationUrl,
        shorten: true,
        clickRef
      });

      if (res.ok && res.shortUrl && res.shortUrl !== cleanUrl) {
        shortLinkCache.set(cleanUrl, res.shortUrl);
        return res.shortUrl;
      }
      if (res.status === 429) {
        awinCooldownUntil = Date.now() + (res.retryAfterMs || 60000);
        console.warn(`[SHORTENER] AWIN LinkBuilder HTTP 429; pausando por ${Math.round((res.retryAfterMs || 60000) / 1000)}s.`);
      } else if (res.authError) {
        awinAuthBlockedUntil = Date.now() + 30 * 60 * 1000;
        console.error(`[SHORTENER] AWIN LinkBuilder retornou HTTP ${res.status} (token inválido/expirado). Circuit-breaker ativo por 30 min.`);
      }
    }
  }

  // 1.5 Tentativa Oficial Shopee Affiliate Open API (s.shopee.com.br/XXXXXX)
  if (isShopeeApiConfigured() && /(?:shopee\.com\.br|shp\.ee|shope\.ee)/i.test(cleanUrl)) {
    try {
      let originUrl = cleanUrl;
      if (cleanUrl.includes('s.shopee.com.br/an_redir')) {
        const parsed = new URL(cleanUrl);
        const orig = parsed.searchParams.get('origin_link');
        if (orig) originUrl = orig;
      }
      const nativeShort = await generateShopeeShortLink(originUrl, ['precosmart']);
      if (nativeShort) {
        shortLinkCache.set(cleanUrl, nativeShort);
        return nativeShort;
      }
    } catch (_) {}
  }

  // 2. Fallback: is.gd 301 limpo para links longos (> 48 chars)
  if (cleanUrl.length > 48) {
    try {
      const isgdShort = await shortenWithIsGd(cleanUrl);
      if (isgdShort) {
        shortLinkCache.set(cleanUrl, isgdShort);
        return isgdShort;
      }
    } catch (_) {}
  }

  return cleanUrl;
}

/**
 * Localiza todas as URLs longas em um texto de oferta e substitui pelas versões encurtadas.
 */
async function shortenLinksInText(text) {
  if (!text || typeof text !== 'string') return text;
  const rawUrls = text.match(/https?:\/\/[^\s)]+/g);
  if (!rawUrls || rawUrls.length === 0) return text;

  let updated = text;
  const uniqueUrls = [...new Set(rawUrls.map(stripTrailingPunctuation).filter(Boolean))];
  for (const u of uniqueUrls) {
    if (u.length <= 48) continue;
    const shortU = await shortenUrl(u);
    if (shortU && shortU !== u) {
      updated = updated.split(u).join(shortU);
    }
  }
  return updated;
}

module.exports = {
  shortenUrl,
  shortenLinksInText,
  shortLinkCache,
  sanitizeClickRef
};
