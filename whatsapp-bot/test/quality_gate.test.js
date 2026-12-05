/**
 * @file quality_gate.test.js — Testes do Portão de Qualidade, Sanitização de Títulos,
 * Filtro Anti-Estrangeiros, Coletor ML com Retry e Rotação Ponderada por Comissão.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { cleanProductTitle, isForeignOrIncompatibleProduct } = require('../textSanitizer');
const { validateOfferBeforeDispatch } = require('../offerValidator');
const { getBrandCommissionWeight } = require('../awinCatalog');
const { fetchHtmlWithRetry } = require('../pechinchouCrawler');
const { loadSchedulesConfig } = require('../configLoader');

test('1. cleanProductTitle: normaliza ALL-CAPS preservando siglas e remove spam SEO repetido', () => {
  const allCaps = cleanProductTitle('AMEND EXPERTISE SHAMPOO RECONSTRUTOR COMPLETE REPAIR 1 LITRO');
  assert.equal(allCaps, 'Amend Expertise Shampoo Reconstrutor Complete Repair 1 Litro');

  const acronyms = cleanProductTitle('SMART TV LG 4K QLED 55 POL USB-C HDMI 5G JBL');
  assert.ok(acronyms.includes('TV') && acronyms.includes('4K') && acronyms.includes('QLED') && acronyms.includes('USB-C') && acronyms.includes('JBL'));

  const seoSpam = cleanProductTitle('【Envio Já】 🔥 Torneira Cozinha Gourmet Inox 304 com Spray Flexível Torneira Com Dupla Função Preto');
  assert.ok(!seoSpam.includes('Envio Já'), 'Deve remover colchetes SEO');
  assert.ok(!seoSpam.includes('🔥'), 'Deve remover emojis do título');
  const matches = seoSpam.toLowerCase().match(/torneira/g) || [];
  assert.equal(matches.length, 1, 'Não deve repetir palavra-chave Torneira no título');

  const longTitle = cleanProductTitle('Fone de Ouvido Sem Fio Bluetooth Cancelamento de Ruído Ativo Bateria 40 Horas com Estojo Carregador Rápido para Celular e Computador', { maxLength: 80 });
  assert.ok(longTitle.length <= 80, 'Deve respeitar limite máximo de caracteres');
  assert.ok(!/\b(de|da|do|com|para|em|e)$/i.test(longTitle), 'Não deve terminar com preposição pendurada');
});

test('2. isForeignOrIncompatibleProduct: bloqueia itens estrangeiros/QWERTZ e aceita PT-BR legítimos', () => {
  assert.equal(isForeignOrIncompatibleProduct('GamingKit Mechanische Tastatur QWERTZ Beleuchtet Schwarz'), true);
  assert.equal(isForeignOrIncompatibleProduct('Teclado Gamer Layout AZERTY EU Plug'), true);
  assert.equal(isForeignOrIncompatibleProduct('Teclado Inalámbrico Envío Gratis'), true);
  assert.equal(isForeignOrIncompatibleProduct('无线蓝牙耳机 5.3'), true);

  // Produtos brasileiros legítimos (incluindo termos de moda/perfumaria como Eau de Parfum) DEVEM passar
  assert.equal(isForeignOrIncompatibleProduct('Perfume Feminino Lily Eau de Parfum 75ml O Boticário'), false);
  assert.equal(isForeignOrIncompatibleProduct('Teclado Mecânico Gamer Redragon ABNT2 RGB Switch Brown'), false);
  assert.equal(isForeignOrIncompatibleProduct('Copo Térmico Stanley Quencher 1,18L Original'), false);
});

test('3. validateOfferBeforeDispatch: aprova ofertas válidas e bloqueia defeitos/sem afiliado/desconto falso', () => {
  // Oferta Mercado Livre válida com matt_word + matt_tool corretos
  const okML = validateOfferBeforeDispatch({
    title: 'Protetor Solar Facial Principia PS-01 FPS 60 40ml',
    text: '🔥 *Protetor Solar Facial Principia PS-01 FPS 60 40ml*\n📉 De: ~R$ 59,90~\n💥 Por apenas: *R$ 44,90*\n👉 https://www.mercadolivre.com.br/up/MLBU5591491252?matt_word=azs5603820&matt_tool=12773754'
  });
  assert.equal(okML.valid, true, `Oferta ML válida deveria passar (motivo: ${okML.reason})`);

  // Oferta Amazon válida
  const okAmz = validateOfferBeforeDispatch({
    title: 'Kindle 11ª Geração 16GB',
    text: '🔥 *Kindle 11ª Geração 16GB*\n💥 Por apenas: *R$ 499,00*\n👉 https://www.amazon.com.br/dp/B09SWTXTNV?tag=precosmartapp-20'
  });
  assert.equal(okAmz.valid, true);

  // Oferta Shopee válida
  const okShp = validateOfferBeforeDispatch({
    title: 'Copo Térmico Inox 1200ml',
    text: '🛍️ *Copo Térmico Inox 1200ml*\n💥 Por apenas: *R$ 49,98*\n👉 https://s.shopee.com.br/an_redir?origin_link=https%3A%2F%2Fshopee.com.br%2Fproduct%2F1350045638%2F45963749827&affiliate_id=18361251220&sub_id=precosmart'
  });
  assert.equal(okShp.valid, true);

  // BLOQUEIA: preço R$ 0,00
  const zeroPrice = validateOfferBeforeDispatch({
    title: 'Produto Teste',
    text: '🔥 *Produto Teste*\n💥 Por apenas: *R$ 0,00*\n👉 https://is.gd/abc123'
  });
  assert.equal(zeroPrice.valid, false);
  assert.equal(zeroPrice.reason, 'invalid_price_zero');

  // BLOQUEIA: desconto falso (preço atual >= preço original)
  const fakeDiscount = validateOfferBeforeDispatch({
    title: 'Tênis Nike',
    text: '🔥 *Tênis Nike*\n📉 De: ~R$ 299,90~\n💥 Por apenas: *R$ 349,90*\n👉 https://is.gd/abc123'
  });
  assert.equal(fakeDiscount.valid, false);
  assert.equal(fakeDiscount.reason, 'fake_discount_price_gte_original');

  // BLOQUEIA: link do Mercado Livre sem matt_word/matt_tool oficiais
  const missingMlAff = validateOfferBeforeDispatch({
    title: 'Mouse Gamer',
    text: '🔥 *Mouse Gamer*\n💥 Por apenas: *R$ 99,00*\n👉 https://www.mercadolivre.com.br/up/MLBU4500151436?matt_tool=38524122'
  });
  assert.equal(missingMlAff.valid, false);
  assert.equal(missingMlAff.reason, 'missing_affiliate_tag:mercadolivre');

  // BLOQUEIA: link Amazon sem tag oficial
  const missingAmzAff = validateOfferBeforeDispatch({
    title: 'Echo Dot 5',
    text: '🔥 *Echo Dot 5*\n💥 Por apenas: *R$ 299,00*\n👉 https://www.amazon.com.br/dp/B09B8VGCR8'
  });
  assert.equal(missingAmzAff.valid, false);
  assert.equal(missingAmzAff.reason, 'missing_affiliate_tag:amazon');

  // BLOQUEIA: produto estrangeiro QWERTZ
  const foreignDeal = validateOfferBeforeDispatch({
    title: 'GamingKit Tastatur QWERTZ',
    text: '🔥 *GamingKit Tastatur QWERTZ*\n💥 Por apenas: *R$ 199,00*\n👉 https://is.gd/abc123'
  });
  assert.equal(foreignDeal.valid, false);
  assert.equal(foreignDeal.reason, 'foreign_or_incompatible_product');

  // BLOQUEIA: artefato quebrado undefined / BRL bruto
  const brokenArt = validateOfferBeforeDispatch({
    title: 'Produto',
    text: '🔥 *Produto* por BRL169.90 agora na loja!\n👉 https://is.gd/abc123'
  });
  assert.equal(brokenArt.valid, false);
  assert.equal(brokenArt.reason, 'unformatted_brl_currency');
});

test('4. Rotação ponderada por comissão prioriza marcas de maior retorno (ML/Amazon/Fossil/Ninja > KaBuM/LG)', () => {
  assert.ok(getBrandCommissionWeight('ml') > getBrandCommissionWeight('kabum'));
  assert.ok(getBrandCommissionWeight('amazon') > getBrandCommissionWeight('lg'));
  assert.ok(getBrandCommissionWeight('fossil') > getBrandCommissionWeight('cea'));
  assert.ok(getBrandCommissionWeight('ninja') > getBrandCommissionWeight('lg'));
  assert.ok(getBrandCommissionWeight('nike') > getBrandCommissionWeight('havaianas'));

  const sched = loadSchedulesConfig();
  assert.ok(sched.rotation.catalogTurns.includes('ml'), 'catalogTurns deve incluir Mercado Livre');
  assert.ok(sched.rotation.catalogTurns.includes('amazon'), 'catalogTurns deve incluir Amazon');
});

test('5. Coletor Pechinchou expõe fetchHtmlWithRetry para resiliência contra timeout do ML', () => {
  assert.equal(typeof fetchHtmlWithRetry, 'function');
});
