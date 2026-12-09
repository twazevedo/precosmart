/**
 * @file shopee_api.test.js — Testes unitários do cliente oficial Shopee Affiliate Open API (GraphQL + SHA256)
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  buildAuthHeader,
  extractShopeeIds,
  isShopeeShortUrl,
  expandShopeeShortUrl,
  normalizeShopeeOriginUrl,
  isShopeeApiConfigured,
  generateShortLink,
  lookupShopeeItemByUrl,
  fetchExtraCommissionOffers,
  fetchTopCommissionShops,
  getNextLiveExtraCommissionDeal,
  fetchConversionReport,
  formatShopeeCommissionSummaryText
} = require('../shopeeApi');
const { validateOfferBeforeDispatch } = require('../offerValidator');
const { extractCanonicalId } = require('../mirror');
const { unpackRawStoreUrl } = require('../garimpeirosCrawler');
const { getAffiliateUrl } = require('../catalog');

const MOCK_ENV = {
  SHOPEE_APP_ID: '18361251220',
  SHOPEE_SECRET: 'TEST_SECRET_DO_NOT_USE_IN_PROD'
};

test('1. buildAuthHeader: gera assinatura SHA256 exata no formato oficial da Shopee', () => {
  const payload = '{"query":"{ test }"}';
  const ts = 1796000000;
  const header = buildAuthHeader('18361251220', 'MY_SECRET', payload, ts);
  const expectedSig = crypto
    .createHash('sha256')
    .update('18361251220' + ts + payload + 'MY_SECRET')
    .digest('hex');

  assert.equal(header, `SHA256 Credential=18361251220, Timestamp=${ts}, Signature=${expectedSig}`);
  assert.equal(isShopeeApiConfigured(MOCK_ENV), true);
  assert.equal(isShopeeApiConfigured({ SHOPEE_APP_ID: '', SHOPEE_SECRET: '' }), false);
});

test('2. normalizeShopeeOriginUrl: limpa tracking antigo e normaliza slugs -i.shop.item e /opaanlp/', () => {
  assert.equal(
    normalizeShopeeOriginUrl('https://shopee.com.br/Copo-Termico-Inox-i.1350045638.45963749827?extraParams=abc&uls_trackid=999'),
    'https://shopee.com.br/product/1350045638/45963749827'
  );
  assert.equal(
    normalizeShopeeOriginUrl('https://shopee.com.br/opaanlp/747725674/58212667008?mmp_pid=an_999'),
    'https://shopee.com.br/product/747725674/58212667008'
  );
});

test('3. generateShortLink: envia mutation GraphQL assinada e cacheia link curto nativo s.shopee.com.br', async () => {
  let calls = 0;
  const mockHttp = {
    async post(url, body, config) {
      calls++;
      assert.equal(url, 'https://open-api.affiliate.shopee.com.br/graphql');
      assert.ok(config.headers.Authorization.startsWith('SHA256 Credential=18361251220, Timestamp='));
      const parsed = JSON.parse(body);
      assert.equal(parsed.variables.url, 'https://shopee.com.br/product/111/222');
      assert.deepEqual(parsed.variables.subs, ['precosmart']);
      return {
        status: 200,
        data: { data: { generateShortLink: { shortLink: 'https://s.shopee.com.br/TestLink99' } } }
      };
    }
  };

  const link1 = await generateShortLink('https://shopee.com.br/Produto-Teste-i.111.222?uls_trackid=xyz', ['precosmart'], { env: MOCK_ENV, httpClient: mockHttp });
  const link2 = await generateShortLink('https://shopee.com.br/product/111/222', ['precosmart'], { env: MOCK_ENV, httpClient: mockHttp });

  assert.equal(link1, 'https://s.shopee.com.br/TestLink99');
  assert.equal(link2, 'https://s.shopee.com.br/TestLink99');
  assert.equal(calls, 1, 'Segunda chamada para o mesmo produto deve vir do cache LRU');
});

test('4. fetchExtraCommissionOffers & getNextLiveExtraCommissionDeal: filtra lixo/0 vendas e aprova no Quality Gate', async () => {
  const mockHttp = {
    async post(url, body) {
      const parsed = JSON.parse(body);
      if (parsed.query.includes('generateShortLink')) {
        return {
          status: 200,
          data: { data: { generateShortLink: { shortLink: 'https://s.shopee.com.br/ShortOk123' } } }
        };
      }
      return {
        status: 200,
        data: {
          data: {
            productOfferV2: {
              nodes: [
                // Deve ser REJEITADO (0 vendas, nota 0)
                {
                  itemId: 1001, shopId: 1, productName: 'Item Fantasma 0 Vendas',
                  priceMin: '89.90', priceDiscountRate: 0, commissionRate: '0.43',
                  sellerCommissionRate: '0.40', shopeeCommissionRate: '0.03',
                  sales: 0, ratingStar: '0', imageUrl: 'https://cf.shopee.com.br/file/a.jpg',
                  shopName: 'Fake', productLink: 'https://shopee.com.br/product/1/1001',
                  offerLink: 'https://s.shopee.com.br/Zero'
                },
                // Deve ser REJEITADO (comissão baixa 3% sem extra)
                {
                  itemId: 1002, shopId: 2, productName: 'Mouse Gamer Barato Sem Extra',
                  priceMin: '45.00', priceDiscountRate: 20, commissionRate: '0.03',
                  sellerCommissionRate: '0', shopeeCommissionRate: '0.03',
                  sales: 900, ratingStar: '4.9', imageUrl: 'https://cf.shopee.com.br/file/b.jpg',
                  shopName: 'LojaNormal', productLink: 'https://shopee.com.br/product/2/1002',
                  offerLink: 'https://s.shopee.com.br/NoExtra'
                },
                // Deve ser APROVADO (13% comissão, 6844 vendas, 4.9★, 68% OFF)
                {
                  itemId: 58217601055, shopId: 728389176,
                  productName: 'PARAFUSADEIRA FURADEIRA 25V NAKASAKI SEM FIO KIT COMPLETO COM MALETA',
                  priceMin: '95.99', priceDiscountRate: 68, commissionRate: '0.13',
                  sellerCommissionRate: '0.10', shopeeCommissionRate: '0.03',
                  commission: '12.48', sales: 6844, ratingStar: '4.9',
                  imageUrl: 'https://cf.shopee.com.br/file/ok.jpg',
                  shopName: 'MAQ TOOLS', productLink: 'https://shopee.com.br/product/728389176/58217601055',
                  offerLink: 'https://s.shopee.com.br/FallbackOffer'
                }
              ]
            }
          }
        }
      };
    }
  };

  const offers = await fetchExtraCommissionOffers({ env: MOCK_ENV, httpClient: mockHttp });
  assert.equal(offers.length, 1, 'Deve retornar apenas o item qualificado com Comissão Extra e vendas reais');
  assert.equal(offers[0].itemId, '58217601055');
  assert.ok(!offers[0].title.includes('PARAFUSADEIRA'), 'Título ALL-CAPS deve ser normalizado para Title Case');

  const deal = await getNextLiveExtraCommissionDeal({ env: MOCK_ENV, httpClient: mockHttp });
  assert.ok(deal, 'Deve gerar oferta ao vivo completa');
  assert.equal(deal.url, 'https://s.shopee.com.br/ShortOk123');
  assert.equal(deal.commissionPct, 13);
  assert.equal(deal.extraCommissionPct, 10);

  const gate = validateOfferBeforeDispatch(deal);
  assert.equal(gate.valid, true, `Oferta da Shopee API deve passar no Quality Gate (motivo: ${gate.reason})`);
});

test('5. fetchConversionReport: agrega corretamente pendentes, concluídas e canceladas', async () => {
  const mockHttp = {
    async post() {
      return {
        status: 200,
        data: {
          data: {
            conversionReport: {
              nodes: [
                {
                  conversionId: 1, purchaseTime: 1796500000, conversionStatus: 'PENDING',
                  totalCommission: '12.08', netCommission: '12.08',
                  orders: [{ orderId: 'ORD1', orderStatus: 'PENDING', items: [{ itemName: 'Copo Térmico', itemPrice: '49.98', qty: 2, itemTotalCommission: '8.00', itemShopeeCommissionRate: '3.00%', itemSellerCommissionRate: '5.00%' }] }]
                },
                {
                  conversionId: 2, purchaseTime: 1796400000, conversionStatus: 'COMPLETED',
                  totalCommission: '3.89', netCommission: '3.89',
                  orders: [{ orderId: 'ORD2', orderStatus: 'COMPLETED', items: [{ itemName: 'Tela Pet', itemPrice: '29.90', qty: 1, itemTotalCommission: '3.89', itemShopeeCommissionRate: '3.00%', itemSellerCommissionRate: '10.00%' }] }]
                },
                {
                  conversionId: 3, purchaseTime: 1796520000, conversionStatus: 'CANCELLED',
                  totalCommission: '0', netCommission: '0',
                  orders: [{ orderId: 'ORD3', orderStatus: 'CANCELLED', items: [] }]
                }
              ],
              pageInfo: { hasNextPage: false, scrollId: '' }
            }
          }
        }
      };
    }
  };

  const report = await fetchConversionReport({ days: 7, env: MOCK_ENV, httpClient: mockHttp });
  assert.equal(report.pendingCommission, 12.08);
  assert.equal(report.completedCommission, 3.89);
  assert.equal(report.cancelledCount, 1);
  assert.equal(report.orders.length, 3);
});

test('6. isShopeeShortUrl & expandShopeeShortUrl: expande encurtadores Shopee anti-vazamento e bloqueia redirects externos', async () => {
  assert.equal(isShopeeShortUrl('https://br.shp.ee/AbCdEf'), true);
  assert.equal(isShopeeShortUrl('https://shope.ee/9z8y7x'), true);
  assert.equal(isShopeeShortUrl('https://s.shopee.com.br/ThirdParty123'), true);
  assert.equal(isShopeeShortUrl('https://s.shopee.com.br/an_redir?origin_link=abc&affiliate_id=18361251220'), false);
  assert.equal(isShopeeShortUrl('https://shopee.com.br/product/123/456'), false);

  const mockHttp = {
    async get(url) {
      if (url === 'https://br.shp.ee/LeakTest') {
        return { status: 302, headers: { location: 'https://shopee.com.br/Copo-Inox-i.999888.777666?uls_trackid=concorrente' } };
      }
      if (url === 'https://br.shp.ee/EvilRedirect') {
        return { status: 302, headers: { location: 'https://evil.example.com/phish' } };
      }
      return { status: 200, headers: {} };
    }
  };

  const expanded = await expandShopeeShortUrl('https://br.shp.ee/LeakTest', { httpClient: mockHttp });
  assert.deepEqual(extractShopeeIds(expanded), { shopId: '999888', itemId: '777666' });

  const blocked = await expandShopeeShortUrl('https://br.shp.ee/EvilRedirect', { httpClient: mockHttp });
  assert.equal(blocked, 'https://br.shp.ee/EvilRedirect', 'Não deve seguir redirect para domínio fora da Shopee');
});

test('7. lookupShopeeItemByUrl: expande shortlink, busca metadados reais (productOfferV2) e gera shortLink nativo + copy', async () => {
  const mockHttp = {
    async get(url) {
      if (url === 'https://s.shopee.com.br/ThirdPartyXYZ') {
        return { status: 302, headers: { location: 'https://shopee.com.br/Air-Fryer-5L-i.555444.333222?uls_trackid=old' } };
      }
      return { status: 200, headers: {} };
    },
    async post(url, body) {
      const parsed = JSON.parse(body);
      if (parsed.query.includes('generateShortLink')) {
        assert.equal(parsed.variables.url, 'https://shopee.com.br/product/555444/333222');
        return {
          status: 200,
          data: { data: { generateShortLink: { shortLink: 'https://s.shopee.com.br/MeuLinkOficial' } } }
        };
      }
      assert.ok(parsed.query.includes('itemId: 333222'));
      return {
        status: 200,
        data: {
          data: {
            productOfferV2: {
              nodes: [{
                itemId: 333222,
                shopId: 555444,
                productName: 'FRITADEIRA AIR FRYER 5L INOX DIGITAL',
                priceMin: '249.90',
                priceMax: '279.90',
                priceDiscountRate: 35,
                commissionRate: '0.15',
                sellerCommissionRate: '0.12',
                shopeeCommissionRate: '0.03',
                commission: '37.49',
                sales: 1420,
                ratingStar: '4.9',
                imageUrl: 'https://cf.shopee.com.br/file/airfryer.jpg',
                shopName: 'Casa Premium Oficial',
                productLink: 'https://shopee.com.br/product/555444/333222',
                offerLink: 'https://s.shopee.com.br/Fallback'
              }]
            }
          }
        }
      };
    }
  };

  const result = await lookupShopeeItemByUrl('https://s.shopee.com.br/ThirdPartyXYZ', ['precosmart'], { env: MOCK_ENV, httpClient: mockHttp });
  assert.equal(result.enriched, true);
  assert.equal(result.shortLink, 'https://s.shopee.com.br/MeuLinkOficial');
  assert.equal(result.salePrice, 249.9);
  assert.equal(result.commissionPct, 15);
  assert.equal(result.extraCommissionPct, 12);
  assert.equal(result.estCommission, 37.49);
  assert.ok(result.formattedCopy.includes('https://s.shopee.com.br/MeuLinkOficial'));
});

test('8. fetchTopCommissionShops: filtra apenas lojas bem avaliadas (>=4.7) com comissão >= 8%', async () => {
  const mockHttp = {
    async post() {
      return {
        status: 200,
        data: {
          data: {
            shopOfferV2: {
              nodes: [
                { shopId: 10, shopName: 'Loja Nota Baixa', commissionRate: '0.15', ratingStar: '4.2', imageUrl: 'https://img/1.jpg', offerLink: 'https://s.shopee.com.br/L1', originalLink: 'https://shopee.com.br/shop/10' },
                { shopId: 20, shopName: 'Loja Comissao Baixa', commissionRate: '0.03', ratingStar: '4.9', imageUrl: 'https://img/2.jpg', offerLink: 'https://s.shopee.com.br/L2', originalLink: 'https://shopee.com.br/shop/20' },
                { shopId: 30, shopName: 'Loja Oficial Top', commissionRate: '0.12', ratingStar: '4.9', imageUrl: 'https://img/3.jpg', offerLink: 'https://s.shopee.com.br/L3', originalLink: 'https://shopee.com.br/shop/30' }
              ]
            }
          }
        }
      };
    }
  };

  const shops = await fetchTopCommissionShops({ env: MOCK_ENV, httpClient: mockHttp });
  assert.equal(shops.length, 1);
  assert.equal(shops[0].shopName, 'Loja Oficial Top');
  assert.equal(shops[0].commissionPct, 12);
});

test('9. formatShopeeCommissionSummaryText: gera resumo limpo para o comando /comissoes no WhatsApp', () => {
  const txt = formatShopeeCommissionSummaryText({
    periodDays: 7,
    completedCommission: 25.5,
    pendingCommission: 14.25,
    cancelledCount: 1,
    orders: [
      { orderId: 'O1', status: 'COMPLETED', totalCommission: 25.5, items: [{ name: 'Parafusadeira 25V Kit' }] },
      { orderId: 'O2', status: 'CANCELLED', totalCommission: 0, items: [{ name: 'Cancelado' }] }
    ]
  });
  assert.ok(txt.includes('RELATÓRIO SHOPEE AFILIADOS (7 dias)'));
  assert.ok(txt.includes('25,50'));
  assert.ok(txt.includes('14,25'));
  assert.ok(txt.includes('39,75'));
  assert.ok(txt.includes('Parafusadeira 25V Kit'));
  assert.ok(!txt.includes('Cancelado'), 'Pedidos cancelados não devem listar nos pedidos ativos');
});

test('10. Blindagem Shopee ponta-a-ponta: Quality Gate, extractCanonicalId (/opaanlp & an_redir), catalog e garimpeiros', () => {
  // Bloqueia encurtador bruto br.shp.ee / shope.ee sem conversão
  const resShpEe = validateOfferBeforeDispatch({
    text: '🛍️ *Copo Térmico*\n💥 Por apenas: *R$ 49,90*\n🔗 https://br.shp.ee/RawLeak123'
  });
  assert.equal(resShpEe.valid, false);
  assert.equal(resShpEe.reason, 'unconverted_shopee_shortlink');

  // Bloqueia parâmetro legado ?aff_id= que não atribui corretamente na Shopee
  const resLegacy = validateOfferBeforeDispatch({
    text: '🛍️ *Copo Térmico*\n💥 Por apenas: *R$ 49,90*\n🔗 https://shopee.com.br/product/123/456?aff_id=18361251220'
  });
  assert.equal(resLegacy.valid, false);
  assert.equal(resLegacy.reason, 'missing_affiliate_tag:shopee');

  // Aprova link an_redir oficial com affiliate_id correto
  const resAnRedir = validateOfferBeforeDispatch({
    text: '🛍️ *Copo Térmico*\n💥 Por apenas: *R$ 49,90*\n🔗 https://s.shopee.com.br/an_redir?origin_link=https%3A%2F%2Fshopee.com.br%2Fproduct%2F123%2F456&affiliate_id=18361251220&sub_id=precosmart'
  });
  assert.equal(resAnRedir.valid, true);

  // extractCanonicalId reconhece /opaanlp/ e an_redir?origin_link=
  assert.equal(extractCanonicalId('https://shopee.com.br/opaanlp/747725674/58212667008'), 'shp_58212667008');
  assert.equal(
    extractCanonicalId('https://s.shopee.com.br/an_redir?origin_link=https%3A%2F%2Fshopee.com.br%2Fproduct%2F123%2F987654321&affiliate_id=18361251220'),
    'shp_987654321'
  );

  // catalog.getAffiliateUrl('Shopee', ...) gera an_redir oficial
  const catUrl = getAffiliateUrl('Shopee', 'Air Fryer');
  assert.ok(catUrl.startsWith('https://s.shopee.com.br/an_redir?origin_link='));
  assert.ok(catUrl.includes('affiliate_id=18361251220'));

  // garimpeirosCrawler.unpackRawStoreUrl desempacota origin_link da Shopee
  const unpacked = unpackRawStoreUrl('https://s.shopee.com.br/an_redir?origin_link=https%3A%2F%2Fshopee.com.br%2Fproduct%2F11%2F22&affiliate_id=999');
  assert.equal(unpacked, 'https://shopee.com.br/product/11/22');
});
