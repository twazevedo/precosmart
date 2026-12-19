/**
 * @file kitBuilder.js — Gerador de Kits Prontos / Setup Completo TerabyteShop (Mosaico 2×2 800×800)
 * @description Combina 4 peças reais de alto desejo do `terabyteCatalog.json` (com links
 * individuais `?p=2043261&tag=precosterabyte&pl=<id>`), calcula o total à vista no PIX,
 * gera uma imagem-colagem 2×2 padronizada em 800×800 via sharp e monta copy de alta conversão.
 */
'use strict';

const axios = require('axios');
const sharp = require('sharp');
const {
  loadTerabyteCatalog,
  isLowDesireHardware,
  scoreTerabyteDesire,
  buildTerabyteAffiliateUrl,
  upgradeTerabyteImageUrl
} = require('./terabyteCatalog');
const { isSafePublicUrlAsync } = require('./mirror');
const { cleanProductTitle } = require('./textSanitizer');

const KIT_PRESETS = [
  {
    key: 'setup',
    title: 'SETUP GAMER COMPLETO',
    badge: '🪑 SETUP GAMER • 4 ITENS',
    emoji: '🪑',
    categories: ['Cadeiras', 'Monitores', 'Periféricos', 'Gabinetes']
  },
  {
    key: 'upgrade',
    title: 'KIT UPGRADE PC GAMER',
    badge: '💻 KIT UPGRADE • 4 PEÇAS',
    emoji: '💻',
    categories: ['Processadores', 'Placas-Mãe', 'Memórias', 'SSD']
  },
  {
    key: 'gpu',
    title: 'COMBO PERFORMANCE GAMER',
    badge: '🎮 COMBO GAMER • 4 PEÇAS',
    emoji: '🎮',
    categories: ['Placas de Vídeo', 'Fontes', 'Coolers', 'Gabinetes']
  },
  {
    key: 'office',
    title: 'KIT PRODUTIVIDADE & SETUP',
    badge: '⚡ KIT SETUP PRO • 4 ITENS',
    emoji: '⚡',
    categories: ['Notebooks', 'Monitores', 'Cadeiras', 'Periféricos']
  }
];

let presetCursor = 0;

function escXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseBRL(val) {
  if (!val) return 0;
  const n = parseFloat(String(val).replace(/[^0-9.,]/g, '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function fmtBRL(num) {
  return (Number(num) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function selectKitItems(presetKey = null, variantOffset = 0, env = process.env) {
  const cat = loadTerabyteCatalog();
  const all = Array.isArray(cat.items) ? cat.items : [];
  if (all.length < 4) return null;

  let preset = null;
  if (presetKey) {
    const low = String(presetKey).toLowerCase().trim();
    preset = KIT_PRESETS.find((p) => p.key === low || p.title.toLowerCase().includes(low));
  }
  if (!preset) {
    preset = KIT_PRESETS[presetCursor % KIT_PRESETS.length];
    presetCursor = (presetCursor + 1) % KIT_PRESETS.length;
  }

  const picked = [];
  for (const catName of preset.categories) {
    const pool = all
      .filter((it) => it.category === catName && it.price)
      .sort((a, b) => scoreTerabyteDesire(b) - scoreTerabyteDesire(a));
    const curated = pool.filter((it) => !isLowDesireHardware(it));
    const usable = curated.length > 0 ? curated : pool;
    if (usable.length === 0) continue;
    const item = usable[variantOffset % Math.min(usable.length, 6)];
    const affiliateUrl = buildTerabyteAffiliateUrl(item.affiliateUrl || item.cleanUrl, env);
    picked.push({
      ...item,
      cleanTitle: cleanProductTitle(item.title, { maxLength: 76 }),
      priceNum: parseBRL(item.price),
      oldPriceNum: parseBRL(item.oldPrice),
      affiliateUrl,
      hdImageUrl: upgradeTerabyteImageUrl(item.imageUrl)
    });
  }

  if (picked.length < 2) return null;

  const totalPix = Number(picked.reduce((acc, it) => acc + it.priceNum, 0).toFixed(2));
  const totalOld = Number(picked.reduce((acc, it) => acc + (it.oldPriceNum > it.priceNum ? it.oldPriceNum : it.priceNum), 0).toFixed(2));
  const totalSavings = Number(Math.max(0, totalOld - totalPix).toFixed(2));
  const discountPercent = totalOld > totalPix ? Math.round((totalSavings / totalOld) * 100) : 15;

  return {
    preset,
    items: picked,
    totalPix,
    totalOld,
    totalSavings,
    discountPercent
  };
}

async function downloadProductImage(url) {
  if (!url || !(await isSafePublicUrlAsync(url))) return null;
  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 8000,
      maxContentLength: 8 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36' },
      validateStatus: () => true
    });
    if (res.status >= 200 && res.status < 300 && res.data && res.data.length > 2000) {
      return Buffer.from(res.data);
    }
  } catch (_) {}
  return null;
}

/**
 * Gera imagem-mosaico 2×2 padronizada em 800×800 JPEG com as 4 fotos reais do kit.
 */
async function renderKitMosaicImage(kit, { imageBuffers = null, skipNetwork = false } = {}) {
  const size = 800;
  const headerH = 74;
  const footerH = 78;
  const gap = 14;
  const padX = 16;
  const tileW = Math.floor((size - padX * 2 - gap) / 2); // 377
  const tileH = Math.floor((size - headerH - footerH - gap * 3) / 2); // 303

  const coords = [
    { x: padX, y: headerH + gap },
    { x: padX + tileW + gap, y: headerH + gap },
    { x: padX, y: headerH + gap * 2 + tileH },
    { x: padX + tileW + gap, y: headerH + gap * 2 + tileH }
  ];

  const bufs = Array.isArray(imageBuffers)
    ? imageBuffers
    : (skipNetwork
      ? kit.items.map(() => null)
      : await Promise.all(kit.items.slice(0, 4).map((it) => downloadProductImage(it.hdImageUrl))));

  const bgSvg = `
<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="hdr" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#0B1220"/>
      <stop offset="100%" stop-color="#1E130B"/>
    </linearGradient>
    <linearGradient id="pill" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#FF5A00"/>
      <stop offset="100%" stop-color="#E11D48"/>
    </linearGradient>
  </defs>
  <rect width="${size}" height="${size}" fill="#F1F5F9"/>
  <rect x="0" y="0" width="${size}" height="${headerH}" fill="url(#hdr)"/>
  <text x="24" y="47" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="900" fill="#FFFFFF">${escXml(kit.preset.title)} • <tspan fill="#FF8A1F">TERABYTE</tspan></text>
  <rect x="${size - 168}" y="16" width="146" height="42" rx="21" fill="url(#pill)"/>
  <text x="${size - 95}" y="44" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="21" font-weight="900" fill="#FFFFFF">-${kit.discountPercent}% PIX</text>

  ${coords.map((c, i) => {
    const it = kit.items[i];
    if (!it) return '';
    return `
    <rect x="${c.x}" y="${c.y}" width="${tileW}" height="${tileH}" rx="18" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
    `;
  }).join('')}

  <rect x="0" y="${size - footerH}" width="${size}" height="${footerH}" fill="#0B1220"/>
  <text x="24" y="${size - 44}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700" fill="#94A3B8">TOTAL DO KIT (${kit.items.length} ITENS À VISTA NO PIX)</text>
  <text x="24" y="${size - 14}" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="900" fill="#10B981">R$ ${escXml(fmtBRL(kit.totalPix))}</text>
  <rect x="${size - 186}" y="${size - 56}" width="164" height="38" rx="19" fill="#1E293B" stroke="#FF7A00" stroke-width="1.5"/>
  <text x="${size - 104}" y="${size - 31}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="800" fill="#FFFFFF">⚡ Preço<tspan fill="#FF8A1F">Smart</tspan></text>
</svg>`;

  const layers = [];
  for (let i = 0; i < Math.min(4, kit.items.length); i++) {
    const it = kit.items[i];
    const c = coords[i];
    if (bufs[i]) {
      try {
        const innerImg = await sharp(bufs[i], { failOn: 'none' })
          .rotate()
          .flatten({ background: '#ffffff' })
          .resize(tileW - 28, tileH - 56, { fit: 'contain', background: '#ffffff', kernel: 'lanczos3' })
          .png()
          .toBuffer();
        layers.push({ input: innerImg, left: c.x + 14, top: c.y + 38 });
      } catch (_) {}
    }
    const labelSvg = Buffer.from(`
<svg width="${tileW}" height="38" xmlns="http://www.w3.org/2000/svg">
  <rect x="10" y="6" width="${Math.min(tileW - 20, 175)}" height="26" rx="13" fill="#0B1220" fill-opacity="0.86"/>
  <text x="22" y="24" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="800" fill="#FF9E44">${escXml((it.category || 'ITEM').toUpperCase())}</text>
  <text x="${tileW - 14}" y="24" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="900" fill="#059669">${escXml(it.price || '')}</text>
</svg>`);
    layers.push({ input: labelSvg, left: c.x, top: c.y + 2 });
  }

  return await sharp(Buffer.from(bgSvg))
    .composite(layers)
    .jpeg({ quality: 86, progressive: true, mozjpeg: true, chromaSubsampling: '4:2:0' })
    .toBuffer();
}

function buildKitOfferMessage(kit) {
  const lines = kit.items.map((it, idx) =>
    `${idx + 1}️⃣ *${it.category}:* ${it.cleanTitle}\n` +
    `   💥 *${it.price}* _(à vista no PIX)_\n` +
    `   🔗 ${it.affiliateUrl}`
  ).join('\n\n');

  let summaryPrice = `🔥 *TOTAL DO KIT NO PIX: R$ ${fmtBRL(kit.totalPix)}*\n`;
  if (kit.totalOld > kit.totalPix) {
    summaryPrice =
      `📉 De ~R$ ${fmtBRL(kit.totalOld)}~ → 🔥 *POR R$ ${fmtBRL(kit.totalPix)}* *(-${kit.discountPercent}% OFF)*\n` +
      `💰 *Economia total no PIX/Boleto: R$ ${fmtBRL(kit.totalSavings)}*\n`;
  }

  return (
    `${kit.preset.emoji} *${kit.preset.title} • TERABYTESHOP!* 🔥\n\n` +
    `Montamos um combo pronto só com peças em oferta hoje na Terabyte (clique nos itens desejados e monte direto no carrinho):\n\n` +
    `${lines}\n\n` +
    `${summaryPrice}` +
    `⏳ _Preços promocionais à vista sujeitos a alteração e estoque!_\n\n` +
    `🧡 *Parceiro TerabyteShop • PreçoSmart*`
  );
}

async function generateTerabyteKitDeal({ presetKey = null, variantOffset = 0, skipNetwork = false, imageBuffers = null } = {}) {
  const kit = selectKitItems(presetKey, variantOffset);
  if (!kit) return null;
  const imageBuffer = await renderKitMosaicImage(kit, { skipNetwork, imageBuffers });
  const text = buildKitOfferMessage(kit);
  return {
    type: 'image',
    id: `tera_kit_${kit.preset.key}_${Date.now()}`,
    store: 'TerabyteShop (Kit Pronto)',
    title: `${kit.preset.title} (${kit.items.length} peças)`,
    price: `R$ ${fmtBRL(kit.totalPix)}`,
    discountPercent: kit.discountPercent,
    buffer: imageBuffer,
    text,
    kit
  };
}

module.exports = {
  KIT_PRESETS,
  selectKitItems,
  renderKitMosaicImage,
  buildKitOfferMessage,
  generateTerabyteKitDeal
};
