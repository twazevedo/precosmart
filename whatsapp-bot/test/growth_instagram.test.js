/**
 * @file growth_instagram.test.js — Testes unitários do crescimento orgânico no grupo
 * (enquete nativa, convite VIP próprio não-bloqueado) e do gerador de Pack Instagram.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { isCompetitorUrl } = require('../mirror');
const { buildWelcomeMessage, buildGroupInviteMessage, buildDailyEngagementPoll } = require('../formatter');
const { validateOfferBeforeDispatch } = require('../offerValidator');
const { generateDailyInstagramPack, buildInstagramCaptionsText, wrapLines, escXml } = require('../instagramPack');

test('1. allowOwnInvite no Quality Gate: permite o link oficial do próprio Grupo VIP e bloqueia concorrentes', () => {
  const rivalInvite = 'https://chat.whatsapp.com/GrupoConcorrente999999';
  const telegramRival = 'https://t.me/ofertasconcorrente';

  // mirror.isCompetitorUrl segue 100% rigoroso em espelhamento
  assert.equal(isCompetitorUrl(rivalInvite), true, 'Grupo de WhatsApp concorrente deve continuar bloqueado');
  assert.equal(isCompetitorUrl(telegramRival), true, 'Canal Telegram concorrente deve continuar bloqueado');

  // Quality Gate aprova convite/boas-vindas próprios com allowOwnInvite=true
  const ownInviteGate = validateOfferBeforeDispatch({
    text: buildGroupInviteMessage(),
    skipQualityGate: true,
    allowOwnInvite: true
  });
  assert.equal(ownInviteGate.valid, true, 'Convite próprio com allowOwnInvite=true deve ser aprovado');

  const ownWelcomeGate = validateOfferBeforeDispatch({
    text: buildWelcomeMessage(),
    skipQualityGate: true,
    allowOwnInvite: true
  });
  assert.equal(ownWelcomeGate.valid, true, 'Boas-vindas próprias com allowOwnInvite=true devem ser aprovadas');

  // Mesmo com allowOwnInvite=true, qualquer grupo CONCORRENTE continua bloqueado!
  const rivalWithFlag = validateOfferBeforeDispatch({
    text: `Confira: ${rivalInvite}`,
    skipQualityGate: true,
    allowOwnInvite: true
  });
  assert.equal(rivalWithFlag.valid, false);
  assert.equal(rivalWithFlag.reason, 'competitor_url');
});

test('2. buildDailyEngagementPoll: gera estrutura válida de enquete interativa Baileys', () => {
  const poll = buildDailyEngagementPoll();
  assert.ok(poll.name && poll.name.length >= 10);
  assert.ok(Array.isArray(poll.values) && poll.values.length === 4);
  assert.equal(poll.selectableCount, 1);
});

test('3. instagramPack helpers: escXml e wrapLines protegem SVG contra caracteres especiais e estouro de largura', () => {
  assert.equal(escXml('A & B <C> "D"'), 'A &amp; B &lt;C&gt; &quot;D&quot;');
  const lines = wrapLines('Cafeteira Elétrica Programável Inox 1,5L Jarra de Vidro Preto 110V', 28, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[0].length <= 28);
  assert.ok(lines[1].length <= 28);
});

test('4. generateDailyInstagramPack: gera Stories 1080x1920, Carrossel 1080x1350 e legenda/Direct sem falhas', async () => {
  const tmpDir = path.join(os.tmpdir(), `precosmart_insta_test_${Date.now()}`);
  const sampleDeals = [
    { storeKey: 'shopee', storeName: 'Shopee Oficial', title: 'Creatina Pura 300g Dark Lab', salePrice: 39.90, origPrice: 75.28, discPct: 47, url: 'https://s.shopee.com.br/Mock1', imageUrl: '' },
    { storeKey: 'amazon', storeName: 'Amazon Brasil', title: 'Café em Cápsulas Nespresso 10un', salePrice: 16.90, origPrice: 29.90, discPct: 43, url: 'https://www.amazon.com.br/dp/B0D8CHF1N3?tag=precosmartapp-20', imageUrl: '' },
    { storeKey: 'ml', storeName: 'Mercado Livre', title: 'Suporte Notebook Alumínio 360', salePrice: 49.90, origPrice: 89.90, discPct: 44, url: 'https://www.mercadolivre.com.br/p/MLB75792189?matt_word=azs5603820&matt_tool=12773754', imageUrl: '' },
    { storeKey: 'shopee', storeName: 'Shopee Oficial', title: 'Copo Térmico Inox 1200ml', salePrice: 44.90, origPrice: 89.90, discPct: 50, url: 'https://s.shopee.com.br/Mock2', imageUrl: '' }
  ];

  try {
    const pack = await generateDailyInstagramPack({
      deals: sampleDeals,
      outputRoot: tmpDir,
      skipVideo: true
    });
    assert.equal(pack.ok, true);
    assert.equal(pack.storyFiles.length, 4);
    assert.equal(pack.carouselFiles.length, 6);
    assert.ok(fs.existsSync(pack.storyFiles[0]));
    assert.ok(fs.existsSync(pack.carouselFiles[0]));
    assert.ok(fs.existsSync(pack.carouselFiles[5]));
    assert.ok(fs.existsSync(pack.captionsFile));

    const copy = buildInstagramCaptionsText(sampleDeals);
    assert.ok(copy.caption.includes('QUERO'));
    assert.ok(copy.directReply.includes('Lo3ONNfAXVh5cEe2Pg6gM7'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
