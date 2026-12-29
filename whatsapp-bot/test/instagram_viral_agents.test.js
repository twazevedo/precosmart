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
  runPrePublishQualityGate,
  runInstagramViralPipeline,
  buildViralAgentsStatusReport
} = require('../instagramViralAgents');
const {
  renderInstagramPromoCard,
  inspectProductImageQuality,
  CARD_W,
  CARD_H
} = require('../instagramCardRenderer');

function makeTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-viral-'));
  return {
    dir,
    memoryPath: path.join(dir, 'learning_memory.json'),
    statePath: path.join(dir, 'instagram_viral_agents_state.json')
  };
}

test('1. Registro completo dos 12 Agentes de Crescimento Viral & QA no Instagram', () => {
  assert.equal(INSTAGRAM_VIRAL_AGENTS.length, 12);
  const ids = new Set(INSTAGRAM_VIRAL_AGENTS.map((a) => a.id));
  assert.equal(ids.size, 12);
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
  assert.equal(receivedPayload.agentsActive, 12);
  assert.doesNotMatch(receivedPayload.caption, /\bAPI\b|\(API\)/i);
  assert.match(receivedPayload.caption, /#achadinhoscasa/);
  assert.match(receivedPayload.caption, /#publi/);

  const report = buildViralAgentsStatusReport(statePath);
  assert.match(report, /12 AGENTES DE CRESCIMENTO VIRAL/);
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

test('9. Agente 11 (Visual QA Anti-Placeholder) bloqueia logo Puma "Picture coming soon" / imagem lisa e aprova foto real', async () => {
  // Simula imagem lisa / logo simples (baixa entropia < 1.35)
  const flatPlaceholder = await sharp({
    create: { width: 800, height: 800, channels: 3, background: { r: 255, g: 255, b: 255 } }
  })
    .jpeg({ quality: 90 })
    .toBuffer();

  const qaFlat = await inspectProductImageQuality(flatPlaceholder, 'https://example.com/item.jpg', {});
  assert.equal(qaFlat.ok, false);
  assert.match(qaFlat.reason, /low_entropy_placeholder|flat_blank_image|file_too_small/);

  // Simula cabeçalho no-store típico do placeholder da Puma
  const fakeRealNoise = Buffer.alloc(400 * 400 * 3);
  for (let i = 0; i < fakeRealNoise.length; i++) fakeRealNoise[i] = (i * 73 + (i >> 3) * 29) & 255;
  const texturedImg = await sharp(fakeRealNoise, { raw: { width: 400, height: 400, channels: 3 } })
    .jpeg({ quality: 88 })
    .toBuffer();

  const qaPumaNoStore = await inspectProductImageQuality(
    texturedImg,
    'https://images.puma.net/images/023745/01/sv01/fnd/BRA/',
    { 'cache-control': 'no-cache, no-store', 'x-cache': 'PRIVATE_NOSTORE' }
  );
  assert.equal(qaPumaNoStore.ok, false);
  assert.equal(qaPumaNoStore.reason, 'puma_placeholder_coming_soon');

  const qaReal = await inspectProductImageQuality(
    texturedImg,
    'https://images.puma.net/images/374915/01/sv01/fnd/BRA/',
    { 'cache-control': 'public, max-age=31536000', 'x-cache': 'TCP_HIT' }
  );
  assert.equal(qaReal.ok, true);
  assert.ok(qaReal.entropy >= 1.35);
});

test('10. Agente 12 (Auditor Pré-Publicação Zero-Edição) bloqueia vazamento técnico, preço inválido ou falta de #publi', () => {
  const bad = runPrePublishQualityGate({
    imageUrl: 'https://iili.io/card.jpg',
    imageMode: 'studio_card_4x5_iili.io',
    title: 'Creatina Dark Lab 300g',
    price: 'R$ 39,90',
    oldPrice: 'R$ 10,00',
    discountPercent: 95,
    caption: 'Oferta na Mercado Livre (Ao Vivo) por undefined! Confira no site precosmart.pages.dev #mercadolivreaovivo',
    hashtags: ['#mercadolivreaovivo', '#precosmart']
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.includes('vazamento_tag_tecnica_legenda'));
  assert.ok(bad.issues.includes('valor_invalido_legenda'));
  assert.ok(bad.issues.includes('erro_preposicao_ml'));
  assert.ok(bad.issues.includes('hashtag_tecnica_vazada'));
  assert.ok(bad.issues.includes('falta_publi_ou_afiliado'));
  assert.ok(bad.issues.includes('preco_anterior_menor_que_atual'));
  assert.ok(bad.issues.includes('desconto_suspeito_95pct'));

  const good = runPrePublishQualityGate({
    imageUrl: 'https://iili.io/card.jpg',
    imageMode: 'studio_card_4x5_iili.io',
    title: 'Fone JBL Tune 520BT Bluetooth',
    price: 'R$ 189,90',
    oldPrice: 'R$ 299,90',
    discountPercent: 37,
    caption: 'Olha essa queda real hoje no Fone JBL Tune 520BT na Amazon Brasil!\nDe R$ 299,90 por R$ 189,90.\n🔗 LINK NA BIO: precosmart.pages.dev\n🤝 Divulgação como afiliado oficial.\n#techbrasil #amazon #precosmart #publi #afiliado',
    hashtags: ['#techbrasil', '#amazon', '#precosmart', '#publi', '#afiliado']
  });
  assert.equal(good.ok, true);
  assert.deepEqual(good.issues, []);
});

test('11. Agente 05 gera e envia Reel Viral 9:16 (mediaType=reel + videoUrl) no slot 20h30 ou comando REEL, com fallback seguro para Foto 4:5', async () => {
  const { memoryPath, statePath } = makeTempPaths();
  const fakeProduct = await sharp({
    create: { width: 500, height: 500, channels: 3, background: { r: 240, g: 240, b: 240 } }
  }).jpeg({ quality: 85 }).toBuffer();

  let sentPayload = null;
  const rReel = await runInstagramViralPipeline({
    source: 'CRON_INSTAGRAM_20h30',
    candidates: [
      {
        title: 'Tênis Nike Air Force 1 Masculino',
        store: 'Nike Brasil',
        price: 'R$ 549,90',
        oldPrice: 'R$ 799,99',
        imageUrl: 'https://example.com/nike.jpg'
      }
    ],
    webhookUrl: 'https://hook.us2.make.com/fake-test-only',
    memoryPath,
    statePath,
    cardRenderer: (deal, opts) => renderInstagramPromoCard(deal, { ...opts, productBuffer: fakeProduct }),
    cardUploader: async () => ({ ok: true, url: 'https://iili.io/card.jpg', host: 'iili.io' }),
    reelRenderer: async () => ({ ok: true, buffer: Buffer.alloc(60000, 7), width: 720, height: 1280, bytes: 60000, durationSec: 7.5 }),
    reelUploader: async () => ({ ok: true, url: 'https://envs.sh/testreel.mp4', host: 'envs.sh' }),
    webhookSender: async (_url, payload) => {
      sentPayload = payload;
      return { status: 200 };
    },
    now: new Date('2026-12-29T23:30:00Z')
  });

  assert.equal(rReel.ok, true);
  assert.equal(rReel.mediaType, 'reel');
  assert.equal(rReel.videoUrl, 'https://envs.sh/testreel.mp4');
  assert.equal(sentPayload.mediaType, 'reel');
  assert.equal(sentPayload.videoUrl, 'https://envs.sh/testreel.mp4');
  assert.match(sentPayload.caption, /Grupo VIP/i);

  // Fallback automático: se upload do MP4 falhar, publica a Foto Limpa 4:5 sem travar!
  let fallbackPayload = null;
  const rFallback = await runInstagramViralPipeline({
    source: 'CONSOLE_REEL',
    candidates: [
      {
        title: 'Smartwatch Huawei Band 8 Preto',
        store: 'KaBuM',
        price: 'R$ 199,90',
        oldPrice: 'R$ 349,90',
        imageUrl: 'https://example.com/band8.jpg'
      }
    ],
    webhookUrl: 'https://hook.us2.make.com/fake-test-only',
    memoryPath,
    statePath,
    cardRenderer: (deal, opts) => renderInstagramPromoCard(deal, { ...opts, productBuffer: fakeProduct }),
    cardUploader: async () => ({ ok: true, url: 'https://iili.io/band8.jpg', host: 'iili.io' }),
    reelRenderer: async () => ({ ok: true, buffer: Buffer.alloc(60000, 8), width: 720, height: 1280, bytes: 60000, durationSec: 7.5 }),
    reelUploader: async () => ({ ok: false, reason: 'envs_503' }),
    webhookSender: async (_url, payload) => {
      fallbackPayload = payload;
      return { status: 200 };
    },
    now: new Date('2026-12-29T23:35:00Z')
  });

  assert.equal(rFallback.ok, true);
  assert.equal(rFallback.mediaType, 'photo');
  assert.equal(fallbackPayload.mediaType, 'photo');
  assert.equal(fallbackPayload.imageUrl, 'https://iili.io/band8.jpg');
});

test('12. Esquadrão de 5 Agentes Especializados em Vídeo Comercial gera roteiro AIDA anti-repetição e legendas CapCut sincronizadas', () => {
  const {
    VIDEO_COMMERCIAL_AGENTS,
    buildCommercialScript,
    buildKineticAssSubtitles
  } = require('../videoCommercialAgents');
  assert.equal(VIDEO_COMMERCIAL_AGENTS.length, 5);

  const s1 = buildCommercialScript({
    title: 'Smartwatch Huawei Band 8 Preto',
    store: 'KaBuM (Ao Vivo)',
    price: 'R$ 199,90',
    oldPrice: 'R$ 349,90',
    discountPercent: 43
  }, { totalCommercials: 0, lastFrameworkId: null });

  const s2 = buildCommercialScript({
    title: 'Smartwatch Huawei Band 8 Preto',
    store: 'KaBuM (Ao Vivo)',
    price: 'R$ 199,90',
    oldPrice: 'R$ 349,90',
    discountPercent: 43
  }, { totalCommercials: 1, lastFrameworkId: s1.frameworkId });

  assert.equal(s1.scenes.length, 3);
  assert.notEqual(s1.frameworkId, s2.frameworkId);
  assert.match(s1.scenes[2].speech, /Grupo VIP/i);
  assert.doesNotMatch(s1.scenes[1].speech, /Ao Vivo|API/i);

  const { dir } = makeTempPaths();
  const assPath = path.join(dir, 'test.ass');
  buildKineticAssSubtitles(
    [{ startOffset: 0, duration: 2.5, subPosition: 'bottom', speech: 'Para tudo olha isso', words: [{ text: 'Para', start: 0 }, { text: 'tudo', start: 0.3 }, { text: 'olha', start: 0.6 }, { text: 'isso', start: 0.9 }] }],
    assPath,
    1080,
    1920
  );
  const assTxt = fs.readFileSync(assPath, 'utf8');
  assert.match(assTxt, /Dialogue: 0,0:00:00\.00/);
  assert.match(assTxt, /PARA TUDO OLHA/);
});
