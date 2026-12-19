/**
 * @file terabyte.test.js — Testes ponta-a-ponta da integração TerabyteShop no PreçoSmart
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  loadTerabyteCatalog,
  getTerabyteCatalogStats,
  buildTerabyteAffiliateUrl,
  buildTerabyteOfferMessage,
  getSpecificTerabyteDeal,
  searchTerabyteCatalog,
  extractTerabyteProductId,
  upgradeTerabyteImageUrl
} = require('../terabyteCatalog');
const {
  replaceAffiliateTags,
  isSupportedStore,
  extractCanonicalId,
  processMessageText,
  upgradeToHdImage
} = require('../mirror');
const { validateOfferBeforeDispatch, verifyAffiliateUrl } = require('../offerValidator');
const { loadSchedulesConfig } = require('../configLoader');
const { getCommand } = require('../commands');

test('1. Catálogo Terabyte carrega todos os 269 produtos únicos com p=2043261, tag=precosterabyte e pl individual', () => {
  const cat = loadTerabyteCatalog(true);
  assert.equal(cat.items.length, 269, 'Deve conter exatamente 269 produtos importados');

  const uniqueUrls = new Set(cat.items.map((i) => i.cleanUrl));
  assert.equal(uniqueUrls.size, 269, 'Todos os 269 cleanUrls devem ser únicos');

  const categories = new Set(cat.items.map((i) => i.category));
  assert.equal(categories.size, 12, 'Deve cobrir todas as 12 categorias de ofertas');

  for (const it of cat.items) {
    assert.ok(it.productId, `Produto sem productId: ${it.title}`);
    assert.ok(it.pl, `Produto sem &pl= individual: ${it.title}`);
    const u = new URL(it.affiliateUrl);
    assert.equal(u.searchParams.get('p'), '2043261');
    assert.equal(u.searchParams.get('tag'), 'precosterabyte');
    assert.equal(u.searchParams.get('pl'), it.pl);
  }

  const stats = getTerabyteCatalogStats();
  assert.equal(stats.totalProducts, 269);
  assert.equal(stats.totalWithLinkId, 269);
  assert.equal(stats.partnerId, '2043261');
  assert.equal(stats.partnerTag, 'precosterabyte');
});

test('2. buildTerabyteAffiliateUrl e mirror.replaceAffiliateTags: produto normal, Monte seu PC (&p=), concorrente e reuso de &pl=', async () => {
  assert.equal(isSupportedStore('https://www.terabyteshop.com.br/produto/99999/teste'), true);

  // Produto fora do catálogo: adiciona ?p=2043261&tag=precosterabyte e limpa afiliado concorrente + UTMs
  const cleanGeneric = await replaceAffiliateTags(
    'https://www.terabyteshop.com.br/produto/99999/placa-de-video-teste?p=777777&tag=concorrente&pl=1234&utm_source=insta&fbclid=xyz'
  );
  const uGen = new URL(cleanGeneric);
  assert.equal(uGen.searchParams.get('p'), '2043261');
  assert.equal(uGen.searchParams.get('tag'), 'precosterabyte');
  assert.equal(uGen.searchParams.get('pl'), null, 'Não deve manter pl de terceiro');
  assert.equal(uGen.searchParams.get('utm_source'), null);
  assert.equal(uGen.searchParams.get('fbclid'), null);

  // Categoria Monte seu PC (URL já com query string): preserva params funcionais e usa &p=2043261
  const montePc = buildTerabyteAffiliateUrl(
    'https://www.terabyteshop.com.br/pc-gamer/full-custom?plataforma=amd&socket=am5&p=111111'
  );
  assert.ok(montePc.includes('plataforma=amd'), 'Deve preservar params do Monte seu PC');
  assert.ok(montePc.includes('socket=am5'));
  assert.ok(montePc.includes('&p=2043261'), 'Deve aplicar &p=2043261 em URL com query prévia');
  assert.ok(montePc.includes('&tag=precosterabyte'));
  assert.ok(!montePc.includes('111111'), 'Deve remover código concorrente');

  // Produto presente no catálogo dos 269: reaproveita o &pl= oficial salvo no painel Terabyte!
  const savedHit = await replaceAffiliateTags(
    'https://www.terabyteshop.com.br/produto/42720/notebook-acer-travelmate-p6-14-intel-core-ultra-7-155h-16gb-ssd-512gb-14-pol-wqxga-intel-arc-windows-11-pro-tmp614-73-79zr?p=999999'
  );
  const uSaved = new URL(savedHit);
  assert.equal(uSaved.searchParams.get('p'), '2043261');
  assert.equal(uSaved.searchParams.get('tag'), 'precosterabyte');
  assert.equal(uSaved.searchParams.get('pl'), '116478', 'Deve reaproveitar &pl=116478 do painel');
});

test('3. offerValidator: aprova links Terabyte oficiais e bloqueia links sem p=2043261 (anti-vazamento)', () => {
  const validDirect = verifyAffiliateUrl('https://www.terabyteshop.com.br/produto/40285/ssd-rise-mode?p=2043261&tag=precosterabyte&pl=116201');
  assert.equal(validDirect.ok, true);

  const validMontePc = verifyAffiliateUrl('https://www.terabyteshop.com.br/pc-gamer/full-custom?plataforma=amd&p=2043261&tag=precosterabyte');
  assert.equal(validMontePc.ok, true);

  const missingP = verifyAffiliateUrl('https://www.terabyteshop.com.br/produto/40285/ssd-rise-mode');
  assert.equal(missingP.ok, false);
  assert.equal(missingP.reason, 'missing_affiliate_tag:terabyte');

  const wrongP = verifyAffiliateUrl('https://www.terabyteshop.com.br/produto/40285/ssd-rise-mode?p=740634');
  assert.equal(wrongP.ok, false);
  assert.equal(wrongP.reason, 'missing_affiliate_tag:terabyte');

  const blockedOffer = validateOfferBeforeDispatch({
    title: 'SSD Rise Mode 128GB',
    text: '🔥 *SSD Rise Mode 128GB*\n💥 Por apenas: *R$ 169,90*\n👉 https://www.terabyteshop.com.br/produto/40285/ssd-rise-mode?p=123456'
  });
  assert.equal(blockedOffer.valid, false);
  assert.equal(blockedOffer.reason, 'missing_affiliate_tag:terabyte');
});

test('4. TODOS os 269 produtos do catálogo geram copy válida e passam 100% no Quality Gate', () => {
  const cat = loadTerabyteCatalog();
  const failures = [];
  for (const item of cat.items) {
    const text = buildTerabyteOfferMessage(item);
    const check = validateOfferBeforeDispatch({
      title: item.title,
      url: item.affiliateUrl,
      text
    });
    if (!check.valid) {
      failures.push({ productId: item.productId, title: item.title, reason: check.reason });
    }
    assert.ok(!/representante oficial/i.test(text), 'Não deve se passar por representante oficial (Regra 8.4)');
  }
  assert.deepEqual(failures, [], `Produtos reprovados no Quality Gate: ${JSON.stringify(failures)}`);
});

test('5. extractCanonicalId, upgradeToHdImage, processMessageText, rotação, busca e comando !terabyte', async () => {
  assert.equal(
    extractCanonicalId('https://www.terabyteshop.com.br/produto/40285/ssd-rise-mode?p=2043261&tag=precosterabyte'),
    'tera_40285'
  );
  assert.equal(
    extractTerabyteProductId('https://www.terabyteshop.com.br/produto/43977/placa-de-video'),
    '43977'
  );
  assert.equal(
    upgradeToHdImage('https://img.terabyteshop.com.br/produto/m/teste_123.jpg'),
    'https://img.terabyteshop.com.br/produto/g/teste_123.jpg'
  );
  assert.equal(
    upgradeTerabyteImageUrl('https://img.terabyteshop.com.br/produto/m/teste_123.jpg'),
    'https://img.terabyteshop.com.br/produto/g/teste_123.jpg'
  );

  // Espelhamento de mensagem de grupo contendo link Terabyte de terceiro
  const mirrored = await processMessageText(
    '🔥 Placa de Vídeo RTX em promoção!\nDe R$ 2.499,00 por R$ 1.899,00\nhttps://www.terabyteshop.com.br/produto/43977/placa-de-video-vinik-nvidia-geforce-g-210-1gb-ddr3-gpuvk2101gblp0h2?p=999999'
  );
  assert.ok(mirrored, 'Mensagem espelhada Terabyte deve ser processada');
  assert.ok(mirrored.includes('p=2043261'), 'Deve injetar p=2043261');
  assert.ok(mirrored.includes('tag=precosterabyte'), 'Deve injetar tag=precosterabyte');
  assert.ok(mirrored.includes('pl=116225'), 'Deve reaproveitar pl=116225 do catálogo');
  assert.ok(!mirrored.includes('999999'), 'Não pode sobrar código de terceiro');

  // Busca & rotação intercalada
  const searchRes = searchTerabyteCatalog('cadeira', 3);
  assert.ok(searchRes.length >= 1, 'Busca por "cadeira" deve retornar resultados');
  assert.ok(searchRes[0].url.includes('p=2043261'));

  const d1 = getSpecificTerabyteDeal();
  const d2 = getSpecificTerabyteDeal();
  assert.ok(d1 && d2);
  assert.notEqual(d1.category, d2.category, 'Rotação deve intercalar categorias diferentes');

  // Schedules & comando registrado
  const sched = loadSchedulesConfig(true);
  assert.ok(sched.rotation.catalogTurns.includes('terabyte'), 'catalogTurns deve incluir terabyte');
  assert.equal(sched.nightMode.enabled, true, 'Modo noturno deve estar ativo');
  assert.ok(sched.dailyCrons.terabyteRedemptionReminder, 'Deve conter cron de lembrete 60 dias Terabyte');
  assert.ok(sched.dailyCrons.shopeeCategories, 'Deve conter cron de vitrine de categorias Shopee');
  assert.ok(sched.dailyCrons.dailyOwnerReport, 'Deve conter cron de relatório diário');
  assert.ok(getCommand('!terabyte'), 'Comando !terabyte deve estar registrado');
  assert.ok(getCommand('!tera'), 'Alias !tera deve estar registrado');
});

test('6. 30 Categorias Shopee, filtro de desejo Pechinchou/Terabyte, Reels Terabyte e gancho Pichau', async () => {
  const { getAllShopeeCategories, findShopeeCategory, buildShopeeCategoryFooter, buildShopeeCategoriesShowcaseMessage } = require('../shopeeCategories');
  const { isLowDesireFillerProduct } = require('../pechinchouCrawler');
  const { isLowDesireHardware } = require('../terabyteCatalog');
  const { pickTopTerabyteHardwareDeals } = require('../terabyteReelsFactory');

  // 30 categorias Shopee do CSV
  const allCats = getAllShopeeCategories();
  assert.equal(allCats.length, 30, 'Deve carregar exatamente 30 categorias oficiais da Shopee');
  assert.ok(allCats.every((c) => /^https:\/\/s\.shopee\.com\.br\/[A-Za-z0-9]+$/.test(c.url)), 'Todos os 30 links devem ser s.shopee.com.br válidos');

  const audio = findShopeeCategory({ category: 'Audio' });
  assert.equal(audio.url, 'https://s.shopee.com.br/W94myQhCx');

  const inferred = findShopeeCategory({ title: 'Fone de Ouvido Bluetooth JBL Tune 520BT' });
  assert.equal(inferred.key, 'Audio');
  assert.ok(buildShopeeCategoryFooter({ title: 'Fone Bluetooth JBL' }).includes('https://s.shopee.com.br/W94myQhCx'));
  assert.ok(buildShopeeCategoriesShowcaseMessage({ full: true }).includes('Informática & PC'));

  // Filtro de desejo Pechinchou & Terabyte
  assert.equal(isLowDesireFillerProduct('Fita Dupla-face Fixa Forte 24mm Scotch 3m', 19.9, 10, false), true);
  assert.equal(isLowDesireFillerProduct('Jogo De Memória Marvel Homem-Aranha', 24.9, 15, false), true);
  assert.equal(isLowDesireFillerProduct('Air Fryer Mondial 4L Family Inox', 269.9, 25, false), false);

  assert.equal(isLowDesireHardware({ title: 'Fonte Dr. Office 200W Bivolt Manual Preto', price: 'R$ 49,90' }), true);
  assert.equal(isLowDesireHardware({ title: 'Placa de Vídeo Vinik NVIDIA GeForce G 210 1GB DDR3', price: 'R$ 137,99' }), true);
  assert.equal(isLowDesireHardware({ title: 'Cadeira Gamer SuperFrame Irish Reclinável 3D', price: 'R$ 849,99' }), false);

  // Reels Terabyte seleciona 3 itens qualificados de categorias distintas
  const top3 = pickTopTerabyteHardwareDeals(3);
  assert.equal(top3.length, 3);
  assert.equal(new Set(top3.map((d) => d.category)).size, 3);

  // Gancho Pichau: bloqueia enquanto AFFILIATE_PICHAU vazio; libera e injeta quando preenchido
  const blockedPichau = verifyAffiliateUrl('https://www.pichau.com.br/placa-de-video-rtx-4060', { AFFILIATE_PICHAU: '' });
  assert.equal(blockedPichau.ok, false);
  assert.equal(blockedPichau.reason, 'missing_affiliate_tag:pichau');

  const prevPichau = process.env.AFFILIATE_PICHAU;
  try {
    process.env.AFFILIATE_PICHAU = 'precosmart_pichau';
    const convertedPichau = await replaceAffiliateTags('https://www.pichau.com.br/placa-de-video-rtx-4060');
    assert.ok(convertedPichau.includes('utm_source=precosmart_pichau'));
    const okPichau = verifyAffiliateUrl(convertedPichau, { AFFILIATE_PICHAU: 'precosmart_pichau' });
    assert.equal(okPichau.ok, true);
  } finally {
    if (prevPichau === undefined) delete process.env.AFFILIATE_PICHAU;
    else process.env.AFFILIATE_PICHAU = prevPichau;
  }
});
