/**
 * @file shopee_api.test.js — Testes unitários do cliente oficial Shopee Affiliate Open API (GraphQL + SHA256)
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  buildAuthHeader,
  normalizeShopeeOriginUrl,
  isShopeeApiConfigured,
  generateShortLink,
  fetchExtraCommissionOffers,
  getNextLiveExtraCommissionDeal,
  fetchConversionReport
} = require('../shopeeApi');
const { validateOfferBeforeDispatch } = require('../offerValidator');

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
