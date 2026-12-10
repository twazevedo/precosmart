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

const crypto = require('crypto');
const {
  isMlApiConfigured,
  isMlPkceEnabled,
  getMlAuthorizeUrl,
  exchangeMlOAuthCode,
  getMlClientCredentialsToken,
  getValidMlAccessToken,
  getMlApiStatus,
  extractMlbId,
  buildMlAffiliateUrl,
  parseMlProductHtml,
  lookupMlItemByUrl,
  searchMlDealsByApi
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

test('6. OAuth 2.0 PKCE S256 (segurança 100% DevCenter): gera code_challenge/state e envia code_verifier correspondente', async () => {
  const mockEnv = { ML_APP_ID: '2455496430494621', ML_SECRET_KEY: 'TEST_PKCE_SECRET', ML_USE_PKCE: 'true' };
  assert.equal(isMlPkceEnabled(mockEnv), true);

  const authUrl = getMlAuthorizeUrl(mockEnv);
  const parsed = new URL(authUrl);
  const challenge = parsed.searchParams.get('code_challenge');
  const method = parsed.searchParams.get('code_challenge_method');
  const state = parsed.searchParams.get('state');
  assert.equal(method, 'S256');
  assert.ok(challenge && challenge.length >= 40);
  assert.ok(state && state.length >= 16);

  const tmpFile = path.join(os.tmpdir(), `ml_pkce_test_${Date.now()}.json`);
  try {
    let sentVerifier = '';
    const res = await exchangeMlOAuthCode('TG-PKCE-CODE', {
      env: mockEnv,
      state,
      tokenPath: tmpFile,
      httpClient: {
        async post(_url, body) {
          const sp = new URLSearchParams(body);
          sentVerifier = sp.get('code_verifier') || '';
          return {
            status: 200,
            data: { access_token: 'APP_USR-PKCE-OK', refresh_token: 'TG-PKCE-REF', expires_in: 21600, user_id: 777 }
          };
        }
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.pkceUsed, true);
    const recomputedChallenge = crypto.createHash('sha256').update(sentVerifier).digest('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    assert.equal(recomputedChallenge, challenge);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('7. Client Credentials automático e getMlApiStatus: obtém token sem expor segredos', async () => {
  const mockEnv = { ML_APP_ID: '2455496430494621', ML_SECRET_KEY: 'SUPER_SECRET_NEVER_EXPOSE', ML_USE_PKCE: 'true' };
  const token = await getMlClientCredentialsToken({
    env: mockEnv,
    httpClient: {
      async post(url, body) {
        assert.equal(url, 'https://api.mercadolibre.com/oauth/token');
        assert.ok(body.includes('grant_type=client_credentials'));
        return { status: 200, data: { access_token: 'APP_USR-CC-TOKEN', expires_in: 21600 } };
      }
    }
  });
  assert.equal(token, 'APP_USR-CC-TOKEN');

  const st = getMlApiStatus({ env: mockEnv, tokenPath: path.join(os.tmpdir(), 'nonexistent_ml_tok.json') });
  assert.equal(st.configured, true);
  assert.equal(st.pkceEnabled, true);
  assert.ok(st.notificationsUrl.endsWith('/api/ml/notifications'));
  assert.ok(!JSON.stringify(st).includes('SUPER_SECRET_NEVER_EXPOSE'));
});

test('8. searchMlDealsByApi: filtra ofertas reais >=15% OFF, converte imagem HD, injeta tag oficial e passa Quality Gate', async () => {
  const deals = await searchMlDealsByApi({
    accessToken: 'APP_USR-MOCK',
    keywords: ['monitor gamer'],
    limit: 5,
    httpClient: {
      async get(url, cfg) {
        assert.ok(url.includes('/sites/MLB/search'));
        assert.equal(cfg.headers.Authorization, 'Bearer APP_USR-MOCK');
        return {
          status: 200,
          data: {
            results: [
              {
                id: 'MLB69726361',
                title: 'Monitor Gamer Gigabyte 23.8 IPS 144Hz Full HD',
                price: 524.9,
                original_price: 649.9,
                permalink: 'https://www.mercadolivre.com.br/p/MLB69726361',
                thumbnail: 'http://http2.mlstatic.com/D_123456-MLB-I.jpg',
                shipping: { free_shipping: true }
              },
              {
                id: 'MLB99999999',
                title: 'Item sem desconto real',
                price: 100,
                original_price: 100,
                permalink: 'https://www.mercadolivre.com.br/p/MLB99999999',
                thumbnail: 'http://http2.mlstatic.com/D_999-I.jpg'
              }
            ]
          }
        };
      }
    }
  });

  assert.equal(deals.length, 1);
  assert.equal(deals[0].discPct, 19);
  assert.equal(deals[0].imageUrl, 'https://http2.mlstatic.com/D_123456-MLB-O.jpg');
  assert.ok(deals[0].affiliateUrl.includes('matt_word=azs5603820'));
  assert.ok(deals[0].affiliateUrl.includes('matt_tool=12773754'));
  const gate = validateOfferBeforeDispatch({ title: deals[0].title, text: deals[0].formattedText, url: deals[0].affiliateUrl });
  assert.equal(gate.valid, true, `Oferta API ML deve passar Quality Gate (${gate.reason})`);
});
