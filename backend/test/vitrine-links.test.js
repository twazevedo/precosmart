import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decorateAffiliateUrl,
  validateAffiliateUrl,
  buildPartnerStoreDirectory,
} from '../src/affiliateLinks.js';
import { buildVitrinePayload } from '../src/vitrineService.js';

const TEST_ENV = {
  AFFILIATE_TERABYTE: '2043261',
  AFFILIATE_TERABYTE_TAG: 'precosterabyte',
  AFFILIATE_SHOPEE: '18361251220',
  AFFILIATE_AWIN: '3077915',
  AFFILIATE_AMAZON: 'precosmartapp-20',
  AFFILIATE_ML: 'azs5603820',
  AFFILIATE_ML_TOOL: '12773754',
  AFFILIATE_MAGALU: 'precosmartvip',
  AFFILIATE_BOTICARIO: '27065696',
  WA_GROUP_INVITE_CODE: 'Lo3ONNfAXVh5cEe2Pg6gM7',
};

test('decorateAffiliateUrl + validateAffiliateUrl cobrem as 7 redes oficiais', () => {
  // 1. TerabyteShop — preserva &pl= quando já pertence ao parceiro oficial
  const teraSaved = decorateAffiliateUrl(
    'https://www.terabyteshop.com.br/produto/42720/notebook?p=2043261&tag=precosterabyte&pl=116478',
    TEST_ENV
  );
  assert.ok(teraSaved.includes('p=2043261') && teraSaved.includes('pl=116478'));
  assert.equal(validateAffiliateUrl(teraSaved, TEST_ENV).ok, true);

  // TerabyteShop — Monte seu PC com params funcionais e sobrescrevendo concorrente
  const teraMontePc = decorateAffiliateUrl(
    'http://www.terabyteshop.com.br/pc-gamer/full-custom?plataforma=amd&socket=am5&p=999999&pl=111&utm_source=rival',
    TEST_ENV
  );
  assert.ok(teraMontePc.startsWith('https://'));
  assert.ok(teraMontePc.includes('plataforma=amd') && teraMontePc.includes('socket=am5'));
  assert.ok(teraMontePc.includes('p=2043261') && teraMontePc.includes('tag=precosterabyte'));
  assert.ok(!teraMontePc.includes('999999') && !teraMontePc.includes('pl=111'));
  assert.equal(validateAffiliateUrl(teraMontePc, TEST_ENV).ok, true);
  assert.equal(validateAffiliateUrl('https://www.terabyteshop.com.br/produto/123/x?p=111111', TEST_ENV).ok, false);

  // 2. Shopee — preserva shortlink nativo, envolve URL comum em an_redir e rejeita br.shp.ee
  const shpShort = decorateAffiliateUrl('https://s.shopee.com.br/W94myQhCx', TEST_ENV);
  assert.equal(shpShort, 'https://s.shopee.com.br/W94myQhCx');
  assert.equal(validateAffiliateUrl(shpShort, TEST_ENV).ok, true);

  const shpWrapped = decorateAffiliateUrl('https://shopee.com.br/produto-i.123.456?utm_source=rival', TEST_ENV);
  assert.ok(shpWrapped.includes('s.shopee.com.br/an_redir') && shpWrapped.includes('affiliate_id=18361251220'));
  assert.equal(validateAffiliateUrl(shpWrapped, TEST_ENV).ok, true);

  assert.equal(decorateAffiliateUrl('https://br.shp.ee/AbCd1234', TEST_ENV), '');
  assert.equal(validateAffiliateUrl('https://br.shp.ee/AbCd1234', TEST_ENV).ok, false);
  assert.equal(
    validateAffiliateUrl('https://s.shopee.com.br/an_redir?origin_link=https%3A%2F%2Fshopee.com.br%2Fx&affiliate_id=999', TEST_ENV).ok,
    false
  );

  // 3. AWIN — força awinaffid=3077915
  const awinFixed = decorateAffiliateUrl(
    'https://www.awin1.com/cread.php?awinmid=17729&awinaffid=111111&ued=https%3A%2F%2Fwww.kabum.com.br%2Fpromocao',
    TEST_ENV
  );
  assert.ok(awinFixed.includes('awinaffid=3077915') && awinFixed.includes('clickref=precosmart_web'));
  assert.equal(validateAffiliateUrl(awinFixed, TEST_ENV).ok, true);
  assert.equal(
    validateAffiliateUrl('https://www.awin1.com/cread.php?awinmid=17729&awinaffid=111111&ued=https%3A%2F%2Fkabum.com.br', TEST_ENV).ok,
    false
  );

  // 4. Amazon Brasil
  const amz = decorateAffiliateUrl('https://www.amazon.com.br/dp/B09SWTXTNV?tag=outro-20&ref=abc', TEST_ENV);
  assert.ok(amz.includes('tag=precosmartapp-20') && !amz.includes('outro-20') && !amz.includes('ref='));
  assert.equal(validateAffiliateUrl(amz, TEST_ENV).ok, true);
  assert.equal(validateAffiliateUrl('https://www.amazon.com.br/dp/B09SWTXTNV', TEST_ENV).ok, false);

  // 5. Mercado Livre
  const ml = decorateAffiliateUrl('https://www.mercadolivre.com.br/ofertas?matt_word=outro&matt_tool=999&ref=x', TEST_ENV);
  assert.ok(ml.includes('matt_word=azs5603820') && ml.includes('matt_tool=12773754'));
  assert.equal(validateAffiliateUrl(ml, TEST_ENV).ok, true);
  assert.equal(validateAffiliateUrl('https://www.mercadolivre.com.br/ofertas?matt_word=azs5603820', TEST_ENV).ok, false);

  // 6. Magazine Luiza
  const mag = decorateAffiliateUrl('https://www.magazineluiza.com.br/produto/p/12345/', TEST_ENV);
  assert.ok(mag.includes('magazinevoce.com.br/magazineprecosmartvip/'));
  assert.equal(validateAffiliateUrl(mag, TEST_ENV).ok, true);
  assert.equal(validateAffiliateUrl('https://www.magazinevoce.com.br/magazineconcorrente/p/123/', TEST_ENV).ok, false);

  // 7. Grupo Boticário
  const bot = decorateAffiliateUrl('https://minhaloja.boticario.com.br/redirect/999999/?origin=boticario', TEST_ENV);
  assert.ok(bot.includes('/redirect/27065696'));
  assert.equal(validateAffiliateUrl(bot, TEST_ENV).ok, true);
  assert.equal(validateAffiliateUrl('https://minhaloja.boticario.com.br/redirect/999999/', TEST_ENV).ok, false);

  // Diretório completo de lojas e marcas parceiras aprovadas do grupo
  const dir = buildPartnerStoreDirectory(TEST_ENV);
  assert.ok(dir.length >= 25, `Esperado >= 25 marcas parceiras, veio ${dir.length}`);
  for (const s of dir) {
    assert.equal(validateAffiliateUrl(s.url, TEST_ENV).ok, true, `Loja parceira inválida: ${s.id} -> ${s.url}`);
  }
});

test('buildVitrinePayload: 100% dos links de todas as seções passam na validação estrita', () => {
  const payload = buildVitrinePayload({
    forceReload: true,
    env: TEST_ENV,
    now: new Date('2026-12-19T16:00:00Z'),
  });

  assert.equal(payload.linkAudit.invalidDropped, 0, 'Nenhum link inválido deve ser descartado dos catálogos oficiais');
  assert.equal(payload.linkAudit.validLinks, payload.linkAudit.totalLinks);
  assert.ok(payload.partnerStores.length >= 25);
  assert.equal(payload.terabyte.items.length, 269);
  assert.equal(payload.shopeeCategories.categories.length, 30);
  assert.ok(payload.awinDeals.items.length >= 20, `Esperado >= 20 itens AWIN curados, veio ${payload.awinDeals.items.length}`);
  assert.ok(payload.coupons.items.length >= 1, `Esperado >= 1 cupom AWIN válido, veio ${payload.coupons.items.length}`);

  const allUrls = [
    ...payload.partnerStores.map((s) => s.url),
    ...payload.terabyte.items.map((i) => i.affiliateUrl),
    ...payload.awinDeals.items.map((i) => i.affiliateUrl),
    ...payload.coupons.items.map((c) => c.affiliateUrl),
    ...payload.shopeeCategories.categories.map((c) => c.url),
  ];

  for (const url of allUrls) {
    assert.ok(url.startsWith('https://'), `URL não-HTTPS encontrada: ${url}`);
    const check = validateAffiliateUrl(url, TEST_ENV);
    assert.equal(check.ok, true, `Link reprovado (${check.reason}): ${url}`);
  }
});
