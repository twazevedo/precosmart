/**
 * @file growth_v2.test.js — Testes de !quero, Kit Terabyte 2×2, Cupons Awin, Selo MENOR PREÇO e Telegram Mirror
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');

const { searchMultiStoreOffers, formatInstantSearchReply, checkSearchCooldown } = require('../instantSearch');
const { generateTerabyteKitDeal, selectKitItems } = require('../kitBuilder');
const { getActiveAwinVouchers, buildVoucherBulletinMessage } = require('../voucherBulletin');
const { isTelegramMirrorConfigured, whatsappToTelegramHtml, mirrorToTelegram } = require('../telegramMirror');
const { standardizeWhatsAppImage, isFlashBugOffer } = require('../imageStandardizer');
const { validateOfferBeforeDispatch } = require('../offerValidator');
const { loadSchedulesConfig } = require('../configLoader');

test('1. !quero: busca multi-loja (Terabyte + Awin + fallbacks monetizados) e anti-spam por membro', async () => {
  const res = await searchMultiStoreOffers('cadeira gamer', { limit: 4, includeLiveApis: false });
  assert.ok(res.results.length >= 1, 'Deve encontrar ofertas reais para "cadeira gamer"');
  assert.ok(res.results.some((r) => r.store === 'TerabyteShop' && r.url.includes('p=2043261')));
  assert.ok(res.fallbackLinks.some((f) => f.url.includes('tag=precosmartapp-20')));
  assert.ok(res.fallbackLinks.some((f) => f.url.includes('matt_word=azs5603820')));

  const reply = formatInstantSearchReply(res);
  assert.ok(reply.includes('ACHADOS PREÇOSMART'));
  assert.ok(reply.includes('p=2043261'));

  // Cooldown protege contra spam de membro no grupo, mas libera dono
  const first = checkSearchCooldown('5511999990001', { isOwner: false, isGroup: false, userCooldownMs: 60000 });
  const second = checkSearchCooldown('5511999990001', { isOwner: false, isGroup: false, userCooldownMs: 60000 });
  const owner = checkSearchCooldown('5511999990001', { isOwner: true, isGroup: true, userCooldownMs: 60000 });
  assert.equal(first.allowed, true);
  assert.equal(second.allowed, false);
  assert.equal(owner.allowed, true);
});

test('2. Kit Upgrade / Setup Terabyte gera 4 peças válidas, mosaico 2×2 800×800 JPEG e passa no Quality Gate', async () => {
  const dummyTile = await sharp({
    create: { width: 300, height: 300, channels: 3, background: { r: 40, g: 120, b: 220 } }
  }).png().toBuffer();

  const kitDeal = await generateTerabyteKitDeal({
    presetKey: 'setup',
    skipNetwork: true,
    imageBuffers: [dummyTile, dummyTile, dummyTile, dummyTile]
  });

  assert.ok(kitDeal, 'Deve gerar kit setup da Terabyte');
  assert.equal(kitDeal.kit.items.length, 4, 'Setup deve conter 4 itens distintos');
  assert.ok(kitDeal.kit.totalPix > 500, 'Soma do kit deve ser coerente');
  assert.ok(Buffer.isBuffer(kitDeal.buffer));

  const meta = await sharp(kitDeal.buffer).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 800);
  assert.equal(meta.height, 800);

  // Todos os 4 links no texto devem ter p=2043261 e passar no Quality Gate
  const qCheck = validateOfferBeforeDispatch({
    title: kitDeal.title,
    text: kitDeal.text
  });
  assert.equal(qCheck.valid, true, `Kit deve passar no Quality Gate (motivo: ${qCheck.reason})`);

  const upgradeKit = selectKitItems('upgrade');
  assert.ok(upgradeKit && upgradeKit.items.length === 4);
});

test('3. Boletim de Cupons AWIN: filtra apenas cupons ativos com código real e awinaffid=3077915', () => {
  const vouchers = getActiveAwinVouchers({ now: new Date('2026-12-19T12:00:00Z'), limit: 8 });
  assert.ok(vouchers.length >= 1, 'Deve encontrar cupons ativos válidos no awinDealsData.json');
  for (const v of vouchers) {
    assert.ok(v.code && v.code.length >= 2, 'Todo cupom precisa ter código');
    assert.ok(v.url.includes('awinaffid=3077915'), 'Link do cupom deve conter awinaffid oficial');
    if (v.endsAt) {
      assert.ok(Date.parse(v.endsAt) > Date.parse('2026-12-19T12:00:00Z'), 'Não deve incluir cupom expirado');
    }
  }

  const bulletin = buildVoucherBulletinMessage({ now: new Date('2026-12-19T12:00:00Z'), limit: 6 });
  assert.ok(bulletin && bulletin.includes('BOLETIM DE CUPONS ATIVOS'));
});

test('4. Detector de Preço Bug / Selo 🚨 MENOR PREÇO na imagem 800×800', async () => {
  assert.equal(isFlashBugOffer({ discountPercent: 48 }), true);
  assert.equal(isFlashBugOffer({ discountPercent: 20, text: '📉 MENOR PREÇO HISTÓRICO!' }), true);
  assert.equal(isFlashBugOffer({ discountPercent: 20, isAllTimeLow: true }), true);
  assert.equal(isFlashBugOffer({ discountPercent: 20, text: 'Oferta normal' }), false);

  const sample = await sharp({
    create: { width: 600, height: 600, channels: 3, background: { r: 255, g: 255, b: 255 } }
  }).composite([{
    input: await sharp({ create: { width: 320, height: 320, channels: 3, background: { r: 20, g: 30, b: 50 } } }).png().toBuffer(),
    gravity: 'centre'
  }]).png().toBuffer();

  const outFlash = await standardizeWhatsAppImage(sample, { discountPercent: 52, isFlashBug: true, showBadge: true });
  const meta = await sharp(outFlash).metadata();
  assert.equal(meta.width, 800);
  assert.equal(meta.height, 800);

  // Canto superior esquerdo deve ter o selo vermelho 🚨 MENOR PREÇO (R dominante)
  const { data } = await sharp(outFlash).extract({ left: 60, top: 28, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0] > 150 && data[0] > data[1] + 60, `Selo vermelho MENOR PREÇO esperado no topo esquerdo, veio RGB(${data[0]},${data[1]},${data[2]})`);
});

test('5. Telegram Mirror: desativado sem token, converte WhatsApp Markdown -> HTML preservando URLs com underscore e schedules completos', async () => {
  assert.equal(isTelegramMirrorConfigured({ TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHANNEL_ID: '' }), false);
  assert.equal(isTelegramMirrorConfigured({ TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_CHANNEL_ID: '@precosmart' }), true);

  const skipped = await mirrorToTelegram({ text: 'Oferta teste', env: {} });
  assert.equal(skipped.skipped, true);

  const html = whatsappToTelegramHtml('🔥 *Oferta* _exclusiva_ de ~R$ 100~ com cupom `HYPERX10`\nhttps://example.com/a_b_c?matt_word=azs5603820');
  assert.ok(html.includes('<b>Oferta</b>'));
  assert.ok(html.includes('<i>exclusiva</i>'));
  assert.ok(html.includes('<s>R$ 100</s>'));
  assert.ok(html.includes('<code>HYPERX10</code>'));
  assert.ok(html.includes('matt_word=azs5603820'), 'Não deve corromper underscores dentro de URLs');

  const sched = loadSchedulesConfig(true);
  assert.ok(sched.dailyCrons.dailyMarketingPack);
  assert.ok(sched.dailyCrons.dailyVoucherBulletin);
  assert.ok(sched.dailyCrons.terabyteKitShowcase);
});
