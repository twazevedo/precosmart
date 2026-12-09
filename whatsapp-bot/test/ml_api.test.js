/**
 * @file ml_api.test.js — Testes unitários do módulo Mercado Livre (mlApi.js), OAuth 2.0,
 * blindagem anti-vazamento e reforço de rotação Amazon Prime.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  isMlApiConfigured,
  getMlAuthorizeUrl,
  exchangeMlOAuthCode,
  getValidMlAccessToken,
  extractMlbId,
  buildMlAffiliateUrl,
  parseMlProductHtml,
  lookupMlItemByUrl
} = require('../mlApi');
const { validateOfferBeforeDispatch } = require('../offerValidator');
const { loadSchedulesConfig } = require('../configLoader');

test('1. extractMlbId: extrai IDs de /p/MLB, /up/MLBU, MLB- e item_id/wid', () => {
  assert.equal(
    extractMlbId('https://www.mercadolivre.com.br/p/MLB75792189?pdp_filters=item_id%3AMLB5486774159&sid=cart#wid=MLB5486774159'),
    'MLB5486774159'
  );
  assert.equal(
    extractMlbId('https://www.mercadolivre.com.br/suporte-notebook/up/MLBU5750261428?pdp_filters=item_id:MLB5485570917'),
    'MLB5485570917'
  );
  assert.equal(
    extractMlbId('https://produto.mercadolivre.com.br/MLB-4655689127-suporte'),
    'MLB4655689127'
  );
});

test('2. buildMlAffiliateUrl: expande meli.la, remove tracking concorrente e injeta matt_word + matt_tool oficiais', async () => {
  const expanded = await buildMlAffiliateUrl('https://meli.la/Concorrente123', {
    expandFn: async () => 'https://www.mercadolivre.com.br/p/MLB63478695?matt_word=terceiro&matt_tool=999999&ref=abc#polycard'
  });
  assert.ok(expanded.includes('matt_word=azs5603820'));
  assert.ok(expanded.includes('matt_tool=12773754'));
  assert.ok(!expanded.includes('terceiro'));
  assert.ok(!expanded.includes('#polycard'));

  // Link /social/ de terceiro deve ser convertido para produto direto (nunca vaza social concorrente)
  const socialClean = await buildMlAffiliateUrl('https://www.mercadolivre.com.br/social/outro_afiliado?matt_word=outro', {
    resolveSocialFn: async () => 'https://www.mercadolivre.com.br/p/MLB53304669'
  });
  assert.equal(socialClean, 'https://www.mercadolivre.com.br/p/MLB53304669?matt_word=azs5603820&matt_tool=12773754');
});

test('3. parseMlProductHtml & lookupMlItemByUrl: extrai título/preço/imagem via JSON-LD e aprova no Quality Gate', async () => {
  const sampleHtml = `
    <html><head>
      <script type="application/ld+json">
      {"@type":"Product","name":"SUPORTE NOTEBOOK METAL AJUSTAVEL 360 GRAFITE","image":"https://http2.mlstatic.com/D_NQ_NP_12345.webp","offers":{"price":"69.90"}}
      </script>
      <script>window.__DATA__ = {"original_price": 119.90};</script>
    </head></html>`;

  const parsed = parseMlProductHtml(sampleHtml);
  assert.equal(parsed.salePrice, 69.9);
  assert.equal(parsed.origPrice, 119.9);
  assert.equal(parsed.discPct, 42);
  assert.ok(parsed.title.includes('Suporte Notebook Metal'));

  const result = await lookupMlItemByUrl('https://www.mercadolivre.com.br/p/MLB75792189', {
    noCache: true,
    httpClient: {
      async get() { return { status: 200, data: sampleHtml }; }
    }
  });

  assert.equal(result.enriched, true);
  assert.equal(result.source, 'ml_public_meta');
  assert.ok(result.affiliateUrl.includes('matt_word=azs5603820'));
  assert.ok(result.affiliateUrl.includes('matt_tool=12773754'));

  const gate = validateOfferBeforeDispatch({ title: result.title, text: result.formattedCopy, url: result.affiliateUrl });
  assert.equal(gate.valid, true, `Copy ML deve passar no Quality Gate (motivo: ${gate.reason})`);
});

test('4. OAuth 2.0 ML (pronto para DevCenter): URL de autorização, troca de code e persistência segura em arquivo isolado', async () => {
  const mockEnv = { ML_APP_ID: '123456789', ML_SECRET_KEY: 'TEST_ML_SECRET' };
  assert.equal(isMlApiConfigured(mockEnv), true);
  assert.equal(isMlApiConfigured({}), false);

  const authUrl = getMlAuthorizeUrl(mockEnv);
  assert.ok(authUrl.startsWith('https://auth.mercadolivre.com.br/authorization?response_type=code&client_id=123456789'));
  assert.ok(authUrl.includes(encodeURIComponent('https://precosmart-b8pg.onrender.com/api/ml/callback')));

  const tmpFile = path.join(os.tmpdir(), `ml_tokens_test_${Date.now()}.json`);
  try {
    const res = await exchangeMlOAuthCode('TG-MOCK-CODE', {
      env: mockEnv,
      tokenPath: tmpFile,
      httpClient: {
        async post(url, body) {
          assert.equal(url, 'https://api.mercadolibre.com/oauth/token');
          assert.ok(body.includes('grant_type=authorization_code'));
          assert.ok(body.includes('code=TG-MOCK-CODE'));
          return {
            status: 200,
            data: { access_token: 'APP_USR-MOCK-ACCESS', refresh_token: 'TG-MOCK-REFRESH', expires_in: 21600, user_id: 999 }
          };
        }
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.userId, 999);

    const token = await getValidMlAccessToken({ env: mockEnv, tokenPath: tmpFile });
    assert.equal(token, 'APP_USR-MOCK-ACCESS');
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('5. schedules.json: Amazon e Mercado Livre priorizados na rotação para acelerar metas de aprovação/API', () => {
  const cfg = loadSchedulesConfig();
  const amazonTurns = (cfg.rotation?.catalogTurns || []).filter((t) => t === 'amazon').length;
  const mlTurns = (cfg.rotation?.catalogTurns || []).filter((t) => t === 'ml').length;
  assert.ok(amazonTurns >= 2, 'Amazon deve ter pelo menos 2 slots em catalogTurns para acelerar meta de 10 vendas/30d');
  assert.ok(mlTurns >= 2, 'Mercado Livre deve ter pelo menos 2 slots em catalogTurns');
  assert.ok((cfg.rotation?.brandCommissionWeights?.amazon || 0) >= 2.5);
});
