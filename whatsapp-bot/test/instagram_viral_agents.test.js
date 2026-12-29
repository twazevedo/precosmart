'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');

const {
  INSTAGRAM_VIRAL_AGENTS,
  scoreDealVirality,
  buildDynamicViralHashtags,
  runInstagramViralPipeline,
  buildViralAgentsStatusReport
} = require('../instagramViralAgents');
const { renderInstagramPromoCard, CARD_W, CARD_H } = require('../instagramCardRenderer');

function makeTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-viral-'));
  return {
    dir,
    memoryPath: path.join(dir, 'learning_memory.json'),
    statePath: path.join(dir, 'instagram_viral_agents_state.json')
  };
}

test('1. Registro completo dos 10 Agentes de Crescimento Viral no Instagram', () => {
  assert.equal(INSTAGRAM_VIRAL_AGENTS.length, 10);
  const ids = new Set(INSTAGRAM_VIRAL_AGENTS.map((a) => a.id));
  assert.equal(ids.size, 10);
});

test('2. Agentes 01 & 02 (Radar Viral + Quedas Reais) priorizam queda forte em produto viral', () => {
  const weak = scoreDealVirality({
    title: 'Parafuso genérico 10mm',
    store: 'Loja X',
    price: 'R$ 9,90',
    oldPrice: 'R$ 10,50'
  });
  const viral = scoreDealVirality({
    title: 'Creatina Monohidratada Pura 300g Dark Lab',
    store: 'Shopee Oficial (API)',
    price: 'R$ 39,90',
    oldPrice: 'R$ 75,28',
    sales: 450,
    rating: 4.9
  });
  assert.ok(viral.viralScore > weak.viralScore + 30);
  assert.equal(viral.matchedNiche, 'fitness');
  assert.equal(viral.store, 'Shopee Oficial');
  assert.equal(viral.discountPercent, 47);
});

test('3. Agente 07 (SEO & Hashtags) gera tags dinâmicas por nicho/marca mantendo #publi #afiliado', () => {
  const tags = buildDynamicViralHashtags({
    title: 'Headset Gamer Sem Fio Bluetooth RGB',
    store: 'KaBuM (API)'
  });
  assert.ok(tags.includes('#techbrasil') || tags.includes('#setupgamer'));
  assert.ok(tags.includes('#kabum'));
  assert.ok(tags.includes('#publi'));
  assert.ok(tags.includes('#afiliado'));
  assert.ok(tags.length <= 10);
});

test('4. Agente 04 (Card Studio 4:5) renderiza JPEG baseline sRGB 800×1000 válido', async () => {
  const fakeProduct = await sharp({
    create: { width: 600, height: 600, channels: 3, background: { r: 245, g: 245, b: 245 } }
  })
    .jpeg({ quality: 85 })
    .toBuffer();

  const res = await renderInstagramPromoCard(
    {
      title: 'Creatina Monohidratada Pura 300g Dark Lab',
      store: 'Shopee Oficial (API)',
      price: 'R$ 39,90',
      oldPrice: 'R$ 75,28',
      discountPercent: 47,
      viralScore: 92
    },
    { productBuffer: fakeProduct, siteDisplay: 'precosmart.pages.dev' }
  );

  assert.equal(res.ok, true);
  assert.equal(res.width, CARD_W);
  assert.equal(res.height, CARD_H);
  assert.ok(res.bytes > 10000);
  const meta = await sharp(res.buffer).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, CARD_W);
  assert.equal(meta.height, CARD_H);
  assert.equal(res.storeLabel, 'SHOPEE OFICIAL');
});

test('5. Pipeline completo dos 10 agentes escolhe o item mais viral, renderiza card, faz upload HTTPS e registra memória', async () => {
  const { memoryPath, statePath } = makeTempPaths();
  const fakeProduct = await sharp({
    create: { width: 500, height: 500, channels: 3, background: { r: 230, g: 235, b: 245 } }
  })
    .jpeg({ quality: 85 })
    .toBuffer();

  let receivedPayload = null;
  const result = await runInstagramViralPipeline({
    source: 'CRON_INSTAGRAM_20h30',
    candidates: [
      {
        title: 'Cabo USB Simples',
        store: 'Amazon',
        price: 'R$ 15,00',
        oldPrice: 'R$ 16,00',
        imageUrl: 'https://example.com/cabo.jpg',
        url: 'https://amazon.com.br/dp/111?tag=precosmartapp-20'
      },
      {
        title: 'Air Fryer Mondial 4L Preta',
        store: 'Shopee Oficial (API)',
        price: 'R$ 219,90',
        oldPrice: 'R$ 399,90',
        sales: 320,
        rating: 4.9,
        imageUrl: 'https://example.com/airfryer.jpg',
        url: 'https://s.shopee.com.br/abc'
      }
    ],
    webhookUrl: 'https://hook.us2.make.com/fake-test-only',
    memoryPath,
    statePath,
    cardRenderer: (deal, opts) => renderInstagramPromoCard(deal, { ...opts, productBuffer: fakeProduct }),
    cardUploader: async () => ({ ok: true, url: 'https://files.catbox.moe/testcard.jpg', host: 'catbox.moe' }),
    webhookSender: async (_url, payload) => {
      receivedPayload = payload;
      return { status: 200, data: 'Accepted' };
    },
    now: new Date('2026-12-28T23:30:00Z')
  });

  assert.equal(result.ok, true);
  assert.equal(result.store, 'Shopee Oficial');
  assert.match(result.title, /Air Fryer/i);
  assert.equal(result.imageUrl, 'https://files.catbox.moe/testcard.jpg');
  assert.equal(result.imageMode, 'studio_card_4x5_catbox.moe');
  assert.equal(receivedPayload.agentsActive, 10);
  assert.doesNotMatch(receivedPayload.caption, /\bAPI\b|\(API\)/i);
  assert.match(receivedPayload.caption, /#achadinhoscasa/);
  assert.match(receivedPayload.caption, /#publi/);

  const report = buildViralAgentsStatusReport(statePath);
  assert.match(report, /10 AGENTES DE CRESCIMENTO VIRAL/);
  assert.match(report, /Ciclos concluídos: \*1\*/);
});

test('6. Fallback Tipo A: se upload HTTPS falhar, publica com a foto oficial do produto sem travar', async () => {
  const { memoryPath, statePath } = makeTempPaths();
  let sentUrl = null;
  const result = await runInstagramViralPipeline({
    source: 'CRON_INSTAGRAM_10h30',
    candidates: [
      {
        title: 'Tênis Nike Revolution 7',
        store: 'Nike Brasil',
        price: 'R$ 249,90',
        oldPrice: 'R$ 399,90',
        imageUrl: 'https://example.com/nike.jpg'
      }
    ],
    webhookUrl: 'https://hook.us2.make.com/fake-test-only',
    memoryPath,
    statePath,
    cardRenderer: async () => ({ ok: true, buffer: Buffer.alloc(4096, 1), width: 1080, height: 1350, bytes: 4096 }),
    cardUploader: async () => ({ ok: false, reason: 'network_timeout' }),
    webhookSender: async (_url, payload) => {
      sentUrl = payload.imageUrl;
      return { status: 200 };
    },
    now: new Date('2026-12-28T13:30:00Z')
  });

  assert.equal(result.ok, true);
  assert.equal(sentUrl, 'https://example.com/nike.jpg');
  assert.equal(result.imageMode, 'raw_verified_photo');
});

test('7. Bloqueia 100% repetição de produto já postado no learning_memory.json ou recentProductKeys', async () => {
  const { memoryPath, statePath } = makeTempPaths();
  // Simula 1º post da Creatina
  const r1 = await runInstagramViralPipeline({
    source: 'CRON_INSTAGRAM_10h30',
    candidates: [
      {
        title: 'Creatina Monohidratada Pura 300g Dark Lab - 100% Pura',
        store: 'Shopee Oficial',
        price: 'R$ 39,90',
        oldPrice: 'R$ 75,28',
        imageUrl: 'https://example.com/creatina.jpg'
      }
    ],
    webhookUrl: 'https://hook.us2.make.com/fake-test-only',
    memoryPath,
    statePath,
    cardRenderer: async () => ({ ok: false, reason: 'skip' }),
    webhookSender: async () => ({ status: 200 }),
    now: new Date('2026-12-28T13:30:00Z')
  });
  assert.equal(r1.ok, true);

  // Mesmo se statePath for apagado/zerado, learning_memory.json BLOQUEIA a Creatina de repetir!
  fs.unlinkSync(statePath);
  const r2 = await runInstagramViralPipeline({
    source: 'CRON_INSTAGRAM_15h30',
    candidates: [
      {
        title: 'Creatina Monohidratada Pura 300g Dark Lab - 100% Pura',
        store: 'Shopee Oficial',
        price: 'R$ 39,90',
        oldPrice: 'R$ 75,28',
        imageUrl: 'https://example.com/creatina.jpg'
      }
    ],
    webhookUrl: 'https://hook.us2.make.com/fake-test-only',
    memoryPath,
    statePath,
    cardRenderer: async () => ({ ok: false, reason: 'skip' }),
    webhookSender: async () => { throw new Error('NUNCA deveria disparar produto repetido!'); },
    now: new Date('2026-12-28T18:30:00Z')
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'all_candidates_already_posted');
});

test('8. Se foto do 1º candidato falhar, pula automaticamente para o 2º candidato e nunca envia foto fora de proporção 36003 ao Make', async () => {
  const { memoryPath, statePath } = makeTempPaths();
  let calls = 0;
  let sentTitle = '';
  const r1 = await runInstagramViralPipeline({
    source: 'CRON_INSTAGRAM_15h30',
    candidates: [
      {
        title: 'Tênis Puma Suede Classic XXI',
        store: 'Puma Brasil',
        price: 'R$ 279,90',
        oldPrice: 'R$ 499,90',
        imageUrl: 'https://example.com/puma-broken.jpg'
      },
      {
        title: 'Tênis Nike Air Force 1 Masculino',
        store: 'Nike Brasil',
        price: 'R$ 499,90',
        oldPrice: 'R$ 799,90',
        imageUrl: 'https://example.com/nike-ok.jpg'
      }
    ],
    webhookUrl: 'https://hook.us2.make.com/fake-test-only',
    memoryPath,
    statePath,
    cardRenderer: async (deal) => {
      calls++;
      if (/Puma/i.test(deal.title)) return { ok: false, reason: 'product_image_unavailable' };
      return {
        ok: true,
        buffer: Buffer.alloc(4096, 2),
        width: CARD_W,
        height: CARD_H,
        bytes: 4096,
        sourceImageMeta: { width: 800, height: 800, format: 'jpeg', aspectRatio: 1.0, igSafe: true }
      };
    },
    cardUploader: async () => ({ ok: true, url: 'https://iili.io/testcard45.jpg', host: 'iili.io' }),
    webhookSender: async (_url, payload) => {
      sentTitle = payload.title;
      return { status: 200 };
    },
    now: new Date('2026-12-28T18:30:00Z')
  });
  assert.equal(r1.ok, true);
  assert.equal(calls, 2);
  assert.match(sentTitle, /Nike/i);
  assert.equal(r1.imageMode, 'studio_card_4x5_iili.io');

  // Proteção anti-36003: se CDN falhar e foto crua tiver proporção vertical estreita (0.55), bloqueia ANTES do Make
  const r2 = await runInstagramViralPipeline({
    source: 'CRON_INSTAGRAM_20h30',
    candidates: [
      {
        title: 'Hidratante Nivea Garrafa Vertical 200ml',
        store: 'Mercado Livre (Ao Vivo)',
        price: 'R$ 11,00',
        oldPrice: 'R$ 19,00',
        imageUrl: 'https://example.com/bottle.jpg'
      }
    ],
    webhookUrl: 'https://hook.us2.make.com/fake-test-only',
    memoryPath,
    statePath,
    cardRenderer: async () => ({
      ok: true,
      buffer: Buffer.alloc(4096, 3),
      width: CARD_W,
      height: CARD_H,
      bytes: 4096,
      sourceImageMeta: { width: 550, height: 1000, format: 'jpeg', aspectRatio: 0.55, igSafe: false }
    }),
    cardUploader: async () => ({ ok: false, reason: 'all_cdn_down' }),
    webhookSender: async () => { throw new Error('NUNCA deveria mandar foto ratio 0.55 para o Make!'); },
    now: new Date('2026-12-28T23:30:00Z')
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'cdn_failed_unsafe_raw_aspect_0.55');
});
