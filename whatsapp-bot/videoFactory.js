/**
 * @file videoFactory.js — Fábrica de Vídeos Reels / TikTok / Shorts (1080x1920 H.264 + AAC)
 * @description Gera 3 vídeos verticais prontos para postar no Instagram Reels, TikTok, Shorts e Status:
 *   1. 01_Reels_Shopee_Achadinhos_Hoje.mp4    (Hook + 3 achados reais Shopee Open API + CTA "COMENTA QUERO")
 *   2. 02_Reels_Baratinhos_Amazon_ML.mp4      (Hook + 3 achados reais Amazon Prime & Mercado Livre + CTA)
 *   3. 03_Reels_Convite_Grupo_VIP.mp4         (Vídeo institucional fixável no perfil + prova real + QR Code)
 *   + LEGENDAS_PARA_POSTAR.txt                (3 legendas prontas + comentário fixado + resposta do Direct)
 *
 * Usa Sharp + FFmpeg (xfade suave + leve Ken Burns zoom + trilha eletrônica limpa sintetizada em AAC),
 * compatível 100% com Instagram Reels, TikTok, YouTube Shorts e WhatsApp Status (1080x1920, 30fps, yuv420p).
 */
'use strict';

require('./envLoader');

const fs = require('fs');
const path = require('path');
const os = require('os');
const axios = require('axios');
const QRCode = require('qrcode');
const sharp = require('sharp');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const {
  isShopeeApiConfigured,
  fetchExtraCommissionOffers,
  generateShortLink: generateShopeeShortLink
} = require('./shopeeApi');
const { fetchLiveAmazonDeals, fetchLiveMlDeals, parsePriceBRL } = require('./pechinchouCrawler');
const { isSafePublicUrlAsync, upgradeToHdImage } = require('./mirror');
const { cleanProductTitle } = require('./textSanitizer');
const { escXml, wrapLines } = require('./instagramPack');

const W = 1080;
const H = 1920;
const VIP_INVITE_CODE = process.env.WA_GROUP_INVITE_CODE || 'Lo3ONNfAXVh5cEe2Pg6gM7';
const VIP_INVITE_URL = `https://chat.whatsapp.com/${VIP_INVITE_CODE}`;
const DEFAULT_OUT_DIR = path.resolve(__dirname, '..', 'marketing', 'videos-prontos');
const ASSETS_DIR = path.join(DEFAULT_OUT_DIR, 'assets');

async function loadBackdropBuffer(fileName) {
  const full = path.join(ASSETS_DIR, fileName);
  if (!fs.existsSync(full)) return null;
  try {
    return await sharp(full).resize(W, H, { fit: 'cover' }).png().toBuffer();
  } catch (_) {
    return null;
  }
}

async function loadLogoBuffer(targetWidth = 250) {
  const full = path.join(ASSETS_DIR, 'logo_precosmart.jpg');
  if (!fs.existsSync(full)) return null;
  try {
    return await sharp(full).resize(targetWidth).png().toBuffer();
  } catch (_) {
    return null;
  }
}

async function renderLayeredCanvas(backdropBuf, overlayLayers, outPath) {
  const base = backdropBuf
    ? sharp(backdropBuf)
    : sharp({ create: { width: W, height: H, channels: 4, background: { r: 6, g: 10, b: 20, alpha: 1 } } });
  await base.composite(overlayLayers).png({ compressionLevel: 6 }).toFile(outPath);
}

const THEMES = {
  shopee: { label: 'SHOPEE OFICIAL', accent: '#EE4D2D', accentText: '#FFFFFF', secondary: '#FF8A00' },
  amazon: { label: 'AMAZON PRIME', accent: '#FF9900', accentText: '#0B1220', secondary: '#00A8E1' },
  ml:     { label: 'MERCADO LIVRE FULL', accent: '#FFE600', accentText: '#0B1220', secondary: '#3483FA' },
  vip:    { label: 'PREÇOSMART VIP', accent: '#FF6B2B', accentText: '#FFFFFF', secondary: '#10B981' }
};

function fmtBRL(num) {
  const n = Number(num) || 0;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
}

async function fetchImageBuf(url) {
  if (!url) return null;
  const hd = upgradeToHdImage(url) || url;
  try {
    if (!(await isSafePublicUrlAsync(hd))) return null;
    const res = await axios.get(hd, {
      responseType: 'arraybuffer',
      timeout: 9000,
      maxContentLength: 8 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36' },
      validateStatus: () => true
    });
    if (res.status < 200 || res.status >= 300 || !res.data || res.data.length < 2000) return null;
    const buf = Buffer.from(res.data);
    await sharp(buf).metadata();
    return buf;
  } catch (_) {
    return null;
  }
}

async function renderHookSlide({ pill, line1, line2, line3, badgePrice, accent, accentText, backdropBuf, logoBuf }, outPath) {
  const hasLogo = Boolean(logoBuf);
  const svg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <!-- Scrim escuro sutil para legibilidade maxima sobre o fundo 3D -->
    <rect width="${W}" height="${H}" fill="#050914" fill-opacity="0.34"/>
    <rect x="44" y="64" width="${W - 88}" height="${H - 128}" rx="46" fill="#070D1C" fill-opacity="0.46" stroke="${accent}" stroke-opacity="0.7" stroke-width="4"/>

    ${hasLogo ? '' : `<text x="540" y="235" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="900" fill="#FFFFFF" letter-spacing="8">PREÇOSMART</text>`}

    <rect x="175" y="340" width="730" height="74" rx="37" fill="${accent}"/>
    <text x="540" y="389" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="900" fill="${accentText}" letter-spacing="2">${escXml(pill)}</text>

    <text x="540" y="705" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="94" font-weight="900" fill="#FFFFFF">${escXml(line1)}</text>
    <text x="540" y="830" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="108" font-weight="900" fill="${accent}">${escXml(line2)}</text>
    ${line3 ? `<text x="540" y="945" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="52" font-weight="800" fill="#E2E8F0">${escXml(line3)}</text>` : ''}

    <rect x="185" y="1075" width="710" height="122" rx="61" fill="#10B981"/>
    <text x="540" y="1152" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="900" fill="#FFFFFF">${escXml(badgePrice)}</text>

    <rect x="200" y="1385" width="680" height="96" rx="48" fill="#0E172E" fill-opacity="0.9" stroke="${accent}" stroke-width="3"/>
    <text x="540" y="1447" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="800" fill="#FFFFFF">ASSISTA ATÉ O FINAL →</text>

    <text x="540" y="1685" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="700" fill="#CBD5E1">Ofertas verificadas em tempo real</text>
  </svg>`;

  const layers = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (logoBuf) {
    const meta = await sharp(logoBuf).metadata();
    layers.push({ input: logoBuf, top: 105, left: Math.round((W - (meta.width || 250)) / 2), blend: 'lighten' });
  }
  await renderLayeredCanvas(backdropBuf, layers, outPath);
}

async function renderDealSlide(deal, prodBuf, stepNum, totalSteps, backdropBuf, outPath) {
  const theme = THEMES[deal.storeKey] || THEMES.shopee;
  const titleLines = wrapLines(deal.title, 28, 2);
  const savings = deal.origPrice > deal.salePrice ? Number((deal.origPrice - deal.salePrice).toFixed(2)) : 0;
  const hasDisc = savings >= 1 && deal.discPct >= 5;

  const prodImg = prodBuf
    ? await sharp(prodBuf)
        .flatten({ background: '#ffffff' })
        .resize(780, 650, { fit: 'contain', background: '#ffffff' })
        .png()
        .toBuffer()
    : null;

  const baseSvg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#050914" fill-opacity="0.32"/>
    <rect x="42" y="56" width="${W - 84}" height="${H - 112}" rx="44" fill="#070D1C" fill-opacity="0.5" stroke="${theme.accent}" stroke-opacity="0.6" stroke-width="3"/>

    <rect x="200" y="135" width="680" height="68" rx="34" fill="${theme.accent}"/>
    <text x="540" y="180" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="${theme.accentText}" letter-spacing="2">ACHADO #0${stepNum} DE 0${totalSteps} • ${escXml(theme.label)}</text>

    <rect x="105" y="250" width="870" height="740" rx="40" fill="#FFFFFF"/>

    <text x="540" y="1085" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="900" fill="#FFFFFF">${escXml(titleLines[0])}</text>
    ${titleLines[1] ? `<text x="540" y="1142" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="800" fill="#E2E8F0">${escXml(titleLines[1])}</text>` : ''}

    <rect x="105" y="1195" width="870" height="305" rx="36" fill="#0E172E" fill-opacity="0.92" stroke="${theme.accent}" stroke-width="4"/>
    ${hasDisc ? `
      <text x="540" y="1265" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="38" font-weight="700" fill="#94A3B8" text-decoration="line-through">De ${escXml(fmtBRL(deal.origPrice))}</text>
    ` : `
      <text x="540" y="1265" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="32" font-weight="800" fill="#94A3B8">PREÇO ATIVO HOJE</text>
    `}
    <text x="540" y="1388" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="112" font-weight="900" fill="${theme.accent}">${escXml(fmtBRL(deal.salePrice))}</text>
    <rect x="245" y="1420" width="590" height="54" rx="27" fill="#10B981"/>
    <text x="540" y="1457" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="#FFFFFF">${hasDisc ? `ECONOMIZE ${escXml(fmtBRL(savings))} AGORA!` : 'LINK OFICIAL DIRETO NO APP!'}</text>

    <rect x="130" y="1565" width="820" height="92" rx="46" fill="#101B34" fill-opacity="0.94" stroke="#10B981" stroke-width="3"/>
    <text x="540" y="1624" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="32" font-weight="900" fill="#FFFFFF">COMENTA "QUERO" PARA RECEBER O LINK ▼</text>

    <text x="540" y="1745" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="700" fill="#CBD5E1">PREÇOSMART • Grupo VIP Grátis na Bio</text>
  </svg>`;

  const composites = [{ input: Buffer.from(baseSvg), top: 0, left: 0 }];
  if (prodImg) composites.push({ input: prodImg, top: 295, left: 150 });
  if (hasDisc) {
    const discSvg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <rect x="740" y="280" width="210" height="82" rx="24" fill="#EF4444"/>
      <text x="845" y="334" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="38" font-weight="900" fill="#FFFFFF">-${deal.discPct}% OFF</text>
    </svg>`;
    composites.push({ input: Buffer.from(discSvg), top: 0, left: 0 });
  }

  await renderLayeredCanvas(backdropBuf, composites, outPath);
}

async function renderMultiStoreBenefitSlide(backdropBuf, outPath) {
  const svg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#050914" fill-opacity="0.34"/>
    <rect x="44" y="64" width="${W - 88}" height="${H - 128}" rx="46" fill="#070D1C" fill-opacity="0.54" stroke="#FF6B2B" stroke-opacity="0.55" stroke-width="3"/>

    <text x="540" y="265" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="68" font-weight="900" fill="#FFFFFF">MONITORAMOS 24H</text>
    <text x="540" y="355" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="64" font-weight="900" fill="#FF7337">AS 3 MAIORES LOJAS</text>
    <text x="540" y="425" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="32" font-weight="600" fill="#CBD5E1">Só entra no grupo o que caiu de verdade</text>

    <rect x="100" y="510" width="880" height="270" rx="34" fill="#0F1A33" fill-opacity="0.92" stroke="#EE4D2D" stroke-width="4"/>
    <rect x="140" y="565" width="180" height="160" rx="28" fill="#EE4D2D"/>
    <text x="230" y="660" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="900" fill="#FFFFFF">-70%</text>
    <text x="360" y="635" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="900" fill="#FFFFFF">SHOPEE OFICIAL</text>
    <text x="360" y="695" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="600" fill="#CBD5E1">Achadinhos baratos + Frete Grátis</text>

    <rect x="100" y="835" width="880" height="270" rx="34" fill="#0F1A33" fill-opacity="0.92" stroke="#FFE600" stroke-width="4"/>
    <rect x="140" y="890" width="180" height="160" rx="28" fill="#FFE600"/>
    <text x="230" y="985" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="900" fill="#0B1220">FULL</text>
    <text x="360" y="960" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="900" fill="#FFFFFF">MERCADO LIVRE</text>
    <text x="360" y="1020" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="600" fill="#CBD5E1">Entrega no dia seguinte + cupons</text>

    <rect x="100" y="1160" width="880" height="270" rx="34" fill="#0F1A33" fill-opacity="0.92" stroke="#FF9900" stroke-width="4"/>
    <rect x="140" y="1215" width="180" height="160" rx="28" fill="#00A8E1"/>
    <text x="230" y="1308" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="900" fill="#FFFFFF">PRIME</text>
    <text x="360" y="1285" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="900" fill="#FFFFFF">AMAZON PRIME</text>
    <text x="360" y="1345" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="600" fill="#CBD5E1">Ofertas relâmpago a partir de R$ 16</text>

    <rect x="180" y="1540" width="720" height="94" rx="47" fill="#10B981"/>
    <text x="540" y="1600" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="900" fill="#FFFFFF">100% GRÁTIS NO WHATSAPP</text>
  </svg>`;

  await renderLayeredCanvas(backdropBuf, [{ input: Buffer.from(svg), top: 0, left: 0 }], outPath);
}

async function renderGridProofSlide(deals, prodBuffers, backdropBuf, outPath) {
  const svg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#050914" fill-opacity="0.34"/>
    <rect x="44" y="64" width="${W - 88}" height="${H - 128}" rx="46" fill="#070D1C" fill-opacity="0.54" stroke="#10B981" stroke-opacity="0.6" stroke-width="3"/>

    <rect x="200" y="135" width="680" height="66" rx="33" fill="#10B981"/>
    <text x="540" y="179" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="#FFFFFF" letter-spacing="2">OLHA O QUE SAIU HOJE NO GRUPO</text>

    <text x="540" y="305" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="70" font-weight="900" fill="#FFFFFF">PREÇOS REAIS</text>
    <text x="540" y="388" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="60" font-weight="900" fill="#FFE600">QUE SOMEM EM MINUTOS!</text>

    <rect x="100" y="460" width="420" height="470" rx="34" fill="#FFFFFF"/>
    <rect x="560" y="460" width="420" height="470" rx="34" fill="#FFFFFF"/>
    <rect x="100" y="975" width="420" height="470" rx="34" fill="#FFFFFF"/>
    <rect x="560" y="975" width="420" height="470" rx="34" fill="#FFFFFF"/>

    <text x="540" y="1590" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="900" fill="#FFFFFF">QUEM TÁ NO GRUPO PAGA MENOS!</text>
    <text x="540" y="1655" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="600" fill="#CBD5E1">Veja como entrar grátis agora →</text>
  </svg>`;

  const composites = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  const pos = [
    { left: 125, top: 485 },
    { left: 585, top: 485 },
    { left: 125, top: 1000 },
    { left: 585, top: 1000 }
  ];

  for (let i = 0; i < Math.min(4, deals.length); i++) {
    if (prodBuffers[i]) {
      const thumb = await sharp(prodBuffers[i])
        .flatten({ background: '#ffffff' })
        .resize(370, 340, { fit: 'contain', background: '#ffffff' })
        .png()
        .toBuffer();
      composites.push({ input: thumb, top: pos[i].top, left: pos[i].left });
    }
    const priceTag = `<svg width="370" height="72" xmlns="http://www.w3.org/2000/svg">
      <rect x="25" y="6" width="320" height="58" rx="29" fill="#0B1220"/>
      <text x="185" y="46" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="900" fill="#FFE600">${escXml(fmtBRL(deals[i].salePrice))}</text>
    </svg>`;
    composites.push({ input: Buffer.from(priceTag), top: pos[i].top + 355, left: pos[i].left });
  }

  await renderLayeredCanvas(backdropBuf, composites, outPath);
}

async function renderCtaOutroSlide({ accent, accentText, subtitle, backdropBuf, logoBuf }, outPath) {
  const qrBuf = await QRCode.toBuffer(VIP_INVITE_URL, {
    width: 420,
    margin: 2,
    color: { dark: '#0B1220', light: '#FFFFFF' }
  });

  const svg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#050914" fill-opacity="0.34"/>
    <rect x="44" y="64" width="${W - 88}" height="${H - 128}" rx="46" fill="#070D1C" fill-opacity="0.56" stroke="#10B981" stroke-width="4"/>

    <rect x="175" y="305" width="730" height="68" rx="34" fill="#10B981"/>
    <text x="540" y="350" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="#FFFFFF" letter-spacing="2">ENTRADA 100% GRÁTIS • VAGAS ABERTAS</text>

    <text x="540" y="510" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="84" font-weight="900" fill="#FFFFFF">COMENTA "QUERO"</text>
    <text x="540" y="610" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="82" font-weight="900" fill="${accent}">AQUI EMBAIXO ▼</text>
    <text x="540" y="685" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="700" fill="#CBD5E1">${escXml(subtitle)}</text>

    <rect x="305" y="750" width="470" height="470" rx="40" fill="#FFFFFF"/>

    <rect x="145" y="1285" width="790" height="128" rx="34" fill="${accent}"/>
    <text x="540" y="1341" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="900" fill="${accentText}">OU ENTRE PELO LINK NA BIO ▲</text>
    <text x="540" y="1387" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="800" fill="${accentText}">GRUPO VIP PREÇOSMART NO WHATSAPP</text>

    <text x="540" y="1535" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="700" fill="#E2E8F0">• Sem spam • Só links oficiais • 100% grátis •</text>
    <text x="540" y="1615" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="600" fill="#94A3B8">chat.whatsapp.com/${escXml(VIP_INVITE_CODE)}</text>
  </svg>`;

  const layers = [
    { input: Buffer.from(svg), top: 0, left: 0 },
    { input: qrBuf, top: 775, left: 330 }
  ];
  if (logoBuf) {
    const meta = await sharp(logoBuf).metadata();
    layers.push({ input: logoBuf, top: 100, left: Math.round((W - (meta.width || 220)) / 2), blend: 'lighten' });
  }
  await renderLayeredCanvas(backdropBuf, layers, outPath);
}

/**
 * Monta vídeo MP4 1080x1920 30fps com transições xfade suaves + leve movimento + trilha eletrônica limpa AAC.
 */
async function compileSlidesToReelsMp4(slides, outMp4Path) {
  const fadeDur = 0.45;
  const inputs = [];
  const filterParts = [];

  for (let i = 0; i < slides.length; i++) {
    const s = slides[i];
    // Entrada única de imagem PNG -> zoompan gera exatamente (duration * 30) frames sem multiplicar duração!
    inputs.push('-i', s.path);
    const frames = Math.round(s.duration * 30);
    filterParts.push(
      `[${i}:v]scale=1140:2026,zoompan=z='min(zoom+0.0005,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30,format=yuv420p,setsar=1,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`
    );
  }

  // Encadeia xfade suave entre cenas
  let prevLabel = 'v0';
  let accDur = slides[0].duration;
  const transitions = ['slideleft', 'smoothleft', 'fade', 'slideup'];
  for (let i = 1; i < slides.length; i++) {
    const offset = Number((accDur - fadeDur).toFixed(2));
    const tr = transitions[(i - 1) % transitions.length];
    const nextLabel = `xf${i}`;
    filterParts.push(`[${prevLabel}][v${i}]xfade=transition=${tr}:duration=${fadeDur}:offset=${offset}[${nextLabel}]`);
    prevLabel = nextLabel;
    accDur = accDur + slides[i].duration - fadeDur;
  }

  const totalDuration = Number(accDur.toFixed(2));

  // Sintetiza uma trilha moderna suave (acorde eletrônico pulsante em 120 BPM, volume agradável -16dB)
  // Assim o Reels já sai pronto com áudio limpo e livre de direitos autorais!
  const audioExpr =
    `0.16*(sin(2*PI*220*t)+0.6*sin(2*PI*277.18*t)+0.5*sin(2*PI*329.63*t))*(0.35+0.65*pow(sin(PI*2*t),2))` +
    `+0.20*sin(2*PI*110*t)*exp(-6*mod(t,0.5))`;
  inputs.push('-f', 'lavfi', '-t', String(totalDuration), '-i', `aevalsrc='${audioExpr}':s=44100:c=stereo`);
  const audioIdx = slides.length;
  filterParts.push(`[${audioIdx}:a]afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0.5, totalDuration - 0.8).toFixed(2)}:d=0.8[aout]`);

  // Aproveita recursos avançados do NVIDIA Studio Driver (Turing GTX 1660 SUPER NVENC):
  // preset p6 + tune hq + VBR controlado (6–10 Mbps) + Spatial AQ + Temporal AQ + B-frames (vídeos 1080p HD em ~6 MB!)
  const commonArgs = [
    '-y',
    ...inputs,
    '-filter_complex', filterParts.join(';'),
    '-map', `[${prevLabel}]`,
    '-map', '[aout]'
  ];
  const audioArgs = ['-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-movflags', '+faststart', outMp4Path];

  let encoderUsed = 'h264_nvenc';
  try {
    await execFileAsync('ffmpeg', [
      ...commonArgs,
      '-c:v', 'h264_nvenc',
      '-preset', 'p6',
      '-tune', 'hq',
      '-rc', 'vbr',
      '-cq', '21',
      '-b:v', '6M',
      '-maxrate', '10M',
      '-bufsize', '12M',
      '-spatial-aq', '1',
      '-temporal-aq', '1',
      '-bf', '2',
      '-profile:v', 'high',
      ...audioArgs
    ], { timeout: 60000 });
  } catch (_) {
    encoderUsed = 'libx264';
    await execFileAsync('ffmpeg', [
      ...commonArgs,
      '-c:v', 'libx264',
      '-profile:v', 'high',
      '-level', '4.1',
      '-preset', 'medium',
      '-crf', '21',
      '-maxrate', '8M',
      '-bufsize', '12M',
      ...audioArgs
    ], { timeout: 90000 });
  }

  return { path: outMp4Path, durationSec: totalDuration, encoder: encoderUsed };
}

/**
 * Gera os 3 vídeos Reels/TikTok/Shorts completos usando ofertas reais de hoje.
 */
async function generateReadyToPostVideos(opts = {}) {
  const outDir = opts.outputDir || DEFAULT_OUT_DIR;
  fs.mkdirSync(outDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'precosmart_reels_'));

  try {
    // 1. Coleta ofertas reais de hoje (Shopee Open API, Amazon Prime e Mercado Livre)
    const shopeeDeals = [];
    if (isShopeeApiConfigured()) {
      const rawShp = await fetchExtraCommissionOffers({ limit: 12, minCommissionRate: 0.08, minRating: 4.6, minSales: 25 });
      for (const it of rawShp) {
        if (shopeeDeals.length >= 3) break;
        const short = (await generateShopeeShortLink(it.productLink, ['precosmart', 'reels'], { skipExpand: true })) || it.offerLink;
        if (!short) continue;
        shopeeDeals.push({
          storeKey: 'shopee',
          storeName: 'Shopee Oficial',
          title: cleanProductTitle(it.title),
          salePrice: it.salePrice,
          origPrice: it.origPrice > it.salePrice ? it.origPrice : 0,
          discPct: it.discPct || 0,
          url: short,
          imageUrl: it.imageUrl
        });
      }
    }

    const rawAmz = await fetchLiveAmazonDeals({ limit: 6, maxFastTicket: 120 });
    const amzDeals = rawAmz
      .map((a) => {
        const sale = parsePriceBRL(a.priceCurrent) || 0;
        const orig = parsePriceBRL(a.priceOld) || 0;
        return sale > 0 && a.imageUrl ? {
          storeKey: 'amazon',
          storeName: 'Amazon Prime',
          title: cleanProductTitle(a.title),
          salePrice: sale,
          origPrice: orig > sale ? orig : 0,
          discPct: a.discountPercent || (orig > sale ? Math.round(((orig - sale) / orig) * 100) : 0),
          url: a.affiliateUrl,
          imageUrl: a.imageUrl
        } : null;
      })
      .filter(Boolean);

    const rawMl = await fetchLiveMlDeals({ limit: 6 });
    const mlDeals = rawMl
      .map((m) => {
        const sale = parsePriceBRL(m.priceCurrent) || 0;
        const orig = parsePriceBRL(m.priceOld) || 0;
        return sale > 0 && m.imageUrl ? {
          storeKey: 'ml',
          storeName: 'Mercado Livre',
          title: cleanProductTitle(m.title),
          salePrice: sale,
          origPrice: orig > sale ? orig : 0,
          discPct: m.discountPercent || (orig > sale ? Math.round(((orig - sale) / orig) * 100) : 0),
          url: m.affiliateUrl,
          imageUrl: m.imageUrl
        } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.salePrice - b.salePrice);

    const mixDeals = [
      ...(amzDeals.slice(0, 2)),
      ...(mlDeals.slice(0, 1))
    ].slice(0, 3);
    if (mixDeals.length < 3) {
      for (const extra of [...mlDeals.slice(1), ...shopeeDeals]) {
        if (mixDeals.length >= 3) break;
        mixDeals.push(extra);
      }
    }

    // Baixa todas as fotos necessárias em paralelo
    const allDeals = [...shopeeDeals, ...mixDeals];
    const uniqueUrls = [...new Set(allDeals.map((d) => d.imageUrl).filter(Boolean))];
    const imgMap = new Map();
    await Promise.all(uniqueUrls.map(async (u) => {
      imgMap.set(u, await fetchImageBuf(u));
    }));

    // Carrega os 3 fundos 3D cinematográficos + logo oficial PreçoSmart
    const [bgShopee, bgAmzMl, bgVip, logoHook, logoOutro] = await Promise.all([
      loadBackdropBuffer('bg_shopee_3d.jpg'),
      loadBackdropBuffer('bg_amazon_ml_3d.jpg'),
      loadBackdropBuffer('bg_vip_3d.jpg'),
      loadLogoBuffer(250),
      loadLogoBuffer(210)
    ]);

    const outputs = [];

    // ── VÍDEO 1: 3 ACHADINHOS SHOPEE DE HOJE ─────────────────────────────────
    if (shopeeDeals.length >= 2) {
      const minShp = Math.min(...shopeeDeals.map((d) => d.salePrice));
      const slides1 = [];
      const hook1 = path.join(tmpDir, 'v1_hook.png');
      await renderHookSlide({
        pill: 'ACHADINHOS SHOPEE DE HOJE',
        line1: `TOP ${shopeeDeals.length} OFERTAS`,
        line2: 'NA SHOPEE!',
        line3: 'Preços que caíram hoje',
        badgePrice: `A PARTIR DE ${fmtBRL(minShp)}`,
        accent: '#EE4D2D',
        accentText: '#FFFFFF',
        backdropBuf: bgShopee,
        logoBuf: logoHook
      }, hook1);
      slides1.push({ path: hook1, duration: 2.3 });

      for (let i = 0; i < shopeeDeals.length; i++) {
        const p = path.join(tmpDir, `v1_deal_${i}.png`);
        await renderDealSlide(shopeeDeals[i], imgMap.get(shopeeDeals[i].imageUrl), i + 1, shopeeDeals.length, bgShopee, p);
        slides1.push({ path: p, duration: 2.9 });
      }

      const outro1 = path.join(tmpDir, 'v1_outro.png');
      await renderCtaOutroSlide({
        accent: '#EE4D2D',
        accentText: '#FFFFFF',
        subtitle: 'que eu mando os links da Shopee no Direct!',
        backdropBuf: bgShopee,
        logoBuf: logoOutro
      }, outro1);
      slides1.push({ path: outro1, duration: 3.1 });

      const v1Path = path.join(outDir, '01_Reels_Shopee_Achadinhos_Hoje.mp4');
      const v1 = await compileSlidesToReelsMp4(slides1, v1Path);
      outputs.push({ id: 'shopee', ...v1, deals: shopeeDeals });
    }

    // ── VÍDEO 2: BARATINHOS AMAZON PRIME + MERCADO LIVRE ─────────────────────
    if (mixDeals.length >= 2) {
      const minMix = Math.min(...mixDeals.map((d) => d.salePrice));
      const slides2 = [];
      const hook2 = path.join(tmpDir, 'v2_hook.png');
      await renderHookSlide({
        pill: 'AMAZON PRIME + MERCADO LIVRE',
        line1: 'PARE DE PAGAR',
        line2: 'CARO HOJE!',
        line3: 'Frete rápido + desconto real',
        badgePrice: `A PARTIR DE ${fmtBRL(minMix)}`,
        accent: '#FFE600',
        accentText: '#0B1220',
        backdropBuf: bgAmzMl,
        logoBuf: logoHook
      }, hook2);
      slides2.push({ path: hook2, duration: 2.3 });

      for (let i = 0; i < mixDeals.length; i++) {
        const p = path.join(tmpDir, `v2_deal_${i}.png`);
        await renderDealSlide(mixDeals[i], imgMap.get(mixDeals[i].imageUrl), i + 1, mixDeals.length, bgAmzMl, p);
        slides2.push({ path: p, duration: 2.9 });
      }

      const outro2 = path.join(tmpDir, 'v2_outro.png');
      await renderCtaOutroSlide({
        accent: '#FFE600',
        accentText: '#0B1220',
        subtitle: 'que eu mando os links + Grupo VIP no Direct!',
        backdropBuf: bgAmzMl,
        logoBuf: logoOutro
      }, outro2);
      slides2.push({ path: outro2, duration: 3.1 });

      const v2Path = path.join(outDir, '02_Reels_Amazon_MercadoLivre_Hoje.mp4');
      const v2 = await compileSlidesToReelsMp4(slides2, v2Path);
      outputs.push({ id: 'amazon_ml', ...v2, deals: mixDeals });
    }

    // ── VÍDEO 3: VÍDEO CONVITE GRUPO VIP (PARA FIXAR NO PERFIL / STORIES) ────
    const gridDeals = [shopeeDeals[0], shopeeDeals[1], amzDeals[0], mlDeals[0]].filter(Boolean).slice(0, 4);
    const gridBufs = gridDeals.map((d) => imgMap.get(d.imageUrl));
    const slides3 = [];

    const hook3 = path.join(tmpDir, 'v3_hook.png');
    await renderHookSlide({
      pill: 'GRUPO VIP GRATUITO NO WHATSAPP',
      line1: 'CANSADO DE',
      line2: 'PAGAR CARO?',
      line3: 'Descubra descontos de até 70%',
      badgePrice: 'ENTRADA 100% GRÁTIS',
      accent: '#FF6B2B',
      accentText: '#FFFFFF',
      backdropBuf: bgVip,
      logoBuf: logoHook
    }, hook3);
    slides3.push({ path: hook3, duration: 2.4 });

    const ben3 = path.join(tmpDir, 'v3_benefits.png');
    await renderMultiStoreBenefitSlide(bgVip, ben3);
    slides3.push({ path: ben3, duration: 2.9 });

    if (gridDeals.length >= 2) {
      const grid3 = path.join(tmpDir, 'v3_grid.png');
      await renderGridProofSlide(gridDeals, gridBufs, bgVip, grid3);
      slides3.push({ path: grid3, duration: 2.9 });
    }

    const outro3 = path.join(tmpDir, 'v3_outro.png');
    await renderCtaOutroSlide({
      accent: '#FF6B2B',
      accentText: '#FFFFFF',
      subtitle: 'para receber o convite VIP grátis agora!',
      backdropBuf: bgVip,
      logoBuf: logoOutro
    }, outro3);
    slides3.push({ path: outro3, duration: 3.2 });

    const v3Path = path.join(outDir, '03_Reels_Convite_Grupo_VIP_PrecoSmart.mp4');
    const v3 = await compileSlidesToReelsMp4(slides3, v3Path);
    outputs.push({ id: 'vip_invite', ...v3, deals: gridDeals });

    // ── LEGENDAS & RESPOSTAS PRONTAS PARA OS 3 VÍDEOS ────────────────────────
    const fmtList = (list) => list.map((d, i) => `${i + 1}️⃣ ${d.title} — ${fmtBRL(d.salePrice)} (${d.storeName})`).join('\n');
    const fmtDirect = (list) => list.map((d, i) => `*${i + 1}. ${d.title}* (${fmtBRL(d.salePrice)})\n🔗 ${d.url}`).join('\n\n');

    const captionsText = [
      '==================================================================',
      'VÍDEO 1: 01_Reels_Shopee_Achadinhos_Hoje.mp4',
      '==================================================================',
      'LEGENDA:',
      `🔥 TOP ${shopeeDeals.length} ACHADINHOS DA SHOPEE QUE CAÍRAM DE PREÇO HOJE! 🚨\n\n${fmtList(shopeeDeals)}\n\n💬 COMENTA "QUERO" AQUI EMBAIXO que eu te mando todos os links oficiais + convite GRÁTIS pro Grupo VIP no Direct! 👇\n\n📲 Link do Grupo VIP também na BIO!\n#achadinhosshopee #shopee #promocoes #ofertasdodia #precosmart`,
      '',
      'RESPOSTA DO DIRECT (VÍDEO 1):',
      `Oi! 🔥 Aqui estão os links oficiais da Shopee de hoje:\n\n${fmtDirect(shopeeDeals)}\n\n🎁 Entre GRÁTIS no Grupo VIP para receber antes do preço subir:\n👉 ${VIP_INVITE_URL}`,
      '',
      '==================================================================',
      'VÍDEO 2: 02_Reels_Amazon_MercadoLivre_Hoje.mp4',
      '==================================================================',
      'LEGENDA:',
      `⚡ PARE DE PAGAR CARO! ACHADOS DE HOJE NA AMAZON PRIME E MERCADO LIVRE 🔥\n\n${fmtList(mixDeals)}\n\n💬 COMENTA "QUERO" que eu envio os links diretos no seu Direct agora! 👇\n\n📲 Quer receber todo dia no WhatsApp? Link GRÁTIS na BIO!\n#amazonbrasil #mercadolivre #ofertas #promocao #descontos #precosmart`,
      '',
      'RESPOSTA DO DIRECT (VÍDEO 2):',
      `Oi! ⚡ Aqui estão os links oficiais que você pediu:\n\n${fmtDirect(mixDeals)}\n\n🎁 Entre GRÁTIS no Grupo VIP PreçoSmart:\n👉 ${VIP_INVITE_URL}`,
      '',
      '==================================================================',
      'VÍDEO 3: 03_Reels_Convite_Grupo_VIP_PrecoSmart.mp4 (FIXE NO PERFIL!)',
      '==================================================================',
      'LEGENDA:',
      `🚨 CANSADO DE PAGAR CARO NA SHOPEE, MERCADO LIVRE E AMAZON?\n\nNosso sistema monitora os preços 24h por dia e avisa no WhatsApp assim que o preço despenca de verdade (até 70% OFF + cupons relâmpago)!\n\n✅ 100% GRATUITO\n✅ Sem spam (grupo fechado só com ofertas)\n✅ Links oficiais direto no App da loja\n\n💬 COMENTA "QUERO" ou toque no LINK DA BIO para entrar agora! 👇\n#precosmart #achadinhos #cupons #promocoes #economizar #grupodeofertas`,
      '',
      'RESPOSTA DO DIRECT (VÍDEO 3):',
      `Oi! 🎉 Seja bem-vindo ao PreçoSmart!\n\nAqui está seu convite 100% GRATUITO para entrar no Grupo VIP de Ofertas:\n👉 ${VIP_INVITE_URL}\n\nFixe o grupo no topo do WhatsApp pra não perder os achados de até 70% OFF! 🔥`
    ].join('\n');

    const captionsFile = path.join(outDir, 'LEGENDAS_PARA_POSTAR.txt');
    fs.writeFileSync(captionsFile, captionsText, 'utf8');

    return { ok: true, outputDir: outDir, videos: outputs, captionsFile };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) {
  generateReadyToPostVideos()
    .then((res) => {
      console.log(JSON.stringify({
        ok: res.ok,
        outputDir: res.outputDir,
        captionsFile: res.captionsFile,
        videos: res.videos.map((v) => ({
          id: v.id,
          file: path.basename(v.path),
          durationSec: v.durationSec,
          encoder: v.encoder,
          deals: v.deals.length
        }))
      }, null, 2));
    })
    .catch((err) => {
      console.error('[VideoFactory] Erro:', err.message);
      process.exit(1);
    });
}

module.exports = { generateReadyToPostVideos };
