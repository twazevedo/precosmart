/**
 * @file security.js — Camada de Criptografia e Segurança PreçoSmart
 * Implementa padrão AES-256-GCM para criptografar segredos em repouso,
 * proteção anti-CSRF em loopback e middleware de autenticação de API.
 */
'use strict';

const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // Padrão NIST SP 800-38D (96 bits) para máxima performance e segurança AES-GCM

let cachedMasterKey = null;

function hasConfiguredMasterKey(env = process.env) {
  return Boolean(env.ENCRYPTION_KEY || env.APP_MASTER_KEY || env.SESSION_SECRET);
}

function resetMasterKeyCache() {
  cachedMasterKey = null;
}

/**
 * Obtém ou deriva a chave mestra do ambiente.
 * Usa process.env.ENCRYPTION_KEY (ou APP_MASTER_KEY / SESSION_SECRET).
 */
function getMasterKey() {
  if (cachedMasterKey) return cachedMasterKey;
  const secret = process.env.ENCRYPTION_KEY || process.env.APP_MASTER_KEY || process.env.SESSION_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production' || process.env.MONGO_URI) {
      console.error('[SEGURANÇA CRÍTICA] ENCRYPTION_KEY não definida com produção/MongoDB ativo! Configure imediatamente no ambiente.');
    } else {
      console.warn('[SEGURANÇA] ENCRYPTION_KEY não definida. Usando chave efêmera de sessão local.');
    }
    cachedMasterKey = crypto.randomBytes(32);
    return cachedMasterKey;
  }
  const salt = process.env.ENCRYPTION_SALT || 'precosmart_salt_sec_2026';
  cachedMasterKey = crypto.scryptSync(secret, salt, 32);
  return cachedMasterKey;
}

/**
 * Criptografa qualquer texto ou payload sensível usando AES-256-GCM.
 * Retorna string segura em formato: iv:tag:encryptedData (hex)
 */
function encryptSecret(plainText) {
  if (!plainText) return '';
  const iv = crypto.randomBytes(IV_LENGTH);
  const key = getMasterKey();
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(String(plainText), 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const tag = cipher.getAuthTag();

  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted}`;
}

/**
 * Descriptografa string gerada por encryptSecret.
 */
function decryptSecret(encryptedPayload) {
  if (!encryptedPayload || !encryptedPayload.includes(':')) return encryptedPayload;
  try {
    const [ivHex, tagHex, encryptedHex] = encryptedPayload.split(':');
    if (!ivHex || !tagHex || !encryptedHex) return encryptedPayload;

    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const key = getMasterKey();

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);

    let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (err) {
    console.error('[ALERTA] Erro ao descriptografar:', err.message);
    return null;
  }
}

/**
 * Gera um token criptograficamente seguro para autenticação de APIs e Webhooks.
 */
function generateSecureToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Extrai a chave de API SOMENTE de cabeçalhos HTTP (X-API-Key ou Authorization: Bearer).
 * Query string é propositalmente ignorada: tokens em URL vazam em logs, histórico e Referer.
 */
function extractApiKey(req) {
  const headers = (req && req.headers) || {};
  if (headers['x-api-key']) return headers['x-api-key'];
  if (headers['authorization']) return String(headers['authorization']).replace(/^Bearer\s+/i, '').trim();
  return null;
}

/**
 * Chaves de API aceitas — SOMENTE variáveis de ambiente (nunca valores fixos no código).
 */
function getAllowedApiKeys() {
  return [
    process.env.API_SECRET_KEY,
    process.env.APP_MASTER_KEY,
    process.env.ENCRYPTION_KEY
  ].filter(Boolean);
}

/**
 * Valida uma chave candidata em tempo constante contra as chaves do ambiente.
 */
function isValidApiKey(candidate) {
  if (!candidate) return false;
  const bufClient = Buffer.from(String(candidate));
  return getAllowedApiKeys().some((validKey) => {
    const bufValid = Buffer.from(String(validKey));
    return bufClient.length === bufValid.length && crypto.timingSafeEqual(bufClient, bufValid);
  });
}

function isLocalRequest(req) {
  const ip = (req && (req.ip || req.connection?.remoteAddress || req.socket?.remoteAddress)) || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip === 'localhost';
}

function isTrustedLocalOrigin(origin) {
  if (!origin) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    || origin === 'capacitor://localhost'
    || origin === 'https://localhost';
}

const SENSITIVE_PATHS = [
  '/api/reset-session',
  '/api/qr',
  '/api/logs',
  '/api/auth-debug',
  '/api/groups',
  '/api/group-details',
  '/api/server-health',
  '/api/debug-kabum',
  '/api/category-agents',
  '/api/admin-status',
  '/api/analytics',
  '/dashboard'
];

// Proteção contra força bruta em rotas administrativas (bloqueia IP após 10 falhas em 15 min)
const authFailureTracker = new Map();
const AUTH_MAX_FAILURES = 10;
const AUTH_WINDOW_MS = 15 * 60 * 1000;

function getClientIp(req) {
  return String((req && (req.ip || req.connection?.remoteAddress || req.socket?.remoteAddress)) || 'unknown');
}

function getRequestCountry(req) {
  const headers = (req && req.headers) || {};
  const raw = headers['cf-ipcountry'] || headers['x-vercel-ip-country'] || headers['cloudfront-viewer-country'] || headers['x-country-code'] || '';
  const code = String(raw).trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

function checkAllowedCountry(req, envKey = 'ADMIN_ALLOWED_COUNTRIES', env = process.env) {
  if (isLocalRequest(req)) return { allowed: true, country: null };
  const rawList = String(env[envKey] || '').trim();
  if (!rawList || rawList === '*') return { allowed: true, country: null };
  const country = getRequestCountry(req);
  if (!country) return { allowed: true, country: null };
  const allowed = rawList.split(/[,;\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (allowed.length === 0 || allowed.includes(country)) {
    return { allowed: true, country };
  }
  return { allowed: false, country, allowedList: allowed };
}

function isIpAuthLocked(ip, now = Date.now()) {
  const rec = authFailureTracker.get(ip);
  if (!rec) return false;
  if (now > rec.resetAt) {
    authFailureTracker.delete(ip);
    return false;
  }
  return rec.count >= AUTH_MAX_FAILURES;
}

function recordAuthFailure(ip, now = Date.now()) {
  if (!ip || ip === 'unknown') return 0;
  if (authFailureTracker.size > 2000) {
    for (const [k, v] of authFailureTracker.entries()) {
      if (now > v.resetAt) authFailureTracker.delete(k);
    }
  }
  const rec = authFailureTracker.get(ip);
  if (!rec || now > rec.resetAt) {
    authFailureTracker.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    return 1;
  }
  rec.count += 1;
  authFailureTracker.set(ip, rec);
  return rec.count;
}

function clearAuthFailures(ip) {
  if (ip) authFailureTracker.delete(ip);
}

function resetAuthFailureTracker() {
  authFailureTracker.clear();
}

function isSensitiveOrMutating(req) {
  const method = String((req && req.method) || 'GET').toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return true;
  const url = String((req && (req.originalUrl || req.url)) || '').split('?')[0].toLowerCase();
  return SENSITIVE_PATHS.some(p => url === p || url.startsWith(p + '/'));
}

/**
 * Middleware de Autenticação para Endpoints Administrativos do Express.
 * - Bloqueia país fora de ADMIN_ALLOWED_COUNTRIES quando atrás de Cloudflare/CDN.
 * - Bloqueia força bruta após 10 falhas por IP em 15 minutos.
 * - Exige cabeçalho X-API-Key ou Authorization: Bearer <token>.
 * - Não aceita credenciais via query string (OWASP ASVS compliant).
 * - Bloqueia CSRF cross-origin mesmo vindo de loopback (127.0.0.1 / ::1).
 * - Exige X-API-Key em rotas mutáveis ou sensíveis mesmo em loopback quando há chave configurada.
 */
function requireApiAuth(req, res, next) {
  const ip = getClientIp(req);
  const headers = (req && req.headers) || {};
  const origin = headers.origin || '';
  const fetchSite = String(headers['sec-fetch-site'] || '').toLowerCase();

  // 0. Bloqueio geográfico (quando atrás de Cloudflare/CDN e ADMIN_ALLOWED_COUNTRIES configurado, ex: BR)
  const geo = checkAllowedCountry(req, 'ADMIN_ALLOWED_COUNTRIES');
  if (!geo.allowed) {
    console.warn(`[ALERTA DE SEGURANÇA] Acesso administrativo bloqueado por país (${geo.country})! IP: ${ip} | Rota: ${req.originalUrl || req.url}`);
    return res.status(403).json({ error: 'Acesso administrativo restrito por região.' });
  }

  // 0.5 Bloqueio anti-força-bruta por IP (nunca bloqueia loopback local)
  if (!isLocalRequest(req) && isIpAuthLocked(ip)) {
    console.warn(`[ALERTA DE SEGURANÇA] IP temporariamente bloqueado por tentativas inválidas repetidas: ${ip}`);
    return res.status(429).json({ error: 'Muitas tentativas inválidas. Aguarde 15 minutos.' });
  }

  // 1. Se chave válida foi fornecida via header HTTP, autoriza
  const clientKey = extractApiKey(req);
  if (isValidApiKey(clientKey)) {
    clearAuthFailures(ip);
    return next();
  }

  // 2. Em loopback, bloqueia qualquer tentativa cross-origin (CSRF de abas maliciosas)
  if (isLocalRequest(req)) {
    if ((origin && !isTrustedLocalOrigin(origin)) || fetchSite === 'cross-site') {
      console.warn(`[ALERTA DE SEGURANÇA] Bloqueada requisição cross-origin (CSRF) em loopback! Origin: ${origin || fetchSite} | Rota: ${req.originalUrl || req.url}`);
      return res.status(403).json({ error: 'Origem cross-site bloqueada.' });
    }

    // Se há chaves configuradas no ambiente e a rota é mutável ou sensível, exige X-API-Key
    const keysConfigured = getAllowedApiKeys().length > 0;
    if (keysConfigured && isSensitiveOrMutating(req) && process.env.ALLOW_UNAUTHENTICATED_LOCALHOST !== 'true') {
      console.warn(`[ALERTA DE SEGURANÇA] Rota protegida em loopback sem X-API-Key bloqueada! Rota: ${req.originalUrl || req.url}`);
      return res.status(401).json({ error: 'Não autorizado. Forneça um cabeçalho X-API-Key válido.' });
    }

    return next();
  }

  recordAuthFailure(ip);
  console.warn(`[ALERTA DE SEGURANÇA] Tentativa de acesso não autorizado bloqueada! IP: ${ip} | Rota: ${req.originalUrl || req.url}`);
  return res.status(401).json({ error: 'Não autorizado. Forneça um cabeçalho X-API-Key válido.' });
}

/**
 * Middleware com Headers de Segurança OWASP Modernos
 */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"
  );
  res.removeHeader('X-Powered-By');
  next();
}

/**
 * Oculta dados pessoais sensíveis (como números de telefone em logs) para conformidade com a LGPD
 */
function maskSensitiveData(str) {
  if (!str || typeof str !== 'string') return str;
  return str.replace(/(\b55\d{2}\d{1,2})(\d{4})(\d{4}\b)/g, '$1****$3')
            .replace(/(\b55\d{2})(\d{4,5})(\d{4}\b)/g, '$1****$3')
            .replace(/(\d{8,15})@s\.whatsapp\.net/g, (match, p1) => {
              const start = p1.substring(0, 4);
              const end = p1.slice(-4);
              return `${start}****${end}@s.whatsapp.net`;
            });
}

module.exports = {
  encryptSecret,
  decryptSecret,
  generateSecureToken,
  requireApiAuth,
  isValidApiKey,
  extractApiKey,
  isLocalRequest,
  isTrustedLocalOrigin,
  hasConfiguredMasterKey,
  resetMasterKeyCache,
  checkAllowedCountry,
  getRequestCountry,
  isIpAuthLocked,
  recordAuthFailure,
  clearAuthFailures,
  resetAuthFailureTracker,
  securityHeaders,
  maskSensitiveData
};
