import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decorateAffiliateUrl,
  validateAffiliateUrl,
  buildPartnerStoreDirectory,
} from '../src/affiliateLinks.js';
import {
  buildVitrinePayload,
  cleanSafeImageUrl,
  clearImageHealthCache,
  queryVitrineProducts,
  setImageHealthCacheEntries,
} from '../src/vitrineService.js';
import { convertLiveExternalUrl } from '../src/liveDealsService.js';
import { getBrandAgentsStatus } from '../src/brandAgents.js';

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
  assert.equal(payload.terabyte.items.length, 245);
  assert.ok(payload.imageAudit.missingImageFiltered >= 24);
  assert.equal(payload.shopeeCategories.categories.length, 30);
  assert.ok(payload.awinDeals.items.length >= 20, `Esperado >= 20 itens AWIN curados, veio ${payload.awinDeals.items.length}`);
  assert.ok(payload.coupons.items.length >= 1, `Esperado >= 1 cupom AWIN válido, veio ${payload.coupons.items.length}`);

  for (const item of [...payload.terabyte.items, ...payload.awinDeals.items]) {
    assert.ok(item.imageUrl && item.imageUrl.startsWith('https://'), `Produto sem imagem HTTPS válida: ${item.id}`);
    assert.ok(!/\s/.test(item.imageUrl), `URL de imagem com espaço não codificado: ${item.imageUrl}`);
  }

  // Sem categoria crua de marca ("mizuno" / "lg") e sem variantes repetidas da Mizuno
  const categoriesLower = [...payload.terabyte.items, ...payload.awinDeals.items].map((i) => i.category.toLowerCase());
  assert.ok(!categoriesLower.includes('mizuno'), 'Categoria crua "mizuno" não deve aparecer');
  assert.ok(!categoriesLower.includes('lg'), 'Categoria crua "lg" não deve aparecer');

  const mizunoItems = payload.awinDeals.items.filter((i) => i.store === 'Mizuno Brasil');
  const mizunoBaseTitles = mizunoItems.map((i) =>
    i.title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\b(?:tam(?:anho)?\.?\s*)?(?:pp|p|m|g|gg|xg|xgg|eg|egg|xs|xl|xxl|unico)\b/g, ' ')
      .replace(/(?<=\s|^)(?:3[3-9]|4[0-8])(?=\s|$)/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  );
  assert.equal(new Set(mizunoBaseTitles).size, mizunoBaseTitles.length, 'Produtos repetidos de tamanho na Mizuno');
  assert.ok(!categoriesLower.includes('clovis'), 'Categoria crua "clovis" não deve aparecer');
  assert.ok(!categoriesLower.includes('lego'), 'Categoria crua "lego" não deve aparecer');
  assert.ok(!categoriesLower.includes('stanley'), 'Categoria crua "stanley" não deve aparecer');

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

test('cleanSafeImageUrl e filtro de saúde de imagens AWIN', () => {
  assert.equal(
    cleanSafeImageUrl('https://images.kabum.com.br/produtos/fotos/220599/220599_g.jpg'),
    null
  );
  assert.equal(
    cleanSafeImageUrl('https://stanley.fbitsstatic.net/img/p/copo-termico-de-cerveja-473ml/264561-8.jpg?w=800'),
    null
  );
  assert.equal(
    cleanSafeImageUrl('http://images7.kabum.com.br/produtos/fotos/519527/memoria-kingston_g.jpg'),
    'https://images7.kabum.com.br/produtos/fotos/519527/memoria-kingston_g.jpg'
  );
  assert.equal(
    cleanSafeImageUrl('https://images.kabum.com.br/produtos/fotos/sync_mirakl/614791/large/PC.jpg'),
    'https://images.kabum.com.br/produtos/fotos/sync_mirakl/614791/large/PC.jpg'
  );
  assert.equal(
    cleanSafeImageUrl('https://images.puma.net/images/530089/01/sv01/fnd/BRA/'),
    'https://images.puma.net/images/530089/01/bv/fnd/PNA/'
  );
  assert.equal(
    cleanSafeImageUrl('https://legobrasil.vteximg.com.br/arquivos/ids/194871/71053-lego-shrek -6-.jpg?v=1'),
    'https://legobrasil.vteximg.com.br/arquivos/ids/194871/71053-lego-shrek%20-6-.jpg?v=1'
  );

  clearImageHealthCache();
  const before = buildVitrinePayload({
    forceReload: true,
    env: TEST_ENV,
    now: new Date('2026-12-19T16:00:00Z'),
  });
  const victim = before.awinDeals.items[0];
  assert.ok(victim && victim.imageUrl);

  try {
    setImageHealthCacheEntries({ [victim.imageUrl]: false }, Date.parse('2026-12-19T16:00:00Z'));
    const after = buildVitrinePayload({
      forceReload: true,
      env: TEST_ENV,
      now: new Date('2026-12-19T16:00:00Z'),
    });
    assert.ok(after.imageAudit.brokenImageFiltered >= 1);
    assert.ok(!after.awinDeals.items.some((i) => i.imageUrl === victim.imageUrl));
    assert.equal(after.linkAudit.invalidDropped, 0);
  } finally {
    clearImageHealthCache();
  }
});

test('queryVitrineProducts expõe todo o catálogo válido sem teto de 120 itens e sem duplicatas Mizuno', () => {
  const allRes = queryVitrineProducts({
    offset: 0,
    limit: 16,
    env: TEST_ENV,
    now: new Date('2026-12-19T16:00:00Z'),
  });
  assert.ok(allRes.total >= 10000, `Esperado >= 10000 produtos no catálogo completo, veio ${allRes.total}`);
  assert.equal(allRes.items.length, 16);
  assert.equal(allRes.hasMore, true);

  const mizunoRes = queryVitrineProducts({
    store: 'Mizuno Brasil',
    offset: 0,
    limit: 100,
    env: TEST_ENV,
    now: new Date('2026-12-19T16:00:00Z'),
  });
  assert.ok(mizunoRes.total >= 900, `Esperado >= 900 produtos únicos da Mizuno, veio ${mizunoRes.total}`);
  assert.equal(mizunoRes.items.length, 100);
  const stanleyRes = queryVitrineProducts({
    store: 'Stanley Brasil',
    offset: 0,
    limit: 20,
    env: TEST_ENV,
    now: new Date('2026-12-19T16:00:00Z'),
  });
  assert.ok(stanleyRes.total >= 400, `Esperado >= 400 produtos Stanley Shopify válidos, veio ${stanleyRes.total}`);
  for (const it of stanleyRes.items) {
    assert.ok(it.imageUrl.includes('cdn.shopify.com'), `Stanley com imagem fora do Shopify: ${it.imageUrl}`);
    assert.notEqual(it.category.toLowerCase(), 'stanley');
  }
});

test('30 agentes dedicados de marca e conversor seguro de promoções ao vivo', () => {
  const status = getBrandAgentsStatus({ env: TEST_ENV });
  assert.equal(status.totalAgents, 30, `Esperado 30 agentes (1 por marca), veio ${status.totalAgents}`);
  const teraAgent = status.agents.find((a) => a.id === 'terabyte');
  assert.ok(teraAgent, 'Agente TerabyteShop deve existir');
  assert.equal(teraAgent.mode, 'official_panel_catalog');
  assert.equal(teraAgent.hasLiveSlug, false);

  const uniqueCodes = new Set(status.agents.map((a) => a.agentCode));
  assert.equal(uniqueCodes.size, 30);

  // Amazon com tag concorrente deve ser sobrescrita pela tag oficial PreçoSmart
  const amz = convertLiveExternalUrl(
    'https://www.amazon.com.br/dp/B0FGL1F9L4?tag=parceiropechi-20',
    [],
    TEST_ENV
  );
  assert.ok(amz && amz.affiliateUrl.includes('tag=precosmartapp-20') && !amz.affiliateUrl.includes('parceiropechi'));

  // Mercado Livre deve receber matt_word e matt_tool oficiais
  const ml = convertLiveExternalUrl(
    'https://produto.mercadolivre.com.br/MLB-4150073659-kit-cuecas',
    [],
    TEST_ENV
  );
  assert.ok(ml && ml.affiliateUrl.includes('matt_word=azs5603820') && ml.affiliateUrl.includes('matt_tool=12773754'));

  // Loja AWIN aprovada (KaBuM) deve ser envolvida em awin1.com oficial
  const kb = convertLiveExternalUrl(
    'https://www.kabum.com.br/produto/877565/placa-rtx-5060?utm_source=rival',
    [{ mid: 17729, brandKey: 'kabum', name: 'KaBuM! Brasil', domains: ['kabum.com.br'] }],
    TEST_ENV
  );
  assert.ok(kb && kb.affiliateUrl.includes('awinaffid=3077915') && kb.affiliateUrl.includes('awinmid=17729'));

  // Encurtadores de terceiros não expandidos e Terabyte externa devem ser rejeitados
  assert.equal(convertLiveExternalUrl('https://s.shopee.com.br/RivalCode123', [], TEST_ENV), null);
  assert.equal(convertLiveExternalUrl('https://meli.la/1FsSCCM', [], TEST_ENV), null);
  assert.equal(convertLiveExternalUrl('https://www.terabyteshop.com.br/produto/123/x', [], TEST_ENV), null);
});
