/**
 * @file image_standardizer.test.js — Testes do Padronizador Visual 800×800 (1:1)
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');

const {
  standardizeWhatsAppImage,
  isValidImageBuffer,
  getStandardImageConfig,
  analyzeBorderBackground,
  extractDiscountFromText
} = require('../imageStandardizer');

async function makeWhiteCatalogPng(width, height, boxW, boxH) {
  const box = await sharp({
    create: { width: boxW, height: boxH, channels: 4, background: { r: 220, g: 40, b: 30, alpha: 1 } }
  }).png().toBuffer();

  return await sharp({
    create: { width, height, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } }
  })
    .composite([{ input: box, gravity: 'centre' }])
    .png()
    .toBuffer();
}

async function makeStudioGrayPng(width, height) {
  const box = await sharp({
    create: { width: Math.floor(width * 0.5), height: Math.floor(height * 0.5), channels: 3, background: { r: 30, g: 45, b: 90 } }
  }).png().toBuffer();

  return await sharp({
    create: { width, height, channels: 3, background: { r: 245, g: 245, b: 245 } }
  })
    .composite([{ input: box, gravity: 'centre' }])
    .png()
    .toBuffer();
}

async function makeDarkPhotoJpg(width, height) {
  const accent = await sharp({
    create: { width: Math.floor(width * 0.6), height: Math.floor(height * 0.6), channels: 3, background: { r: 255, g: 120, b: 0 } }
  }).png().toBuffer();

  return await sharp({
    create: { width, height, channels: 3, background: { r: 18, g: 24, b: 42 } }
  })
    .composite([{ input: accent, gravity: 'centre' }])
    .jpeg({ quality: 90 })
    .toBuffer();
}

test('1. Padroniza fotos de formatos muito diferentes (vertical, horizontal, miniatura, PNG transparente) para exatamente 800×800 JPEG', async () => {
  const wide = await makeWhiteCatalogPng(1200, 500, 700, 260);
  const tall = await makeWhiteCatalogPng(450, 1100, 250, 700);
  const small = await makeWhiteCatalogPng(220, 220, 140, 140);
  const transparent = await sharp({
    create: { width: 600, height: 400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
  })
    .composite([{
      input: await sharp({
        create: { width: 320, height: 220, channels: 4, background: { r: 30, g: 150, b: 240, alpha: 1 } }
      }).png().toBuffer(),
      gravity: 'centre'
    }])
    .png()
    .toBuffer();

  for (const [label, buf] of [['wide', wide], ['tall', tall], ['small', small], ['transparent', transparent]]) {
    const out = await standardizeWhatsAppImage(buf);
    assert.ok(Buffer.isBuffer(out), `${label} deve retornar Buffer`);
    assert.equal(isValidImageBuffer(out), true);
    const meta = await sharp(out).metadata();
    assert.equal(meta.format, 'jpeg', `${label} deve sair em JPEG`);
    assert.equal(meta.width, 800, `${label} deve ter largura 800`);
    assert.equal(meta.height, 800, `${label} deve ter altura 800`);
  }
});

test('2. Detecta fundo cinza-claro de estúdio (ex.: Nike #F5F5F5) e mantém borda sem emenda', async () => {
  const nikeLike = await makeStudioGrayPng(900, 600);
  const analysis = await analyzeBorderBackground(nikeLike);
  assert.equal(analysis.isLightCatalog, true);
  assert.ok(analysis.background.r >= 240 && analysis.background.r <= 248);

  const out = await standardizeWhatsAppImage(nikeLike);
  const meta = await sharp(out).metadata();
  assert.equal(meta.width, 800);
  assert.equal(meta.height, 800);

  // Canto superior esquerdo deve manter cinza suave próximo ao original (sem borda branca destoante)
  const { data } = await sharp(out).extract({ left: 2, top: 2, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0] >= 238 && data[0] <= 250, `Canto deveria manter tom estúdio suave, veio R=${data[0]}`);
});

test('3. Fotos escuras/lifestyle: retangular usa blur backdrop 800×800 e quase-quadrada preenche 800×800', async () => {
  const wideDark = await makeDarkPhotoJpg(1280, 720);
  const nearSquareDark = await makeDarkPhotoJpg(900, 840);

  const a1 = await analyzeBorderBackground(wideDark);
  assert.equal(a1.isLightCatalog, false);

  for (const buf of [wideDark, nearSquareDark]) {
    const out = await standardizeWhatsAppImage(buf);
    const meta = await sharp(out).metadata();
    assert.equal(meta.width, 800);
    assert.equal(meta.height, 800);
    assert.equal(meta.format, 'jpeg');

    // Canto NÃO deve ser branco puro (não coloca barras brancas feias em foto escura)
    const { data } = await sharp(out).extract({ left: 4, top: 4, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[0] < 120, `Foto escura não deve gerar borda branca, veio R=${data[0]}`);
  }
});

test('4. Rejeita buffers inválidos, ícones minúsculos (< 80px) e banners extremos (> 6:1)', async () => {
  assert.equal(await standardizeWhatsAppImage(Buffer.from('<html>blocked</html>')), null);

  const tinyIcon = await sharp({
    create: { width: 48, height: 48, channels: 3, background: { r: 255, g: 0, b: 0 } }
  }).png().toBuffer();
  assert.equal(await standardizeWhatsAppImage(tinyIcon), null);

  const extremeBanner = await sharp({
    create: { width: 728, height: 90, channels: 3, background: { r: 20, g: 20, b: 20 } }
  }).png().toBuffer();
  assert.equal(await standardizeWhatsAppImage(extremeBanner), null);
});

test('5. Respeita configuração customizada via env (WA_IMAGE_SIZE / WA_IMAGE_PADDING / WA_IMAGE_BADGE)', async () => {
  const cfg = getStandardImageConfig({ WA_IMAGE_SIZE: '1000', WA_IMAGE_PADDING: '40', WA_IMAGE_QUALITY: '90', WA_IMAGE_BADGE: 'false' });
  assert.deepEqual(cfg, { size: 1000, padding: 40, quality: 90, showBadge: false });

  const sample = await makeWhiteCatalogPng(500, 700, 300, 400);
  const out = await standardizeWhatsAppImage(sample, { env: { WA_IMAGE_SIZE: '1000', WA_IMAGE_PADDING: '40' } });
  const meta = await sharp(out).metadata();
  assert.equal(meta.width, 1000);
  assert.equal(meta.height, 1000);
});

test('6. Selo automático -XX% OFF + marca d\'água PreçoSmart e extração de desconto do texto', async () => {
  assert.equal(extractDiscountFromText('📉 De ~R$ 100~ → 🔥 *POR R$ 65* *(-35% OFF)*'), 35);
  assert.equal(extractDiscountFromText('🚨 METADE DO PREÇO (52% OFF)!'), 52);
  assert.equal(extractDiscountFromText('Sem desconto informado'), null);

  const sample = await makeWhiteCatalogPng(600, 600, 320, 320);
  const withBadge = await standardizeWhatsAppImage(sample, { discountPercent: 42, showBadge: true });
  const withoutBadge = await standardizeWhatsAppImage(sample, { discountPercent: 42, showBadge: false });

  const meta = await sharp(withBadge).metadata();
  assert.equal(meta.width, 800);
  assert.equal(meta.height, 800);
  assert.notEqual(withBadge.compare(withoutBadge), 0, 'Imagem com selo % OFF + marca deve diferir da versão limpa');

  // Ponto dentro do selo laranja/vermelho no canto superior direito deve estar colorido (R bem maior que B)
  const { data } = await sharp(withBadge).extract({ left: 700, top: 26, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0] > 180 && data[0] > data[2] + 80, `Selo % OFF esperado no topo direito, veio RGB(${data[0]},${data[1]},${data[2]})`);
});
