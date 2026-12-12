/**
 * @file instagramPack.js — Gerador Automático de Pack Instagram Diário PreçoSmart
 * @description Coleta 4 ofertas reais ao vivo (Shopee Open API, Amazon Prime giro rápido e Mercado Livre)
 * e gera automaticamente em marketing/instagram-pack/YYYY-MM-DD/ (e /latest/):
 *   • 4 Stories HD (1080x1920) com foto real, preço gigante e zona segura para figurinha de LINK
 *   • 1 Carrossel completo (1080x1350): Capa com grade 2x2 + 4 produtos + Slide final Grupo VIP com QR Code
 *   • 1 Reels vertical MP4 (1080x1920, 10s, H.264) via FFmpeg local (quando disponível no PATH)
 *   • legenda_e_direct.txt com legenda pronta ("Comenta QUERO"), resposta do Direct e enquete de Story
 */
'use strict';

require('./envLoader');

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const QRCode = require('qrcode');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

let sharp = null;
try {
  sharp = require('sharp');
} catch (_) {
  sharp = null;
}

const {
  isShopeeApiConfigured,
  fetchExtraCommissionOffers,
  generateShortLink: generateShopeeShortLink
} = require('./shopeeApi');
const { fetchLiveAmazonDeals, fetchLiveMlDeals, parsePriceBRL } = require('./pechinchouCrawler');
const { isSafePublicUrlAsync, upgradeToHdImage } = require('./mirror');
const { cleanProductTitle } = require('./textSanitizer');

const VIP_INVITE_CODE = process.env.WA_GROUP_INVITE_CODE || 'Lo3ONNfAXVh5cEe2Pg6gM7';
const VIP_INVITE_URL = `https://chat.whatsapp.com/${VIP_INVITE_CODE}`;
const DEFAULT_OUTPUT_ROOT = path.resolve(__dirname, '..', 'marketing', 'instagram-pack');

const STORE_THEMES = {
  shopee: { label: 'SHOPEE OFICIAL', accent: '#EE4D2D', accentText: '#FFFFFF', pillBg: '#EE4D2D', secondary: '#FF7337' },
  ml:     { label: 'MERCADO LIVRE FULL', accent: '#FFE600', accentText: '#0B1220', pillBg: '#FFE600', secondary: '#3483FA' },
  amazon: { label: 'AMAZON PRIME', accent: '#FF9900', accentText: '#0B1220', pillBg: '#FF9900', secondary: '#00A8E1' }
};

function escXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtBRL(num) {
  const n = Number(num) || 0;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
}

function wrapLines(text, maxChars = 34, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  let truncated = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxChars) {
      cur = next;
    } else if (lines.length < maxLines - 1) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      truncated = true;
      break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (truncated && lines.length > 0) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = last.slice(0, Math.max(4, maxChars - 3)).replace(/[\s,.-]+$/, '') + '...';
  }
  return lines.length ? lines : ['Oferta Exclusiva PrecoSmart'];
}

function getDateFolderName(now = new Date()) {
  const br = new Date(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  const y = br.getFullYear();
  const m = String(br.getMonth() + 1).padStart(2, '0');
  const d = String(br.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function downloadProductImageBuffer(imageUrl, opts = {}) {
  if (!imageUrl || !sharp) return null;
  const httpClient = opts.httpClient || axios;
  const hdUrl = upgradeToHdImage(imageUrl) || imageUrl;
  try {
    if (!opts.httpClient && !(await isSafePublicUrlAsync(hdUrl))) return null;
    const res = await httpClient.get(hdUrl, {
      responseType: 'arraybuffer',
      timeout: opts.timeoutMs || 9000,
      maxContentLength: 8 * 1024 * 1024,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8'
      },
      validateStatus: () => true
    });
    if (res.status < 200 || res.status >= 300 || !res.data || res.data.length < 2000) return null;
    const buf = Buffer.from(res.data);
    // Valida decodificação real com Sharp
    await sharp(buf).metadata();
    return buf;
  } catch (_) {
    return null;
  }
}

/**
 * Coleta até 4 ofertas reais variadas (2 Shopee Extra + 1 Amazon Prime barato + 1 Mercado Livre).
 */
async function collectDailyInstagramDeals(opts = {}) {
  const targetCount = Math.min(6, Math.max(2, Number(opts.count) || 4));
  const picked = [];
  const seenTitles = new Set();

  const pushDeal = (d) => {
    if (!d || !d.title || !d.salePrice || !d.url || !d.imageUrl) return;
    const key = d.title.toLowerCase().slice(0, 32);
    if (seenTitles.has(key)) return;
    seenTitles.add(key);
    picked.push(d);
  };

  // 1. Shopee Open API ao vivo (2 ofertas de alta conversão)
  if (isShopeeApiConfigured(opts.env)) {
    try {
      const shpOffers = await fetchExtraCommissionOffers({
        limit: 8,
        minCommissionRate: 0.08,
        minRating: 4.6,
        minSales: 25,
        env: opts.env,
        httpClient: opts.httpClient
      });
      for (const it of shpOffers.slice(0, 3)) {
        if (picked.length >= 2) break;
        const short = (await generateShopeeShortLink(it.productLink, ['precosmart', 'insta'], { env: opts.env, httpClient: opts.httpClient, skipExpand: true })) || it.offerLink;
        if (!short) continue;
        pushDeal({
          storeKey: 'shopee',
          storeName: 'Shopee Oficial',
          title: cleanProductTitle(it.title),
          salePrice: it.salePrice,
          origPrice: it.origPrice > it.salePrice ? it.origPrice : 0,
          discPct: it.discPct || 0,
          rating: it.rating || 4.8,
          sales: it.sales || 0,
          url: short,
          imageUrl: it.imageUrl
        });
      }
    } catch (_) {}
  }

  // 2. Amazon Prime ao vivo (ticket baixo para acelerar meta 3 -> 10 vendas)
  try {
    const amzOffers = await fetchLiveAmazonDeals({ limit: 6, maxFastTicket: 120 });
    for (const a of amzOffers) {
      if (picked.filter((x) => x.storeKey === 'amazon').length >= 1) break;
      const sale = parsePriceBRL(a.priceCurrent) || 0;
      const orig = parsePriceBRL(a.priceOld) || 0;
      if (sale <= 0 || !a.imageUrl) continue;
      pushDeal({
        storeKey: 'amazon',
        storeName: 'Amazon Brasil',
        title: cleanProductTitle(a.title),
        salePrice: sale,
        origPrice: orig > sale ? orig : 0,
        discPct: a.discountPercent || (orig > sale ? Math.round(((orig - sale) / orig) * 100) : 0),
        rating: 4.8,
        sales: 0,
        url: a.affiliateUrl,
        imageUrl: a.imageUrl
      });
    }
  } catch (_) {}

  // 3. Mercado Livre ao vivo
  try {
    const mlOffers = await fetchLiveMlDeals({ limit: 6 });
    for (const m of mlOffers) {
      if (picked.length >= targetCount) break;
      const sale = parsePriceBRL(m.priceCurrent) || 0;
      const orig = parsePriceBRL(m.priceOld) || 0;
      if (sale <= 0 || !m.imageUrl) continue;
      pushDeal({
        storeKey: 'ml',
        storeName: 'Mercado Livre',
        title: cleanProductTitle(m.title),
        salePrice: sale,
        origPrice: orig > sale ? orig : 0,
        discPct: m.discountPercent || (orig > sale ? Math.round(((orig - sale) / orig) * 100) : 0),
        rating: 4.8,
        sales: 0,
        url: m.affiliateUrl,
        imageUrl: m.imageUrl
      });
    }
  } catch (_) {}

  return picked.slice(0, targetCount);
}

/**
 * Renderiza um Story 1080x1920 focado em conversão com foto real + zona segura para Link Sticker.
 */
async function renderStoryCard(deal, productBuf, index, total, outPath) {
  const W = 1080;
  const H = 1920;
  const theme = STORE_THEMES[deal.storeKey] || STORE_THEMES.shopee;
  const titleLines = wrapLines(deal.title, 30, 2);
  const savings = deal.origPrice > deal.salePrice ? Number((deal.origPrice - deal.salePrice).toFixed(2)) : 0;
  const hasDisc = savings >= 1 && deal.discPct >= 5;

  const prodImg = productBuf
    ? await sharp(productBuf)
        .flatten({ background: '#ffffff' })
        .resize(760, 620, { fit: 'contain', background: '#ffffff' })
        .png()
        .toBuffer()
    : null;

  const svgOverlay = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070B16"/>
        <stop offset="60%" stop-color="#0F172A"/>
        <stop offset="100%" stop-color="#131C33"/>
      </linearGradient>
      <radialGradient id="glow1" cx="85%" cy="12%" r="45%">
        <stop offset="0%" stop-color="${theme.accent}" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="${theme.accent}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="glow2" cx="15%" cy="88%" r="42%">
        <stop offset="0%" stop-color="${theme.secondary}" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="${theme.secondary}" stop-opacity="0"/>
      </radialGradient>
    </defs>

    <rect width="${W}" height="${H}" fill="url(#bg)"/>
    <rect width="${W}" height="${H}" fill="url(#glow1)"/>
    <rect width="${W}" height="${H}" fill="url(#glow2)"/>

    <!-- Moldura externa -->
    <rect x="40" y="48" width="${W - 80}" height="${H - 96}" rx="42" fill="#0B1222" fill-opacity="0.58" stroke="${theme.accent}" stroke-opacity="0.45" stroke-width="3"/>

    <!-- Topo: Marca + Store Badge -->
    <text x="540" y="138" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="800" fill="#FFFFFF" letter-spacing="5">PREÇOSMART VIP</text>
    <rect x="270" y="168" width="540" height="62" rx="31" fill="${theme.pillBg}"/>
    <text x="540" y="209" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="800" fill="${theme.accentText}" letter-spacing="2">${escXml(theme.label)} • ${index + 1}/${total}</text>

    <!-- Card branco do produto -->
    <rect x="110" y="275" width="860" height="710" rx="38" fill="#FFFFFF"/>
    ${hasDisc ? `
      <rect x="745" y="305" width="195" height="74" rx="22" fill="#EF4444"/>
      <text x="842" y="354" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="900" fill="#FFFFFF">-${deal.discPct}% OFF</text>
    ` : ''}

    <!-- Título do produto -->
    <text x="540" y="1062" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="800" fill="#FFFFFF">${escXml(titleLines[0])}</text>
    ${titleLines[1] ? `<text x="540" y="1116" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="800" fill="#E2E8F0">${escXml(titleLines[1])}</text>` : ''}

    <!-- Card de Preço Gigante -->
    <rect x="110" y="1165" width="860" height="275" rx="34" fill="#111C34" stroke="${theme.accent}" stroke-opacity="0.7" stroke-width="3"/>
    ${hasDisc ? `
      <text x="540" y="1228" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="600" fill="#94A3B8" text-decoration="line-through">De ${escXml(fmtBRL(deal.origPrice))}</text>
    ` : `
      <text x="540" y="1228" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="700" fill="#94A3B8">PREÇO VERIFICADO HOJE</text>
    `}
    <text x="540" y="1340" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="96" font-weight="900" fill="${theme.accent}">${escXml(fmtBRL(deal.salePrice))}</text>
    ${hasDisc ? `
      <rect x="290" y="1368" width="500" height="48" rx="24" fill="#10B981"/>
      <text x="540" y="1401" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="800" fill="#FFFFFF">ECONOMIZE ${escXml(fmtBRL(savings))} NA HORA!</text>
    ` : `
      <text x="540" y="1405" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="700" fill="#CBD5E1">Link oficial direto no App da loja</text>
    `}

    <!-- Zona Segura da Figurinha de LINK do Instagram -->
    <text x="540" y="1520" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="33" font-weight="800" fill="#FFFFFF">▼ PEGUE ESSE E +20 ACHADOS HOJE ▼</text>
    <rect x="150" y="1555" width="780" height="175" rx="32" fill="#0F1B33" stroke="#10B981" stroke-dasharray="14 10" stroke-width="3"/>
    <text x="540" y="1632" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="800" fill="#10B981">COLE A FIGURINHA DE LINK AQUI</text>
    <text x="540" y="1680" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="600" fill="#CBD5E1">Grupo VIP Grátis no WhatsApp</text>

    <text x="540" y="1808" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="23" font-weight="600" fill="#94A3B8">• Preço e estoque podem subir a qualquer minuto •</text>
  </svg>`;

  const composites = [{ input: Buffer.from(svgOverlay), top: 0, left: 0 }];
  if (prodImg) {
    // Recompõe a foto por cima do retângulo branco, mantendo o selo -% OFF por cima se existir
    const badgeSvg = hasDisc
      ? `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
           <rect x="745" y="305" width="195" height="74" rx="22" fill="#EF4444"/>
           <text x="842" y="354" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="900" fill="#FFFFFF">-${deal.discPct}% OFF</text>
         </svg>`
      : null;
    composites.push({ input: prodImg, top: 320, left: 160 });
    if (badgeSvg) composites.push({ input: Buffer.from(badgeSvg), top: 0, left: 0 });
  }

  await sharp({
    create: { width: W, height: H, channels: 4, background: { r: 7, g: 11, b: 22, alpha: 1 } }
  })
    .composite(composites)
    .png({ compressionLevel: 7 })
    .toFile(outPath);
}

/**
 * Renderiza a Capa do Carrossel 1080x1350 com grade 2x2 das fotos reais dos produtos de hoje.
 */
async function renderCarouselCover(deals, prodBuffers, outPath) {
  const W = 1080;
  const H = 1350;
  const minPrice = Math.min(...deals.map((d) => d.salePrice).filter((v) => v > 0));

  const svgBg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070B16"/>
        <stop offset="100%" stop-color="#131C33"/>
      </linearGradient>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#bg)"/>
    <rect x="36" y="36" width="${W - 72}" height="${H - 72}" rx="34" fill="#0B1222" fill-opacity="0.7" stroke="#EE4D2D" stroke-opacity="0.55" stroke-width="3"/>

    <rect x="260" y="78" width="560" height="54" rx="27" fill="#EE4D2D"/>
    <text x="540" y="114" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="800" fill="#FFFFFF" letter-spacing="2">SELEÇÃO PREÇOSMART DE HOJE</text>

    <text x="540" y="222" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="76" font-weight="900" fill="#FFFFFF">TOP ${deals.length} ACHADINHOS</text>
    <text x="540" y="308" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="68" font-weight="900" fill="#FF7337">A PARTIR DE ${escXml(fmtBRL(minPrice))}</text>
    <text x="540" y="356" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="600" fill="#CBD5E1">Shopee • Amazon Prime • Mercado Livre</text>

    <!-- 4 slots brancos 2x2 -->
    <rect x="110" y="405" width="415" height="365" rx="28" fill="#FFFFFF"/>
    <rect x="555" y="405" width="415" height="365" rx="28" fill="#FFFFFF"/>
    <rect x="110" y="800" width="415" height="365" rx="28" fill="#FFFFFF"/>
    <rect x="555" y="800" width="415" height="365" rx="28" fill="#FFFFFF"/>

    <rect x="120" y="1202" width="840" height="72" rx="36" fill="#10B981"/>
    <text x="540" y="1248" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="#FFFFFF">ARRASTA PRO LADO E COMENTA "QUERO" →</text>
  </svg>`;

  const composites = [{ input: Buffer.from(svgBg), top: 0, left: 0 }];
  const positions = [
    { left: 135, top: 425 },
    { left: 580, top: 425 },
    { left: 135, top: 820 },
    { left: 580, top: 820 }
  ];

  for (let i = 0; i < Math.min(4, deals.length); i++) {
    if (prodBuffers[i]) {
      const thumb = await sharp(prodBuffers[i])
        .flatten({ background: '#ffffff' })
        .resize(365, 275, { fit: 'contain', background: '#ffffff' })
        .png()
        .toBuffer();
      composites.push({ input: thumb, top: positions[i].top, left: positions[i].left });
    }
    const tagSvg = `<svg width="365" height="60" xmlns="http://www.w3.org/2000/svg">
      <rect x="42" y="6" width="281" height="46" rx="23" fill="#0B1220"/>
      <text x="182" y="38" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="900" fill="#FFE600">${escXml(fmtBRL(deals[i].salePrice))}</text>
    </svg>`;
    composites.push({ input: Buffer.from(tagSvg), top: positions[i].top + 282, left: positions[i].left });
  }

  await sharp({
    create: { width: W, height: H, channels: 4, background: { r: 7, g: 11, b: 22, alpha: 1 } }
  })
    .composite(composites)
    .png({ compressionLevel: 7 })
    .toFile(outPath);
}

/**
 * Renderiza slide individual de produto do Carrossel (1080x1350).
 */
async function renderCarouselProductSlide(deal, productBuf, index, total, outPath) {
  const W = 1080;
  const H = 1350;
  const theme = STORE_THEMES[deal.storeKey] || STORE_THEMES.shopee;
  const titleLines = wrapLines(deal.title, 34, 2);
  const savings = deal.origPrice > deal.salePrice ? Number((deal.origPrice - deal.salePrice).toFixed(2)) : 0;
  const hasDisc = savings >= 1 && deal.discPct >= 5;

  const prodImg = productBuf
    ? await sharp(productBuf)
        .flatten({ background: '#ffffff' })
        .resize(740, 490, { fit: 'contain', background: '#ffffff' })
        .png()
        .toBuffer()
    : null;

  const svg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#080D1A"/>
    <rect x="38" y="38" width="${W - 76}" height="${H - 76}" rx="34" fill="#0E1629" stroke="${theme.accent}" stroke-opacity="0.5" stroke-width="3"/>

    <rect x="270" y="76" width="540" height="54" rx="27" fill="${theme.pillBg}"/>
    <text x="540" y="112" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="800" fill="${theme.accentText}" letter-spacing="2">ACHADO #0${index + 1} • ${escXml(theme.label)}</text>

    <rect x="115" y="165" width="850" height="560" rx="34" fill="#FFFFFF"/>

    <text x="540" y="800" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="800" fill="#FFFFFF">${escXml(titleLines[0])}</text>
    ${titleLines[1] ? `<text x="540" y="852" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="800" fill="#E2E8F0">${escXml(titleLines[1])}</text>` : ''}

    <rect x="115" y="895" width="850" height="235" rx="30" fill="#111C34" stroke="${theme.accent}" stroke-width="3"/>
    ${hasDisc ? `
      <text x="540" y="952" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="600" fill="#94A3B8" text-decoration="line-through">De ${escXml(fmtBRL(deal.origPrice))}</text>
    ` : `
      <text x="540" y="952" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="700" fill="#94A3B8">PREÇO VERIFICADO HOJE</text>
    `}
    <text x="540" y="1052" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="88" font-weight="900" fill="${theme.accent}">${escXml(fmtBRL(deal.salePrice))}</text>
    <text x="540" y="1104" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="700" fill="#10B981">${hasDisc ? `ECONOMIZE ${escXml(fmtBRL(savings))} (-${deal.discPct}% OFF)` : 'Link oficial direto no App da loja'}</text>

    <rect x="120" y="1175" width="840" height="82" rx="41" fill="#10B981"/>
    <text x="540" y="1226" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="#FFFFFF">COMENTA "QUERO" QUE ENVIO NO DIRECT ▼</text>
  </svg>`;

  const composites = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (prodImg) composites.push({ input: prodImg, top: 200, left: 170 });
  if (hasDisc) {
    const discBadge = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <rect x="750" y="190" width="185" height="68" rx="20" fill="#EF4444"/>
      <text x="842" y="236" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="32" font-weight="900" fill="#FFFFFF">-${deal.discPct}% OFF</text>
    </svg>`;
    composites.push({ input: Buffer.from(discBadge), top: 0, left: 0 });
  }

  await sharp({
    create: { width: W, height: H, channels: 4, background: { r: 8, g: 13, b: 26, alpha: 1 } }
  })
    .composite(composites)
    .png({ compressionLevel: 7 })
    .toFile(outPath);
}

/**
 * Renderiza o slide final de conversão do Carrossel (1080x1350) com QR Code real do Grupo VIP.
 */
async function renderCarouselVipFinalSlide(outPath) {
  const W = 1080;
  const H = 1350;
  const qrBuf = await QRCode.toBuffer(VIP_INVITE_URL, {
    width: 340,
    margin: 2,
    color: { dark: '#0B1220', light: '#FFFFFF' }
  });

  const svg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#080D1A"/>
    <rect x="38" y="38" width="${W - 76}" height="${H - 76}" rx="34" fill="#0F182D" stroke="#10B981" stroke-width="3"/>

    <rect x="200" y="90" width="680" height="58" rx="29" fill="#10B981"/>
    <text x="540" y="128" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="23" font-weight="800" fill="#FFFFFF" letter-spacing="2">ENTRADA 100% GRÁTIS • VAGAS ABERTAS</text>

    <text x="540" y="255" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="72" font-weight="900" fill="#FFFFFF">NÃO PAGUE CARO!</text>
    <text x="540" y="348" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="78" font-weight="900" fill="#FF7337">ENTRE NO GRUPO VIP</text>
    <text x="540" y="408" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="600" fill="#CBD5E1">Receba ofertas de Shopee, ML e Amazon antes de acabarem</text>

    <rect x="345" y="465" width="390" height="390" rx="34" fill="#FFFFFF"/>

    <text x="540" y="938" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="900" fill="#FFFFFF">COMENTA "QUERO" AGORA ▼</text>
    <text x="540" y="990" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="600" fill="#CBD5E1">que eu mando os links + convite no seu Direct!</text>

    <rect x="140" y="1055" width="800" height="104" rx="28" fill="#13203B" stroke="#FF7337" stroke-width="2"/>
    <text x="540" y="1102" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="800" fill="#FF7337">LINK DIRETO TAMBÉM NA BIO ▲</text>
    <text x="540" y="1140" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="600" fill="#94A3B8">chat.whatsapp.com/${escXml(VIP_INVITE_CODE)}</text>
  </svg>`;

  await sharp({
    create: { width: W, height: H, channels: 4, background: { r: 8, g: 13, b: 26, alpha: 1 } }
  })
    .composite([
      { input: Buffer.from(svg), top: 0, left: 0 },
      { input: qrBuf, top: 490, left: 370 }
    ])
    .png({ compressionLevel: 7 })
    .toFile(outPath);
}

/**
 * Gera um Reels MP4 vertical (1080x1920, H.264) a partir dos Stories gerados usando FFmpeg local.
 */
async function buildReelsMp4FromStories(storyPaths, outMp4Path) {
  if (!storyPaths || storyPaths.length === 0) return null;
  const listFile = outMp4Path + '.txt';
  const lines = [];
  for (const p of storyPaths) {
    lines.push(`file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
    lines.push('duration 2.5');
  }
  // FFmpeg concat demuxer exige repetir o último frame sem duration
  lines.push(`file '${storyPaths[storyPaths.length - 1].replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
  fs.writeFileSync(listFile, lines.join('\n'), 'utf8');

  try {
    const baseArgs = [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', listFile,
      '-vf', 'fps=30,scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,format=yuv420p'
    ];
    try {
      await execFileAsync('ffmpeg', [
        ...baseArgs,
        '-c:v', 'h264_nvenc',
        '-preset', 'p6',
        '-tune', 'hq',
        '-rc', 'vbr',
        '-cq', '21',
        '-b:v', '5M',
        '-maxrate', '8M',
        '-spatial-aq', '1',
        '-temporal-aq', '1',
        '-movflags', '+faststart',
        outMp4Path
      ], { timeout: 30000 });
    } catch (_) {
      await execFileAsync('ffmpeg', [
        ...baseArgs,
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '22',
        '-movflags', '+faststart',
        outMp4Path
      ], { timeout: 45000 });
    }
    return fs.existsSync(outMp4Path) ? outMp4Path : null;
  } catch (_) {
    return null;
  } finally {
    try { fs.unlinkSync(listFile); } catch (_) {}
  }
}

/**
 * Monta texto pronto de legenda para Reels/Carrossel + resposta do Direct + Enquete de Story.
 */
function buildInstagramCaptionsText(deals) {
  const minPrice = Math.min(...deals.map((d) => d.salePrice).filter((v) => v > 0));
  const listLines = deals
    .map((d, i) => `${i + 1}️⃣ ${d.title} — ${fmtBRL(d.salePrice)}${d.discPct >= 5 ? ` (-${d.discPct}% OFF)` : ''} [${d.storeName}]`)
    .join('\n');

  const directLinks = deals
    .map((d, i) => `*${i + 1}. ${d.title}* (${fmtBRL(d.salePrice)})\n🔗 ${d.url}`)
    .join('\n\n');

  const caption =
`🔥 TOP ${deals.length} ACHADINHOS DE HOJE A PARTIR DE ${fmtBRL(minPrice)}! 🚨

Separei só o que realmente caiu de preço hoje (Shopee, Amazon Prime e Mercado Livre):

${listLines}

💬 COMENTA "QUERO" AQUI EMBAIXO que eu te mando os links oficiais + convite GRÁTIS pro nosso Grupo VIP no Direct! 👇

📲 Prefere entrar direto? O link do Grupo VIP está na BIO!
⚡ Salve esse post e envie pra quem odeia pagar caro!

#achadinhos #achadinhosshopee #promocoes #ofertasdodia #mercadolivre #amazonbrasil #descontos #precosmart`;

  const directReply =
`Oi! 🔥 Aqui estão os links oficiais dos achadinhos de hoje que você pediu:

${directLinks}

🎁 *Quer receber essas ofertas antes do preço subir?*
Entre GRÁTIS no Grupo VIP do WhatsApp PreçoSmart:
👉 ${VIP_INVITE_URL}`;

  const storyPoll =
`Enquete Story #1 (Manhã):
Pergunta: "O que você quer garimpar hoje no PreçoSmart? 🔥"
Opção 1: 🛍️ Shopee até R$ 39
Opção 2: 🟡 Mercado Livre Full
Opção 3: 📦 Amazon Prime barato
Opção 4: 🎁 Presentes até R$ 50`;

  return {
    caption,
    directReply,
    storyPoll,
    fullDocument: `=== LEGENDA REELS / CARROSSEL ===\n\n${caption}\n\n\n=== RESPOSTA PRONTA PARA O DIRECT (QUEM COMENTAR "QUERO") ===\n\n${directReply}\n\n\n=== ENQUETE STORY #1 ===\n\n${storyPoll}\n`
  };
}

/**
 * Gera o Pack Instagram Diário completo (Stories + Carrossel + Reels MP4 + Legendas/Direct).
 */
async function generateDailyInstagramPack(opts = {}) {
  if (!sharp) {
    throw new Error('Pacote "sharp" indisponível para renderizar artes.');
  }

  const deals = Array.isArray(opts.deals) && opts.deals.length > 0
    ? opts.deals
    : await collectDailyInstagramDeals(opts);

  if (!deals || deals.length === 0) {
    throw new Error('Nenhuma oferta ao vivo encontrada para montar o pack do Instagram.');
  }

  const dateFolder = getDateFolderName();
  const rootDir = opts.outputRoot || DEFAULT_OUTPUT_ROOT;
  const outDir = path.join(rootDir, dateFolder);
  const latestDir = path.join(rootDir, 'latest');
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(latestDir, { recursive: true });

  // Baixa fotos HD em paralelo
  const prodBuffers = await Promise.all(
    deals.map((d) => downloadProductImageBuffer(d.imageUrl, opts))
  );

  const storyFiles = [];
  const carouselFiles = [];

  // 1. Stories 1080x1920
  for (let i = 0; i < deals.length; i++) {
    const file = path.join(outDir, `story_0${i + 1}.png`);
    await renderStoryCard(deals[i], prodBuffers[i], i, deals.length, file);
    storyFiles.push(file);
  }

  // 2. Carrossel 1080x1350 (Capa + Produtos + Slide VIP QR)
  const coverFile = path.join(outDir, 'carousel_01_capa.png');
  await renderCarouselCover(deals, prodBuffers, coverFile);
  carouselFiles.push(coverFile);

  for (let i = 0; i < deals.length; i++) {
    const slideFile = path.join(outDir, `carousel_0${i + 2}_produto.png`);
    await renderCarouselProductSlide(deals[i], prodBuffers[i], i, deals.length, slideFile);
    carouselFiles.push(slideFile);
  }

  const finalVipFile = path.join(outDir, `carousel_0${deals.length + 2}_grupo_vip.png`);
  await renderCarouselVipFinalSlide(finalVipFile);
  carouselFiles.push(finalVipFile);

  // 3. Reels vertical MP4 via FFmpeg (opcional se ffmpeg existir)
  let reelsFile = null;
  if (opts.skipVideo !== true) {
    const mp4Target = path.join(outDir, 'reels_achadinhos_hoje.mp4');
    reelsFile = await buildReelsMp4FromStories(storyFiles, mp4Target);
  }

  // 4. Legendas & resposta pronta pro Direct
  const copyPack = buildInstagramCaptionsText(deals);
  const txtFile = path.join(outDir, 'legenda_e_direct.txt');
  fs.writeFileSync(txtFile, copyPack.fullDocument, 'utf8');

  // Espelha arquivos mais recentes em /latest/ para acesso rápido
  const allGenerated = [...storyFiles, ...carouselFiles, txtFile, ...(reelsFile ? [reelsFile] : [])];
  for (const src of allGenerated) {
    try {
      fs.copyFileSync(src, path.join(latestDir, path.basename(src)));
    } catch (_) {}
  }

  return {
    ok: true,
    date: dateFolder,
    outputDir: outDir,
    latestDir,
    dealCount: deals.length,
    deals: deals.map((d) => ({ store: d.storeName, title: d.title, price: fmtBRL(d.salePrice), discPct: d.discPct, url: d.url })),
    storyFiles,
    carouselFiles,
    reelsFile,
    captionsFile: txtFile,
    caption: copyPack.caption,
    directReply: copyPack.directReply
  };
}

if (require.main === module) {
  generateDailyInstagramPack()
    .then((res) => {
      console.log(JSON.stringify({
        ok: res.ok,
        outputDir: res.outputDir,
        dealCount: res.dealCount,
        stories: res.storyFiles.length,
        carousel: res.carouselFiles.length,
        reelsFile: res.reelsFile
      }, null, 2));
    })
    .catch((err) => {
      console.error('[InstagramPack] Erro:', err.message);
      process.exit(1);
    });
}

module.exports = {
  generateDailyInstagramPack,
  collectDailyInstagramDeals,
  buildInstagramCaptionsText,
  wrapLines,
  escXml
};
