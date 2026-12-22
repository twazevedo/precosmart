import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHelmetConfig,
  createAdminAuthMiddleware,
  createSiteGeoMiddleware,
  extraSecurityHeadersMiddleware,
  isSafeHttpUrl,
  resetAuthFailures,
  scannerBlockerMiddleware,
} from '../src/securityMiddleware.js';

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    body: null,
    headers,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
}

test('scannerBlockerMiddleware bloqueia varreduras de .env, .git, wp-admin, PHP e path traversal', () => {
  const malicious = [
    '/.env',
    '/.git/config',
    '/wp-admin/install.php',
    '/wp-login.php',
    '/phpmyadmin/',
    '/shell.php',
    '/dump.sql',
    '/api/%2e%2e/secrets',
  ];
  for (const url of malicious) {
    const res = createMockRes();
    let passed = false;
    scannerBlockerMiddleware({ originalUrl: url, path: url }, res, () => {
      passed = true;
    });
    assert.equal(passed, false, `Sonda maliciosa deveria ser bloqueada: ${url}`);
    assert.equal(res.statusCode, 404);
  }

  // Rotas públicas legítimas continuam passando
  for (const okUrl of ['/', '/api/vitrine', '/api/vitrine/products?store=Nike']) {
    const res = createMockRes();
    let passed = false;
    scannerBlockerMiddleware({ originalUrl: okUrl, path: okUrl }, res, () => {
      passed = true;
    });
    assert.equal(passed, true, `Rota legítima deveria passar: ${okUrl}`);
  }
});

test('createSiteGeoMiddleware restringe acessos estrangeiros quando SITE_ALLOWED_COUNTRIES=BR mantendo health checks', () => {
  const guard = createSiteGeoMiddleware({ SITE_ALLOWED_COUNTRIES: 'BR' });

  // País estrangeiro bloqueado com 403
  const resRu = createMockRes();
  let ruNext = false;
  guard({ ip: '198.51.100.5', path: '/api/vitrine', headers: { 'cf-ipcountry': 'RU' } }, resRu, () => {
    ruNext = true;
  });
  assert.equal(ruNext, false);
  assert.equal(resRu.statusCode, 403);

  // Brasil permitido
  const resBr = createMockRes();
  let brNext = false;
  guard({ ip: '198.51.100.6', path: '/api/vitrine', headers: { 'cf-ipcountry': 'BR' } }, resBr, () => {
    brNext = true;
  });
  assert.equal(brNext, true);

  // Health-check permitido mesmo vindo de monitor externo (ex.: UptimeRobot US)
  const resHealth = createMockRes();
  let healthNext = false;
  guard({ ip: '198.51.100.7', path: '/api/health', headers: { 'cf-ipcountry': 'US' } }, resHealth, () => {
    healthNext = true;
  });
  assert.equal(healthNext, true);
});

test('createAdminAuthMiddleware protege rotas internas de agentes, bloqueia exterior e aplica anti-força-bruta', () => {
  resetAuthFailures();
  const auth = createAdminAuthMiddleware({
    NODE_ENV: 'production',
    API_SECRET_KEY: 'segredo_producao_2026',
    ADMIN_ALLOWED_COUNTRIES: 'BR',
  });

  // Vitrine pública GET liberada
  let pubNext = false;
  auth({ method: 'GET', path: '/vitrine', ip: '203.0.113.10', headers: { 'cf-ipcountry': 'BR' } }, createMockRes(), () => {
    pubNext = true;
  });
  assert.equal(pubNext, true);

  // Rotas internas (/vitrine/agents e /vitrine/audit) bloqueadas sem token -> 401
  for (const protectedPath of ['/vitrine/agents', '/vitrine/audit']) {
    const res = createMockRes();
    let passed = false;
    auth({ method: 'GET', path: protectedPath, ip: '203.0.113.11', headers: { 'cf-ipcountry': 'BR' } }, res, () => {
      passed = true;
    });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
  }

  // Tentativa vinda de outro país (CN) bloqueada com 403 mesmo com chave válida
  const resCn = createMockRes();
  let cnNext = false;
  auth(
    {
      method: 'POST',
      path: '/vitrine/refresh',
      ip: '203.0.113.12',
      headers: { 'cf-ipcountry': 'CN', 'x-api-key': 'segredo_producao_2026' },
    },
    resCn,
    () => {
      cnNext = true;
    }
  );
  assert.equal(cnNext, false);
  assert.equal(resCn.statusCode, 403);

  // Chave válida no Brasil passa
  let okNext = false;
  auth(
    {
      method: 'GET',
      path: '/vitrine/agents',
      ip: '203.0.113.13',
      headers: { 'cf-ipcountry': 'BR', 'x-api-key': 'segredo_producao_2026' },
    },
    createMockRes(),
    () => {
      okNext = true;
    }
  );
  assert.equal(okNext, true);

  // 10 falhas seguidas bloqueiam atacante com 429
  for (let i = 0; i < 10; i++) {
    const r = createMockRes();
    auth({ method: 'POST', path: '/products', ip: '203.0.113.77', headers: { 'cf-ipcountry': 'BR', 'x-api-key': 'errada' } }, r, () => {});
    assert.equal(r.statusCode, 401);
  }
  const locked = createMockRes();
  auth(
    { method: 'POST', path: '/products', ip: '203.0.113.77', headers: { 'cf-ipcountry': 'BR', 'x-api-key': 'segredo_producao_2026' } },
    locked,
    () => {}
  );
  assert.equal(locked.statusCode, 429);
  resetAuthFailures();
});

test('isSafeHttpUrl + buildHelmetConfig + extraSecurityHeadersMiddleware aplicam defesa completa', () => {
  assert.equal(isSafeHttpUrl('https://www.amazon.com.br/dp/B09SWTXTNV'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('http://127.0.0.1:3001/api/vitrine/agents'), false);
  assert.equal(isSafeHttpUrl('http://169.254.169.254/latest/meta-data/'), false);

  const helmetCfg = buildHelmetConfig({ NODE_ENV: 'production' });
  assert.deepEqual(helmetCfg.contentSecurityPolicy.directives.frameAncestors, ["'none'"]);
  assert.deepEqual(helmetCfg.contentSecurityPolicy.directives.objectSrc, ["'none'"]);
  assert.ok(helmetCfg.hsts && helmetCfg.hsts.maxAge >= 31536000);

  const res = createMockRes();
  let nextOk = false;
  extraSecurityHeadersMiddleware({}, res, () => {
    nextOk = true;
  });
  assert.equal(nextOk, true);
  assert.equal(res.headers['x-frame-options'], 'DENY');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.ok(res.headers['permissions-policy'].includes('camera=()'));
});
