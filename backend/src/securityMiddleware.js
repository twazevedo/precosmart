/**
 * @file securityMiddleware.js — Blindagem OWASP, Anti-Scanner, Geo-Guard e Anti-Força-Bruta (Backend PreçoSmart)
 * @description Camada centralizada de segurança para o site (Vitrine Web) e API do PreçoSmart:
 *  - Headers HTTP modernos (CSP restritivo, Permissions-Policy, X-Frame-Options, HSTS, nosniff)
 *  - Bloqueio imediato de sondas/scanners (.env, .git, wp-admin, *.php, *.sql, path traversal)
 *  - Bloqueio geográfico opcional por país (CF-IPCountry / X-Vercel-IP-Country / CloudFront-Viewer-Country)
 *    tanto para rotas administrativas (ADMIN_ALLOWED_COUNTRIES=BR) quanto para o site (SITE_ALLOWED_COUNTRIES)
 *  - Autenticação timing-safe com bloqueio anti-força-bruta (10 falhas / 15 min)
 *  - Sanitização estrita de URLs (bloqueia javascript:, data:, file:, IPs privados)
 */

import crypto from 'node:crypto';

const SCANNER_PATH_RX =
  /(?:^\/\.|\/\.\.|%2e%2e|wp-admin|wp-login|wp-content|wp-includes|phpmyadmin|xmlrpc|cgi-bin|\.php$|\.asp$|\.aspx$|\.jsp$|\.sql$|\.bak$|\.env|\.git\/|config\.json$|composer\.json$)/i;

const AUTH_MAX_FAILURES = 10;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_IPS = 5000;

const authFailures = new Map();

export function isLoopbackIp(ip) {
  const s = String(ip || '').trim();
  return s === '127.0.0.1' || s === '::1' || s === '::ffff:127.0.0.1' || s === 'localhost';
}

export function getClientIp(req) {
  return String(req?.ip || req?.socket?.remoteAddress || 'unknown');
}

export function getRequestCountry(req) {
  const h = req?.headers || {};
  const raw =
    h['cf-ipcountry'] ||
    h['x-vercel-ip-country'] ||
    h['cloudfront-viewer-country'] ||
    h['x-country-code'] ||
    '';
  const code = String(raw).trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

export function evaluateGeoAllowlist(req, rawAllowedList) {
  if (isLoopbackIp(getClientIp(req))) {
    return { allowed: true, country: null };
  }
  const cleanList = String(rawAllowedList || '').trim();
  if (!cleanList || cleanList === '*') {
    return { allowed: true, country: null };
  }
  const country = getRequestCountry(req);
  // Se não há proxy/CDN enviando header de país, não gera falso bloqueio no acesso local/direto
  if (!country) {
    return { allowed: true, country: null };
  }
  const allowed = cleanList
    .split(/[,;\s]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (allowed.length === 0 || allowed.includes(country)) {
    return { allowed: true, country };
  }
  return { allowed: false, country, allowedList: allowed };
}

export function isSafeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === '::1'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function resetAuthFailures() {
  authFailures.clear();
}

function isIpLocked(ip, now = Date.now()) {
  const rec = authFailures.get(ip);
  if (!rec) return false;
  if (now > rec.resetAt) {
    authFailures.delete(ip);
    return false;
  }
  return rec.count >= AUTH_MAX_FAILURES;
}

function recordAuthFailure(ip, now = Date.now()) {
  if (!ip || ip === 'unknown') return 0;
  if (authFailures.size >= MAX_TRACKED_IPS) {
    for (const [k, v] of authFailures.entries()) {
      if (now > v.resetAt) authFailures.delete(k);
    }
  }
  const rec = authFailures.get(ip);
  if (!rec || now > rec.resetAt) {
    authFailures.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    return 1;
  }
  rec.count += 1;
  authFailures.set(ip, rec);
  return rec.count;
}

export function scannerBlockerMiddleware(req, res, next) {
  const target = String(req?.originalUrl || req?.path || '');
  if (SCANNER_PATH_RX.test(target)) {
    return res.status(404).json({ error: 'Recurso não encontrado.' });
  }
  return next();
}

export function extraSecurityHeadersMiddleware(req, res, next) {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return next();
}

export function createSiteGeoMiddleware(env = process.env) {
  return function siteGeoGuard(req, res, next) {
    // Health checks nunca são bloqueados por país (Render/UptimeRobot podem pingar dos EUA/EU)
    if (req.path === '/api/stats' || req.path === '/api/health') {
      return next();
    }
    const check = evaluateGeoAllowlist(req, env.SITE_ALLOWED_COUNTRIES);
    if (!check.allowed) {
      console.warn(
        `[SECURITY] Acesso ao site bloqueado por país (${check.country}) | IP: ${getClientIp(req)} | Rota: ${req.originalUrl || req.path}`
      );
      return res.status(403).json({
        error: 'Acesso restrito geograficamente. Vitrine oficial exclusiva para o Brasil.',
      });
    }
    return next();
  };
}

export function createAdminAuthMiddleware(env = process.env) {
  return function requireAdminAuth(req, res, next) {
    const path = String(req.path || '');
    const isProtectedGet =
      path.startsWith('/vitrine/agents') || path === '/vitrine/audit';

    // Consultas públicas (GET) e otimizador público de cesta continuam abertos aos visitantes
    if (req.method === 'GET' && !isProtectedGet) return next();
    if (req.method === 'POST' && path === '/basket/optimize') return next();

    const ip = getClientIp(req);

    // 1. Geo-guard administrativo (padrão BR em produção quando atrás de CDN/Cloudflare)
    const adminCountries =
      env.ADMIN_ALLOWED_COUNTRIES !== undefined
        ? env.ADMIN_ALLOWED_COUNTRIES
        : env.NODE_ENV === 'production'
          ? 'BR'
          : '';
    const geo = evaluateGeoAllowlist(req, adminCountries);
    if (!geo.allowed) {
      console.warn(
        `[SECURITY] Acesso administrativo bloqueado por região (${geo.country}) | IP: ${ip} | Rota: ${req.originalUrl || path}`
      );
      return res.status(403).json({ error: 'Acesso administrativo restrito por região.' });
    }

    // 2. Anti-força-bruta
    const isLocalDev = env.NODE_ENV !== 'production' && isLoopbackIp(ip);
    if (!isLocalDev && isIpLocked(ip)) {
      return res.status(429).json({
        error: 'Muitas tentativas não autorizadas. Aguarde 15 minutos.',
      });
    }

    // 3. Validação timing-safe de API_SECRET_KEY via cabeçalho HTTP (nunca query string!)
    const apiKey =
      req.headers?.['x-api-key'] ||
      req.headers?.authorization?.replace(/^Bearer\s+/i, '').trim();
    const configuredKey = env.API_SECRET_KEY;

    if (apiKey && configuredKey) {
      const bufKey = Buffer.from(String(apiKey));
      const bufConfig = Buffer.from(String(configuredKey));
      if (bufKey.length === bufConfig.length && crypto.timingSafeEqual(bufKey, bufConfig)) {
        authFailures.delete(ip);
        return next();
      }
    }

    if (isLocalDev) {
      return next();
    }

    recordAuthFailure(ip);
    console.warn(
      `[SECURITY] Tentativa administrativa não autorizada bloqueada | IP: ${ip} | Rota: ${req.originalUrl || path}`
    );
    return res.status(401).json({ error: 'Acesso não autorizado.' });
  };
}

export function buildHelmetConfig(env = process.env) {
  const enableHttps = env.NODE_ENV === 'production' && env.ENABLE_HTTPS !== 'false';
  return {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://cdn.tailwindcss.com',
          'https://www.dwin2.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'", 'https://www.dwin2.com', 'https://*.awin1.com'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: enableHttps ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    hsts: enableHttps
      ? { maxAge: 31536000, includeSubDomains: true, preload: false }
      : false,
  };
}
