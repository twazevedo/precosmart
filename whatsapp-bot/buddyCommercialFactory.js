'use strict';

/**
 * Fábrica de Comercial Animado VIRAL PRO — "Thiago & Smartinho" (9:16 • 1080×1920 • 30fps)
 * -----------------------------------------------------------------------------------------
 * Padrão agência de alta retenção para Instagram Reels, TikTok e YouTube Shorts (~32–36s):
 *   - THIAGO (personagem 3D Pixar, voz natural PT-BR ágil e entusiasmada)
 *   - SMARTINHO (mascote robô 3D do PreçoSmart, voz robótica alegre PT-BR)
 *
 * Recursos profissionais integrados:
 *   - Roteiro Open Loop (gancho explosivo nos primeiros 2s prometendo o destaque #3)
 *   - Curadoria automática dos 3 produtos MAIS PROCURADOS ao vivo (3 lojas oficiais diferentes)
 *   - Visual 100% limpo estilo TV/Pixar (SEM legendas de fala queimadas e SEM selos de locutor)
 *   - Barra de progresso neon animada no topo + selos de prova social/cupom + títulos ortograficamente limpos
 *   - Sonoplastia completa: Sub-Impact no hook, Whoosh nas transições, Ka-Ching nos preços
 *   - Trilha Pop-Tech 128 BPM (progressão D-A-Bm-G) com sidechain auto-ducking automático pela voz
 *   - Masterização Broadcast EBU R128 (-14 LUFS / -1.5 dBTP) padrão Reels/TikTok
 *   - Renderização por hardware NVIDIA GTX 1660 SUPER (h264_nvenc P6 HQ + Spatial/Temporal AQ)
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const axios = require('axios');
const sharp = require('sharp');
const QRCode = require('qrcode');
const { execFile } = require('child_process');
const { promisify } = require('util');

require('./envLoader');

const {
  isShopeeApiConfigured,
  fetchExtraCommissionOffers,
  generateShortLink: generateShopeeShortLink
} = require('./shopeeApi');
const { fetchLiveAmazonDeals, fetchLiveMlDeals, fetchStorePromos } = require('./pechinchouCrawler');
const { upgradeToHdImage } = require('./mirror');
const { cleanProductTitle } = require('./textSanitizer');
const { escXml, wrapLines } = require('./instagramPack');
const { getActivePromoEvent } = require('./configLoader');

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(REPO_ROOT, 'marketing', 'videos-prontos');
const ASSETS_DIR = path.join(OUT_DIR, 'assets');
const TTS_SCRIPT = path.join(__dirname, 'scripts', 'tts_commercial.py');
const GROUP_LINK = process.env.GROUP_INVITE_LINK || 'https://chat.whatsapp.com/Lo3ONNfAXVh5cEe2Pg6gM7';

const W = 1080;
const H = 1920;

const STORE_THEMES = {
  shopee: { label: 'SHOPEE OFICIAL', accent: '#EE4D2D', accent2: '#FF8A00' },
  magalu: { label: 'MAGALU OFICIAL', accent: '#0086FF', accent2: '#38BDF8' },
  kabum: { label: 'KABUM!', accent: '#FF6500', accent2: '#FFA726' },
  amazon: { label: 'AMAZON PRIME', accent: '#FF9900', accent2: '#FFD166' },
  ml: { label: 'MERCADO LIVRE', accent: '#FFE600', accent2: '#22C55E' }
};

const HIGH_DEMAND_PRODUCT_RX = /\b(iphone|galaxy|smartphone|motorola\s+edge|air\s*fryer|airfryer|smart\s*tv|notebook|playstation|ps5|echo\s*(dot|show)|alexa|kindle|smartwatch|monitor\s*gamer|headset\s*gamer|teclado\s*mec[aâ]nico|kit\s*gamer|starlink|fechadura\s*digital|t[eê]nis\s*(nike|puma|adidas|olympikus)|caixa\s*de\s*som|ventilador|geladeira|lavadora|creatina|whey)\b/i;
const TOP_BRAND_RX = /\b(apple|iphone|samsung|galaxy|motorola|philco|brit[aâ]nia|mondial|arno|philips|sony|playstation|lg|dell|alienware|vaio|redragon|jbl|puma|nike|adidas|electrolux|brastemp|consul|midea|kabum!?\s*smart|starlink|dark\s*lab|elseve|stanley|xiaomi)\b/i;
const LOW_DEMAND_OR_BLOCKED_RX = /\b(vinho|malbec|cabernet|whisky|vodka|cerveja|gin|espumante|soprador\s*t[eé]rmico|camiseta\s*xadrez|palmilha|caneta|forro\s*de\s*papel|forma\s*de\s*silicone|coador|chaleira\s*misturadora|leite\s*uht|ketchup|fralda|arara|saco\s*lavar|spray\s*limpa|alaxe|brinquedo\s*infantil|copo\s*com\s*canudo|aparelho\s*de\s*depilar)\b/i;
const COMPETITOR_COUPON_RX = /(pechinchou|pelando|promobit|gatry|descontou)/i;

function sanitizePromoCoupon(raw) {
  const c = String(raw || '').trim().toUpperCase();
  if (!c || c.length < 3 || c.length > 24 || /\s/.test(c)) return '';
  if (COMPETITOR_COUPON_RX.test(c)) return '';
  return c;
}

function polishDisplayTitle(raw) {
  return cleanProductTitle(raw)
    .replace(/(\d+),\s+(\d+)/g, '$1,$2')
    .replace(/\bRgb\b/g, 'RGB')
    .replace(/\bPc\b/g, 'PC')
    .replace(/\bUsb\b/g, 'USB')
    .replace(/\bApp\b/g, 'APP')
    .replace(/\bLed\b/g, 'LED')
    .replace(/\bTv\b/g, 'TV')
    .replace(/\bSsd\b/g, 'SSD')
    .replace(/\bRam\b/g, 'RAM')
    .replace(/\b5g\b/g, '5G')
    .replace(/\b4k\b/g, '4K')
    .replace(/\bFull\s+Hd\b/gi, 'Full HD')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreMostWantedDeal(deal) {
  const title = String(deal?.title || '');
  const sale = Number(deal?.salePrice) || 0;
  const disc = Number(deal?.discPct) || 0;
  const sales = Number(deal?.sales) || 0;
  if (!title || sale < 35 || disc > 82 || LOW_DEMAND_OR_BLOCKED_RX.test(title)) return -999;

  let score = disc * 1.4;
  if (HIGH_DEMAND_PRODUCT_RX.test(title)) score += 65;
  if (TOP_BRAND_RX.test(title)) score += 35;
  if (/\b(iphone|air\s*fryer|airfryer|galaxy|smart\s*tv|playstation|ps5|echo\s*dot)\b/i.test(title)) score += 28;
  if (sales >= 5000) score += 32;
  else if (sales >= 1000) score += 20;
  else if (sales >= 200) score += 10;
  if (deal?.coupon) score += 10;
  if (deal?.origPrice > sale) score += 12;
  if (/\b(capinha|pel[ií]cula|cabo\s*usb|carregador\s*lightning|suporte|adaptador)\b/i.test(title)) score -= 45;
  return score;
}

function getDealCategory(title) {
  const t = String(title || '').toLowerCase();
  if (/iphone/.test(t)) return 'apple';
  if (/(smartphone|galaxy|motorola|redmi|poco)/.test(t)) return 'android';
  if (/(air\s*fryer|airfryer|cafeteira|geladeira|lavadora|fog[aã]o|ventilador)/.test(t)) return 'casa';
  if (/(fechadura|starlink|echo|alexa)/.test(t)) return 'smart_home';
  if (/(notebook|monitor|teclado|mouse|headset|kit\s*gamer|ps5|playstation|controle)/.test(t)) return 'tech_gamer';
  if (/(t[eê]nis|mochila|rel[oó]gio|perfume)/.test(t)) return 'moda';
  if (/(creatina|whey)/.test(t)) return 'suplemento';
  return 'geral';
}

async function verifyUrlMatchesDeal(url, title) {
  try {
    const r = await axios.get(url, { maxRedirects: 0, validateStatus: () => true, timeout: 7000 });
    const target = decodeURIComponent(String(r.headers?.location || url)).toLowerCase();
    const tokens = String(title || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !/^(para|com|sem|preto|branco|azul|rosa|masculino|feminino|original)$/.test(w));
    if (tokens.length === 0) return true;
    const slug = target.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (slug.includes('/p/') || slug.includes('/produto/') || slug.includes('mercadolivre.com.br') || slug.includes('magazinevoce.com.br')) {
      const hits = tokens.filter((tk) => slug.includes(tk)).length;
      return hits >= 1;
    }
    return true;
  } catch (_) {
    return true;
  }
}

function fmtBRL(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return 'R$ 0,00';
  return `R$ ${num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function pronounEsseEssa(title) {
  return /^(air\s*fryer|airfryer|geladeira|lavadora|fechadura|caixa|mochila|creatina|smart\s*tv|tv|cafeteira|fritadeira|camiseta)/i.test(String(title || '').trim())
    ? 'essa'
    : 'esse';
}

function parsePriceBRL(str) {
  const m = String(str || '').match(/(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2}))?/);
  if (!m) return 0;
  return parseFloat(`${m[1].replace(/\./g, '')}.${m[2] || '00'}`);
}

function priceToSpeech(num, compact = false) {
  const val = Number(num) || 0;
  const reais = Math.floor(val);
  const centavos = Math.round((val - reais) * 100);
  if (compact || centavos === 0) return `${reais} reais`;
  return `${reais} e ${centavos}`;
}

function shortSpeechTitle(raw, maxWords = 4) {
  const clean = polishDisplayTitle(raw)
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(\d+)\s*L\b/gi, '$1 litros')
    .replace(/\b(\d+)\s*GB\b/gi, '$1 gigas')
    .replace(/\b(\d+)\s*g\b/gi, '$1 gramas')
    .replace(/\b\d+\s?(ml|mg|kg|un|unidades|cm|mm|pcs|peças|w|watts|v|ram)\b/gi, '')
    .replace(/\b(PAF\w+|BFR\w+|CFI-\w+|AW\w+|SM-\w+|BRM\w+|CRB\w+|Delta-\w+|Ksfd\w+)\b/gi, '')
    .replace(/^smartphone\s+/i, '')
    .replace(/\b(simple\s+access|preto|branco|cinza|azul|rosa|100%\s*pura|surround)\b/gi, '')
    .replace(/[-–|/,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = clean.split(' ').filter(Boolean);
  return words.slice(0, maxWords).join(' ');
}

function hookProductLabel(deal) {
  const t = String(deal?.title || '');
  if (/iphone/i.test(t)) return 'iPhone original';
  if (/samsung\s+galaxy/i.test(t)) return 'Celular Samsung Galaxy';
  if (/motorola\s+edge/i.test(t)) return 'Motorola 5G';
  if (/air\s*fryer|airfryer/i.test(t)) return 'Air Fryer Oven';
  if (/fechadura\s*digital/i.test(t)) return 'Fechadura Digital biométrica';
  if (/smart\s*tv/i.test(t)) return 'Smart TV 4K';
  if (/headset\s*gamer/i.test(t)) return 'Headset Gamer 7.1';
  return shortSpeechTitle(t, 3);
}

async function fetchImageBuf(url) {
  try {
    if (!url) return null;
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 12000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36' }
    });
    const buf = Buffer.from(res.data);
    return buf.length > 500 ? buf : null;
  } catch (_) {
    return null;
  }
}

async function probeDuration(filePath) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath
  ]);
  const dur = parseFloat(String(stdout || '').trim());
  return Number.isFinite(dur) && dur > 0 ? dur : 3.0;
}

/**
 * Cabeçalho superior limpo e discreto da marca (abaixo da barra de progresso neon).
 */
function buildBrandHeaderSvg(badgeRight) {
  return `
    <rect x="52" y="76" width="320" height="58" rx="29" fill="rgba(7,11,26,0.88)" stroke="#FF7337" stroke-width="2.5"/>
    <text x="212" y="114" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="900" fill="#FFFFFF" letter-spacing="1.2">PREÇOSMART VIP</text>

    <rect x="698" y="76" width="330" height="58" rx="29" fill="rgba(7,11,26,0.88)" stroke="rgba(255,255,255,0.28)" stroke-width="2.5"/>
    <text x="863" y="114" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="23" font-weight="900" fill="#FFE600" letter-spacing="1">${escXml(badgeRight)}</text>
  `;
}

/**
 * Cena 1 — Hook Explosivo (Thiago em choque + Smartinho curioso).
 */
async function renderBuddyScene1Shock(outPath, promoEvent, maxDisc) {
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_01_shock.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const rightBadge = promoEvent?.active ? `ESPECIAL ${promoEvent.tag}` : 'ALERTA DE PREÇO';
  const bannerTxt = promoEvent?.active
    ? `ALERTA ${promoEvent.tag} • ATÉ -${maxDisc}% OFF HOJE!`
    : `QUEDA HISTÓRICA • ATÉ -${maxDisc}% OFF HOJE!`;

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.90"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="alertGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#DC2626"/>
        <stop offset="50%" stop-color="#EF4444"/>
        <stop offset="100%" stop-color="#EA580C"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="320" fill="url(#topFade)"/>

    ${buildBrandHeaderSvg(rightBadge)}

    <rect x="86" y="164" width="908" height="76" rx="38" fill="url(#alertGrad)" stroke="#FEF08A" stroke-width="3.5"/>
    <text x="540" y="213" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="31" font-weight="900" fill="#FFFFFF" letter-spacing="1.2">${escXml(bannerTxt)}</text>
  </svg>`;

  await sharp(base)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cena 2 — Smartinho abrindo o radar ao vivo com sacolas holográficas.
 */
async function renderBuddyScene2Banter(outPath, promoEvent) {
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_02_banter.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const rightBadge = promoEvent?.active ? `TOP 3 DO ${promoEvent.tag}` : 'TOP 3 DE HOJE';
  const subBanner = 'OS 3 MAIS PROCURADOS • VAI ESGOTAR!';

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.90"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="320" fill="url(#topFade)"/>

    ${buildBrandHeaderSvg(rightBadge)}

    <rect x="96" y="164" width="888" height="72" rx="36" fill="rgba(11,18,38,0.92)" stroke="#FFE600" stroke-width="3.5"/>
    <text x="540" y="211" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="29" font-weight="900" fill="#FFE600" letter-spacing="1.2">${escXml(subBanner)}</text>
  </svg>`;

  await sharp(base)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cenas 3, 4 e 5 — Vitrine Premium estilo agência com Thiago & Smartinho apontando pro card!
 */
async function renderBuddyDealScene(deal, prodBuf, index, total, outPath, promoEvent) {
  const theme = STORE_THEMES[deal.storeKey] || STORE_THEMES.shopee;
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_03_present.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const photoBox = 372;
  let productLayer = null;
  if (prodBuf) {
    try {
      productLayer = await sharp(prodBuf)
        .resize(photoBox, photoBox, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
        .png()
        .toBuffer();
    } catch (_) {
      productLayer = null;
    }
  }

  const titleLines = wrapLines(deal.title, 36, 2);
  const hasOld = deal.origPrice > deal.salePrice;
  const savings = hasOld ? deal.origPrice - deal.salePrice : 0;
  const discText = deal.discPct >= 5 ? `-${deal.discPct}% OFF` : 'PREÇO RELÂMPAGO';

  let proofPill = 'VERIFICADO NO RADAR AO VIVO';
  if (deal.coupon) {
    proofPill = `CUPOM OFICIAL: ${deal.coupon}`;
  } else if (deal.sales >= 500) {
    proofPill = `MAIS VENDIDO • +${deal.sales.toLocaleString('pt-BR')} PEDIDOS`;
  } else if (savings >= 150) {
    proofPill = 'MAIOR QUEDA DE PREÇO HOJE';
  }

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="priceGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${theme.accent}"/>
        <stop offset="100%" stop-color="${theme.accent2}"/>
      </linearGradient>
      <linearGradient id="cardBg" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="rgba(12,19,42,0.96)"/>
        <stop offset="100%" stop-color="rgba(7,11,26,0.95)"/>
      </linearGradient>
    </defs>

    ${buildBrandHeaderSvg(promoEvent?.active ? `${promoEvent.tag} • ${index} DE ${total}` : `TOP ${index} DE ${total}`)}

    <!-- Sombra suave + Card Glassmorphism luminoso (y: 168..1084) -->
    <rect x="82" y="182" width="936" height="908" rx="46" fill="rgba(0,0,0,0.48)"/>
    <rect x="72" y="168" width="936" height="908" rx="46" fill="url(#cardBg)" stroke="${theme.accent}" stroke-width="5"/>

    <!-- Selos loja + desconto elétrico -->
    <rect x="114" y="206" width="420" height="58" rx="29" fill="${theme.accent}"/>
    <text x="324" y="245" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="900" fill="${deal.storeKey === 'ml' ? '#111827' : '#FFFFFF'}" letter-spacing="0.8">${escXml(theme.label)}</text>

    <rect x="668" y="206" width="298" height="58" rx="29" fill="#16A34A" stroke="#86EFAC" stroke-width="2.5"/>
    <text x="817" y="245" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="29" font-weight="900" fill="#FFFFFF">${escXml(discText)}</text>

    <!-- Moldura branca premium da foto HD do produto -->
    <rect x="325" y="286" width="430" height="404" rx="34" fill="#FFFFFF"/>

    <!-- Selo de prova social / cupom -->
    <rect x="240" y="706" width="600" height="42" rx="21" fill="rgba(255,230,0,0.14)" stroke="rgba(255,230,0,0.55)" stroke-width="2"/>
    <text x="540" y="734" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="900" fill="#FFE600" letter-spacing="0.8">${escXml(proofPill)}</text>

    <!-- Título do produto limpo em até 2 linhas -->
    <text x="540" y="794" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="900" fill="#FFFFFF">${escXml(titleLines[0] || '')}</text>
    ${titleLines[1] ? `<text x="540" y="838" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="31" font-weight="700" fill="#CBD5E1">${escXml(titleLines[1])}</text>` : ''}

    <!-- Barra de preço de alto contraste -->
    <rect x="116" y="868" width="848" height="176" rx="34" fill="url(#priceGrad)"/>
    ${hasOld
      ? `<text x="540" y="908" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="800" fill="${deal.storeKey === 'ml' ? '#1F2937' : '#FFF7ED'}" text-decoration="line-through">De ${escXml(fmtBRL(deal.origPrice))}</text>`
      : `<text x="540" y="908" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="800" fill="${deal.storeKey === 'ml' ? '#1F2937' : '#FFF7ED'}">MENOR PREÇO DO RADAR HOJE</text>`}
    <text x="540" y="988" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${deal.salePrice >= 1000 ? 72 : 80}" font-weight="900" fill="${deal.storeKey === 'ml' ? '#0F172A' : '#FFFFFF'}">${escXml(fmtBRL(deal.salePrice))}</text>
    ${savings >= 5
      ? `<text x="540" y="1028" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="${deal.storeKey === 'ml' ? '#111827' : '#FEF08A'}">${deal.coupon ? `CUPOM ${escXml(deal.coupon)} • ` : ''}ECONOMIZE ${escXml(fmtBRL(savings))} HOJE!</text>`
      : (deal.coupon ? `<text x="540" y="1028" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="${deal.storeKey === 'ml' ? '#111827' : '#FEF08A'}">USE O CUPOM ${escXml(deal.coupon)} HOJE!</text>` : '')}
  </svg>`;

  const composites = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (productLayer) {
    composites.push({ input: productLayer, top: 302, left: 354 });
  }

  await sharp(base)
    .composite(composites)
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cenas 6 e 7 — Final festivo de conversão + compartilhamento com QR Code VIP oficial!
 */
async function renderBuddySceneFinale(outPath, promoEvent) {
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_04_finale.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const qrBuf = await QRCode.toBuffer(GROUP_LINK, {
    width: 300,
    margin: 2,
    color: { dark: '#0B1226', light: '#FFFFFF' }
  });

  const rightBadge = promoEvent?.active ? `GRUPO VIP ${promoEvent.tag}` : 'ENTRADA 100% GRÁTIS';
  const headline = promoEvent?.active ? `GARANTE O ${promoEvent.tag} AGORA!` : 'ECONOMIZE TODO DIA!';

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.90"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
    </defs>

    <rect x="0" y="0" width="${W}" height="320" fill="url(#topFade)"/>

    ${buildBrandHeaderSvg(rightBadge)}

    <text x="540" y="232" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="900" fill="#FFE600" letter-spacing="1.2">${escXml(headline)}</text>

    <!-- Painel inferior VIP posicionado onde Thiago e Smartinho apontam (y: 1245..1820) -->
    <rect x="64" y="1245" width="952" height="575" rx="44" fill="rgba(9,14,32,0.96)" stroke="#FFE600" stroke-width="5"/>

    <rect x="108" y="1286" width="490" height="54" rx="27" fill="#22C55E"/>
    <text x="353" y="1322" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="900" fill="#052E16">100% GRÁTIS NO WHATSAPP</text>

    <text x="114" y="1418" font-family="Segoe UI, Arial, sans-serif" font-size="54" font-weight="900" fill="#FFFFFF">COMENTA</text>
    <text x="114" y="1496" font-family="Segoe UI, Arial, sans-serif" font-size="72" font-weight="900" fill="#FF7337">"QUERO"!</text>
    <text x="114" y="1556" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="700" fill="#CBD5E1">Links oficiais no seu Direct</text>
    <text x="114" y="1596" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="800" fill="#FFE600">ou clique no LINK DA BIO!</text>

    <rect x="114" y="1632" width="484" height="52" rx="26" fill="rgba(56,189,248,0.16)" stroke="#38BDF8" stroke-width="2"/>
    <text x="356" y="1666" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="900" fill="#38BDF8">ENVIE PRO AMIGO QUE AMA OFERTA</text>

    <rect x="114" y="1706" width="484" height="66" rx="33" fill="#EE4D2D"/>
    <text x="356" y="1749" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="900" fill="#FFFFFF">GRUPO VIP PREÇOSMART</text>

    <!-- QR Code VIP oficial -->
    <rect x="646" y="1320" width="324" height="324" rx="28" fill="#FFFFFF"/>
    <text x="808" y="1696" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="#38BDF8">ESCANEIE O QR VIP</text>
    <text x="808" y="1736" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" fill="#94A3B8">GRUPO VIP OFICIAL</text>
  </svg>`;

  await sharp(base)
    .composite([
      { input: Buffer.from(svg), top: 0, left: 0 },
      { input: qrBuf, top: 1332, left: 658 }
    ])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Gera um arquivo WAV temporário de efeito sonoro sintetizado para precisão de estúdio.
 */
async function buildSfxAssets(tmpDir) {
  const impactWav = path.join(tmpDir, 'sfx_impact.wav');
  const whooshWav = path.join(tmpDir, 'sfx_whoosh.wav');
  const chingWav = path.join(tmpDir, 'sfx_ching.wav');

  await Promise.all([
    // 1. Sub-impact / Boom cinematográfico para o gancho (0.45s)
    execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-t', '0.45',
      '-i', `aevalsrc='0.52*sin(2*PI*(115-70*t)*t)*exp(-7*t)+0.18*sin(2*PI*220*t)*exp(-14*t)':s=44100:c=stereo`,
      '-af', 'afade=t=in:st=0:d=0.01,afade=t=out:st=0.25:d=0.20',
      impactWav
    ]),
    // 2. Whoosh eletrônico suave para cortes de cena (0.28s)
    execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-t', '0.28',
      '-i', 'anoisesrc=d=0.28:c=pink:r=44100:a=0.45',
      '-af', 'bandpass=f=1100:w=1600,afade=t=in:st=0:d=0.10,afade=t=out:st=0.14:d=0.14,aformat=channel_layouts=stereo',
      whooshWav
    ]),
    // 3. Ka-Ching / Sino cristalino para revelação de preço (0.55s)
    execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-t', '0.55',
      '-i', `aevalsrc='0.28*sin(2*PI*1567.98*t)*exp(-8*t)+0.22*sin(2*PI*2349.32*t)*exp(-10*t)+0.14*sin(2*PI*3135.96*t)*exp(-13*t)+0.18*sin(2*PI*2093.00*max(0,t-0.06))*exp(-9*max(0,t-0.06))*gt(t,0.06)':s=44100:c=stereo`,
      '-af', 'afade=t=in:st=0:d=0.005,afade=t=out:st=0.35:d=0.20',
      chingWav
    ])
  ]);

  return { impactWav, whooshWav, chingWav };
}

/**
 * Gera o comercial animado VIRAL PRO "Thiago & Smartinho" (~32–36s),
 * com curadoria de produtos mais procurados, Open Loop, SFX, auto-ducking e GTX 1660 SUPER NVENC.
 */
async function buildBuddyDialogueCommercial() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'precosmart_buddy_'));
  const promoEvent = getActivePromoEvent();
  const is1212 = promoEvent.active && promoEvent.id === '12.12';

  try {
    // 1. Coleta os produtos MAIS PROCURADOS das maiores lojas oficiais
    const candidates = [];

    // 1A. Shopee API — busca sequencial em best-sellers + fallback geral sem keyword (nunca falha!)
    if (isShopeeApiConfigured()) {
      const topShopeeQueries = ['airfryer', 'headset gamer', 'creatina', 'smartwatch', 'smartphone'];
      const shpItems = [];
      for (const kw of topShopeeQueries) {
        const items = await fetchExtraCommissionOffers({
          keyword: kw,
          limit: 6,
          minCommissionRate: 0.02,
          minRating: 4.7,
          minSales: 200,
          minPrice: 45,
          isAMSOffer: false
        }).catch(() => []);
        shpItems.push(...items);
        await new Promise((r) => setTimeout(r, 220));
      }
      // Fallback garantido sem keyword caso GraphQL rejeite termos no pico do evento
      const broadShp = await fetchExtraCommissionOffers({
        limit: 12,
        minCommissionRate: 0.05,
        minRating: 4.7,
        minSales: 100,
        minPrice: 35
      }).catch(() => []);
      shpItems.push(...broadShp);

      const seenShp = new Set();
      for (const it of shpItems) {
        if (!it || seenShp.has(it.itemId)) continue;
        seenShp.add(it.itemId);
        const dealObj = {
          storeKey: 'shopee',
          storeName: 'Shopee',
          title: polishDisplayTitle(it.title),
          salePrice: it.salePrice,
          origPrice: it.origPrice > it.salePrice ? it.origPrice : 0,
          discPct: it.discPct || 0,
          sales: it.sales || 0,
          coupon: '',
          productLink: it.productLink,
          offerLink: it.offerLink,
          url: '',
          imageUrl: it.imageUrl
        };
        const sc = scoreMostWantedDeal(dealObj);
        if (sc > 40) candidates.push({ ...dealObj, score: sc });
      }
    }

    // 1B. Magalu, KaBuM!, Mercado Livre e Amazon Prime em paralelo
    const [rawMagalu, rawKabum, rawMl, rawAmz] = await Promise.all([
      fetchStorePromos({ name: 'Magazine Luiza', slug: 'magazineluiza.com.br' }, 14).catch(() => []),
      fetchStorePromos({ name: 'KaBuM!', slug: 'kabum.com.br' }, 14).catch(() => []),
      fetchLiveMlDeals({ limit: 15, forceRefresh: true }).catch(() => []),
      fetchLiveAmazonDeals({ limit: 15, maxFastTicket: 4000, forceRefresh: true }).catch(() => [])
    ]);

    const pushStorePool = (items, storeKey, storeName) => {
      for (const item of (items || [])) {
        const sale = parsePriceBRL(item.priceCurrent) || 0;
        const orig = parsePriceBRL(item.priceOld) || 0;
        const disc = item.discountPercent || (orig > sale ? Math.round(((orig - sale) / orig) * 100) : 0);
        if (!item.imageUrl || !item.affiliateUrl || sale < 35 || disc > 82) continue;
        const rawCoupon = String(item.coupon || '').trim();
        if (rawCoupon && COMPETITOR_COUPON_RX.test(rawCoupon)) continue;
        const cleanCoupon = sanitizePromoCoupon(rawCoupon);
        const dealObj = {
          storeKey,
          storeName,
          title: polishDisplayTitle(item.title),
          salePrice: sale,
          origPrice: orig > sale ? orig : 0,
          discPct: disc,
          sales: 0,
          coupon: cleanCoupon,
          url: item.affiliateUrl,
          imageUrl: item.imageUrl
        };
        const sc = scoreMostWantedDeal(dealObj);
        if (sc > 40) candidates.push({ ...dealObj, score: sc });
      }
    };

    pushStorePool(rawMagalu, 'magalu', 'Magalu');
    pushStorePool(rawKabum, 'kabum', 'KaBuM');
    pushStorePool(rawMl, 'ml', 'Mercado Livre');
    pushStorePool(rawAmz, 'amazon', 'Amazon Prime');

    candidates.sort((a, b) => b.score - a.score);

    // Seleciona as 3 MELHORES ofertas de 3 LOJAS DIFERENTES e categorias variadas com URL verificada
    const deals = [];
    const usedStores = new Set();
    const usedCats = new Set();

    const tryPick = async (allowSameCat) => {
      for (const c of candidates) {
        if (deals.length >= 3) break;
        if (usedStores.has(c.storeKey)) continue;
        const cat = getDealCategory(c.title);
        if (!allowSameCat && usedCats.has(cat)) continue;

        if (c.storeKey === 'shopee') {
          const short = (await generateShopeeShortLink(c.productLink, ['precosmart', is1212 ? '1212' : 'buddy'], { skipExpand: true })) || c.offerLink;
          if (!short) continue;
          c.url = short;
        } else {
          const okUrl = await verifyUrlMatchesDeal(c.url, c.title);
          if (!okUrl) continue;
        }

        deals.push(c);
        usedStores.add(c.storeKey);
        usedCats.add(cat);
      }
    };

    await tryPick(false);
    if (deals.length < 3) await tryPick(true);

    if (deals.length < 3) {
      throw new Error(`Ofertas mais procuradas insuficientes para o comercial (${deals.length}/3).`);
    }

    // Ordena do menor ticket para o maior destaque (clímax final no 3º card, prometido no gancho!)
    deals.sort((a, b) => a.salePrice - b.salePrice);

    const [d1, d2, d3] = deals;
    const maxDisc = Math.max(d1.discPct || 0, d2.discPct || 0, d3.discPct || 0, 40);
    const d3Savings = d3.origPrice > d3.salePrice ? Math.round(d3.origPrice - d3.salePrice) : 0;

    const storePrep = (name) => (/mercado/i.test(String(name || '')) ? 'no' : 'na');
    const discPhrase = (d) => (d.discPct >= 20 ? `despencou ${d.discPct} por cento` : 'caiu muito');

    // 2. Roteiro VIRAL PRO de alta retenção (~32–36s) com Open Loop + Prova + Compartilhamento + CTA
    const hookSubject = hookProductLabel(d3);
    const hookPriceSpeech = priceToSpeech(d3.salePrice, true);

    const scriptScenes = is1212
      ? [
        {
          id: 'c1_friend_shock',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '-4Hz',
          speech: `Para tudo! ${hookSubject} por ${hookPriceSpeech} no doze do doze?! É sério isso, Smartinho?!`,
          motion: 'shock'
        },
        {
          id: 'c2_smartinho_tease',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+22%',
          pitch: '+25Hz',
          speech: 'Sério demais, Thiago! Separei os três maiores descontos reais do Brasil hoje antes que suba! Olha só!',
          motion: 'pan_right'
        },
        {
          id: 'c3_deal1_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+22%',
          pitch: '+25Hz',
          speech: `Um: ${shortSpeechTitle(d1.title, 4)} ${discPhrase(d1)}! Só ${priceToSpeech(d1.salePrice)} ${storePrep(d1.storeName)} ${d1.storeName}!`,
          motion: 'deal_pop',
          deal: d1
        },
        {
          id: 'c4_deal2_friend',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '-3Hz',
          speech: `Que isso! E ${pronounEsseEssa(shortSpeechTitle(d2.title, 4))} ${shortSpeechTitle(d2.title, 4)} caiu ${d2.discPct} por cento! Só ${priceToSpeech(d2.salePrice)} ${storePrep(d2.storeName)} ${d2.storeName}!`,
          motion: 'deal_pop',
          deal: d2
        },
        {
          id: 'c5_deal3_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+22%',
          pitch: '+25Hz',
          speech: `E o maior absurdo: ${shortSpeechTitle(d3.title, 4)} ${storePrep(d3.storeName)} ${d3.storeName} por só ${priceToSpeech(d3.salePrice)}${d3.coupon ? ' com cupom' : ''}!${d3Savings >= 100 ? ` São ${d3Savings} reais de desconto!` : ''}`,
          motion: 'deal_pop',
          deal: d3
        },
        {
          id: 'c6_finale_friend',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '-3Hz',
          speech: 'Corre porque acaba em minutos! Já manda pro amigo que precisa ver isso!',
          motion: 'deal_steady'
        },
        {
          id: 'c7_finale_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+21%',
          pitch: '+25Hz',
          speech: 'Comenta QUERO agora que eu mando os três links oficiais no Direct, ou entra grátis no Grupo VIP na bio!',
          motion: 'deal_steady'
        }
      ]
      : [
        {
          id: 'c1_friend_shock',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+15%',
          pitch: '-4Hz',
          speech: `Para tudo! ${hookSubject} por ${hookPriceSpeech} hoje?! É sério isso, Smartinho?!`,
          motion: 'shock'
        },
        {
          id: 'c2_smartinho_tease',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+22%',
          pitch: '+25Hz',
          speech: 'Sério demais, Thiago! Só paga caro quem não tá no PreçoSmart! Se liga nos três maiores descontos de hoje!',
          motion: 'pan_right'
        },
        {
          id: 'c3_deal1_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+22%',
          pitch: '+25Hz',
          speech: `Um: ${shortSpeechTitle(d1.title, 4)} ${discPhrase(d1)}! Só ${priceToSpeech(d1.salePrice)} ${storePrep(d1.storeName)} ${d1.storeName}!`,
          motion: 'deal_pop',
          deal: d1
        },
        {
          id: 'c4_deal2_friend',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '-3Hz',
          speech: `Que isso! E ${pronounEsseEssa(shortSpeechTitle(d2.title, 4))} ${shortSpeechTitle(d2.title, 4)} caiu ${d2.discPct} por cento! Só ${priceToSpeech(d2.salePrice)} ${storePrep(d2.storeName)} ${d2.storeName}!`,
          motion: 'deal_pop',
          deal: d2
        },
        {
          id: 'c5_deal3_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+22%',
          pitch: '+25Hz',
          speech: `E o maior absurdo: ${shortSpeechTitle(d3.title, 4)} ${storePrep(d3.storeName)} ${d3.storeName} por só ${priceToSpeech(d3.salePrice)}${d3.coupon ? ' com cupom' : ''}!${d3Savings >= 100 ? ` São ${d3Savings} reais de desconto!` : ''}`,
          motion: 'deal_pop',
          deal: d3
        },
        {
          id: 'c6_finale_friend',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '-3Hz',
          speech: 'Corre antes que o preço suba! Já manda pro amigo que precisa ver isso!',
          motion: 'deal_steady'
        },
        {
          id: 'c7_finale_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+21%',
          pitch: '+25Hz',
          speech: 'Comenta QUERO agora que eu mando os três links oficiais no Direct, ou entra grátis no Grupo VIP na bio!',
          motion: 'deal_steady'
        }
      ];

    // 3. Gera narrações neurais + SFX de estúdio + fotos HD em paralelo
    const scenesCfgPath = path.join(tmpDir, 'scenes.json');
    fs.writeFileSync(scenesCfgPath, JSON.stringify({
      voice: 'pt-BR-AntonioNeural',
      scenes: scriptScenes.map((s) => ({
        id: s.id,
        speech: s.speech,
        voice: s.voice,
        rate: s.rate,
        pitch: s.pitch
      }))
    }, null, 2), 'utf8');

    const [, sfx, prodBufs] = await Promise.all([
      execFileAsync('python', [TTS_SCRIPT, scenesCfgPath, tmpDir], { timeout: 60000 }),
      buildSfxAssets(tmpDir),
      Promise.all(deals.map((d) => fetchImageBuf(upgradeToHdImage ? upgradeToHdImage(d.imageUrl) : d.imageUrl)))
    ]);

    const ttsManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'tts_manifest.json'), 'utf8'));
    const ttsMap = new Map(ttsManifest.scenes.map((s) => [s.id, s]));

    // 4. Renderiza todos os frames limpos de alta definição em paralelo
    const imgPaths = {};
    const finaleImg = path.join(tmpDir, 'c_finale.png');
    await Promise.all([
      renderBuddyScene1Shock(imgPaths.c1_friend_shock = path.join(tmpDir, 'c1_friend_shock.png'), promoEvent, maxDisc),
      renderBuddyScene2Banter(imgPaths.c2_smartinho_tease = path.join(tmpDir, 'c2_smartinho_tease.png'), promoEvent),
      renderBuddyDealScene(d1, prodBufs[0], 1, 3, imgPaths.c3_deal1_smartinho = path.join(tmpDir, 'c3_deal1_smartinho.png'), promoEvent),
      renderBuddyDealScene(d2, prodBufs[1], 2, 3, imgPaths.c4_deal2_friend = path.join(tmpDir, 'c4_deal2_friend.png'), promoEvent),
      renderBuddyDealScene(d3, prodBufs[2], 3, 3, imgPaths.c5_deal3_smartinho = path.join(tmpDir, 'c5_deal3_smartinho.png'), promoEvent),
      renderBuddySceneFinale(finaleImg, promoEvent)
    ]);
    imgPaths.c6_finale_friend = finaleImg;
    imgPaths.c7_finale_smartinho = finaleImg;

    // 5. Calcula linha do tempo cirúrgica de alta retenção (~32–36s)
    const timeline = [];
    let cursorSec = 0;

    for (let i = 0; i < scriptScenes.length; i++) {
      const sc = scriptScenes[i];
      const tts = ttsMap.get(sc.id);
      const rawDur = await probeDuration(tts.audioPath);
      const fadeDur = i === scriptScenes.length - 1 ? 0.08 : 0.18;
      const padTail = i === scriptScenes.length - 1 ? 0.90 : (i === scriptScenes.length - 2 ? 0.10 : 0.16);
      const sceneDur = Number((rawDur + padTail).toFixed(2));
      const startOffset = i === 0 ? 0 : Number((cursorSec - fadeDur).toFixed(2));

      timeline.push({
        ...sc,
        imgPath: imgPaths[sc.id],
        audioPath: tts.audioPath,
        audioDur: rawDur,
        duration: sceneDur,
        fadeDur,
        startOffset
      });
      cursorSec = Number((startOffset + sceneDur).toFixed(2));
    }

    const totalDuration = cursorSec;

    // 6. Monta pipeline FFmpeg PROFISSIONAL DE ESTÚDIO:
    //    - Câmera dinâmica + transições ágeis + barra de progresso neon no topo (retenção Reels/TikTok)
    //    - Vozes EQ separadas (Thiago encorpado + Smartinho brilhante/robótico)
    //    - Trilha Pop-Tech 128 BPM (progressão D-A-Bm-G) com sidechain auto-ducking acionado pela voz
    //    - SFX sincronizados (Sub-Impact no Hook + Whoosh nas transições + Ka-Ching nos 3 preços)
    //    - Masterização broadcast EBU R128 (-14 LUFS / -1.5 dBTP)
    const inputs = [];
    const vFilters = [];
    const aFilters = [];

    for (let i = 0; i < timeline.length; i++) {
      const sc = timeline[i];
      inputs.push('-i', sc.imgPath);
      const frames = Math.round(sc.duration * 30);
      let zpExpr;
      if (sc.motion === 'shock') {
        zpExpr = `scale=1180:2098,zoompan=z='min(1.01+0.0018*on,1.06)':x='iw/2-(iw/zoom/2)+if(lt(on,14),14*sin(on*2.9),0)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else if (sc.motion === 'pan_right') {
        zpExpr = `scale=1160:2062,zoompan=z='min(1.01+0.0008*on,1.05)':x='min(iw-iw/zoom,iw/2-(iw/zoom/2)+on*0.24)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else if (sc.motion === 'deal_pop') {
        // Punch-zoom de entrada nos primeiros 10 quadros + movimento cinematográfico suave
        zpExpr = `scale=1140:2026,zoompan=z='if(lt(on,10),1.055-0.0045*on,min(1.01+0.00045*(on-10),1.04))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else {
        zpExpr = `scale=1120:1992,zoompan=z='min(1.0+0.0004*on,1.03)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      }
      vFilters.push(`[${i}:v]${zpExpr},format=yuv420p,setsar=1,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`);
    }

    const transitions = ['wipeleft', 'slideleft', 'smoothleft', 'slideup', 'radial', 'fade'];
    let prevV = 'v0';
    for (let i = 1; i < timeline.length; i++) {
      const tr = transitions[(i - 1) % transitions.length];
      const nextV = `xf${i}`;
      vFilters.push(`[${prevV}][v${i}]xfade=transition=${tr}:duration=${timeline[i].fadeDur}:offset=${timeline[i].startOffset}[${nextV}]`);
      prevV = nextV;
    }

    // Barra de progresso neon no topo (y=0..10) correndo suavemente de 0% a 100%
    const barBgIdx = timeline.length;
    inputs.push('-f', 'lavfi', '-t', String((totalDuration + 0.5).toFixed(2)), '-i', `color=c=#FF7337:s=${W}x10:r=30`);
    vFilters.push(`[${prevV}]drawbox=x=0:y=0:w=${W}:h=10:color=0x050816@0.75:t=fill[vbase]`);
    vFilters.push(`[vbase][${barBgIdx}:v]overlay=x='-${W}+${W}*min(1\\,t/${totalDuration.toFixed(2)})':y=0:eof_action=pass[vfinal]`);

    // Mixagem das vozes com EQ broadcast + presença cristalina
    const voiceBaseIdx = barBgIdx + 1;
    const voiceLabels = [];
    for (let i = 0; i < timeline.length; i++) {
      const sc = timeline[i];
      const inIdx = voiceBaseIdx + i;
      inputs.push('-i', sc.audioPath);
      const delayMs = Math.round(sc.startOffset * 1000);
      const characterFx = sc.speaker === 'friend'
        ? 'highpass=f=85,equalizer=f=190:t=q:w=1.2:g=2.5,equalizer=f=3400:t=q:w=1.4:g=2.2,acompressor=threshold=-16dB:ratio=3:attack=5:release=60,volume=1.50'
        : 'highpass=f=165,equalizer=f=2800:t=q:w=1.3:g=3.2,aecho=0.84:0.88:9:0.13,acompressor=threshold=-16dB:ratio=3:attack=5:release=60,volume=1.44';
      aFilters.push(`[${inIdx}:a]aresample=44100,aformat=channel_layouts=stereo,${characterFx},adelay=${delayMs}|${delayMs}[va${i}]`);
      voiceLabels.push(`[va${i}]`);
    }
    aFilters.push(`${voiceLabels.join('')}amix=inputs=${timeline.length}:duration=longest:dropout_transition=0:normalize=0,asplit=2[voice_main][voice_sc]`);

    // Trilha Pop-Tech comercial 128 BPM (progressão D - A - Bm - G) + Sidechain Auto-Ducking
    const musicIdx = voiceBaseIdx + timeline.length;
    // 128 BPM => 1 beat = 0.46875s; 1 bar (4 beats) = 1.875s; 4-bar chord loop = 7.5s
    const barRoot = 'if(lt(mod(t,7.5),1.875),146.83,if(lt(mod(t,7.5),3.75),110.00,if(lt(mod(t,7.5),5.625),123.47,98.00)))';
    const chordTop = 'if(lt(mod(t,7.5),1.875),293.66,if(lt(mod(t,7.5),3.75),220.00,if(lt(mod(t,7.5),5.625),246.94,196.00)))';
    const chord3rd = 'if(lt(mod(t,7.5),1.875),369.99,if(lt(mod(t,7.5),3.75),277.18,if(lt(mod(t,7.5),5.625),293.66,246.94)))';
    const chord5th = 'if(lt(mod(t,7.5),1.875),440.00,if(lt(mod(t,7.5),3.75),329.63,if(lt(mod(t,7.5),5.625),369.99,293.66)))';
    const bgmExpr =
      `0.095*sin(2*PI*(58+50*exp(-22*mod(t,0.46875)))*mod(t,0.46875))*exp(-9*mod(t,0.46875))` +
      `+0.062*sin(2*PI*${barRoot}*t)*(0.55+0.45*exp(-6*mod(t,0.46875)))` +
      `+0.046*(sin(2*PI*${chordTop}*t)+0.60*sin(2*PI*${chord3rd}*t)+0.50*sin(2*PI*${chord5th}*t))*(0.35+0.65*pow(sin(PI*t/0.46875),2))` +
      `+0.024*sin(2*PI*587.33*t)*exp(-14*mod(t+0.234375,0.46875))`;
    inputs.push('-f', 'lavfi', '-t', String(totalDuration), '-i', `aevalsrc='${bgmExpr}':s=44100:c=stereo`);
    aFilters.push(`[${musicIdx}:a]lowpass=f=6500,afade=t=in:st=0:d=0.25,afade=t=out:st=${Math.max(0.5, totalDuration - 0.85).toFixed(2)}:d=0.85[bgm_raw]`);
    aFilters.push(`[bgm_raw][voice_sc]sidechaincompress=threshold=0.03:ratio=5:attack=15:release=180:makeup=1[bgm_ducked]`);

    // Efeitos Sonoros (SFX) sincronizados nos cortes e revelações de preço!
    const sfxEvents = [
      { file: sfx.impactWav, atMs: 30, vol: 0.62 },
      { file: sfx.whooshWav, atMs: Math.max(0, Math.round(timeline[1].startOffset * 1000) - 40), vol: 0.36 },
      { file: sfx.whooshWav, atMs: Math.max(0, Math.round(timeline[2].startOffset * 1000) - 40), vol: 0.36 },
      { file: sfx.chingWav,  atMs: Math.round(timeline[2].startOffset * 1000) + 180, vol: 0.44 },
      { file: sfx.whooshWav, atMs: Math.max(0, Math.round(timeline[3].startOffset * 1000) - 40), vol: 0.36 },
      { file: sfx.chingWav,  atMs: Math.round(timeline[3].startOffset * 1000) + 180, vol: 0.44 },
      { file: sfx.whooshWav, atMs: Math.max(0, Math.round(timeline[4].startOffset * 1000) - 40), vol: 0.36 },
      { file: sfx.chingWav,  atMs: Math.round(timeline[4].startOffset * 1000) + 180, vol: 0.48 },
      { file: sfx.whooshWav, atMs: Math.max(0, Math.round(timeline[5].startOffset * 1000) - 40), vol: 0.36 }
    ];

    const sfxLabels = [];
    let nextAudioIdx = musicIdx + 1;
    for (let s = 0; s < sfxEvents.length; s++) {
      const ev = sfxEvents[s];
      inputs.push('-i', ev.file);
      aFilters.push(`[${nextAudioIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${ev.vol},adelay=${ev.atMs}|${ev.atMs}[sfx${s}]`);
      sfxLabels.push(`[sfx${s}]`);
      nextAudioIdx++;
    }
    aFilters.push(`${sfxLabels.join('')}amix=inputs=${sfxLabels.length}:duration=longest:dropout_transition=0:normalize=0[sfx_mix]`);

    // Mixagem Master Broadcast (-14 LUFS / -1.5 dBTP — padrão oficial Reels / TikTok / Shorts)
    aFilters.push(`[voice_main][bgm_ducked][sfx_mix]amix=inputs=3:duration=longest:dropout_transition=0:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=9[afinal]`);

    const mp4FileName = is1212
      ? '06_Comercial_Animado_Especial_12_12_PrecoSmart.mp4'
      : '05_Comercial_Animado_Thiago_e_Smartinho.mp4';
    const outMp4 = path.join(OUT_DIR, mp4FileName);
    const filterComplex = [...vFilters, ...aFilters].join(';');
    const commonArgs = ['-y', ...inputs, '-filter_complex', filterComplex, '-map', '[vfinal]', '-map', '[afinal]'];
    const tailArgs = ['-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-t', String(totalDuration), '-movflags', '+faststart', outMp4];

    let encoder = 'h264_nvenc';
    try {
      await execFileAsync('ffmpeg', [
        ...commonArgs,
        '-c:v', 'h264_nvenc',
        '-preset', 'p6',
        '-tune', 'hq',
        '-rc', 'vbr',
        '-cq', '20',
        '-b:v', '7M',
        '-maxrate', '11M',
        '-bufsize', '14M',
        '-spatial-aq', '1',
        '-temporal-aq', '1',
        '-bf', '2',
        '-profile:v', 'high',
        ...tailArgs
      ], { timeout: 120000 });
    } catch (_) {
      encoder = 'libx264';
      await execFileAsync('ffmpeg', [
        ...commonArgs,
        '-c:v', 'libx264',
        '-profile:v', 'high',
        '-level', '4.1',
        '-preset', 'medium',
        '-crf', '20',
        ...tailArgs
      ], { timeout: 180000 });
    }

    const captionFileName = is1212
      ? 'LEGENDA_COMERCIAL_ESPECIAL_12_12.txt'
      : 'LEGENDA_COMERCIAL_THIAGO_SMARTINHO.txt';

    const dynTags = new Set(is1212
      ? ['#1212', '#precosmart', '#achadinhos', '#promocoes', '#ofertasdodia', '#economizar']
      : ['#precosmart', '#achadinhos', '#promocoes', '#ofertasdodia', '#economizar']);
    for (const d of deals) {
      if (d.storeKey === 'shopee') dynTags.add(is1212 ? '#shopee1212' : '#achadinhosshopee');
      if (d.storeKey === 'magalu') dynTags.add('#magalu');
      if (d.storeKey === 'kabum') dynTags.add('#kabum');
      if (d.storeKey === 'ml') dynTags.add(is1212 ? '#mercadolivre1212' : '#mercadolivre');
      if (d.storeKey === 'amazon') dynTags.add('#amazonbrasil');
      if (/iphone|apple/i.test(d.title)) dynTags.add('#iphone');
      if (/samsung|galaxy/i.test(d.title)) dynTags.add('#samsung');
      if (/air\s*fryer|airfryer/i.test(d.title)) dynTags.add('#airfryer');
      if (/creatina|whey/i.test(d.title)) dynTags.add('#creatina');
      if (/fechadura|smart/i.test(d.title)) dynTags.add('#casainteligente');
      if (/gamer|headset|teclado|ps5/i.test(d.title)) dynTags.add('#gamer');
    }

    const captionText = [
      `=== COMERCIAL VIRAL PRO: ${mp4FileName} ===`,
      '',
      'LEGENDA PARA POSTAR NO REELS / TIKTOK / SHORTS:',
      is1212
        ? `🚨🔥 ${hookSubject.toUpperCase()} POR ${fmtBRL(d3.salePrice)} NO 12.12?! Até -${maxDisc}% OFF real hoje — e vai esgotar rápido! 🤖⚡`
        : `🚨🔥 ATÉ -${maxDisc}% OFF REAL HOJE! O Thiago duvidou e o Smartinho provou ao vivo! 🤖⚡`,
      '',
      is1212
        ? 'Olha o TOP 3 MAIS PROCURADOS do 12.12 que o PreçoSmart filtrou HOJE:'
        : 'Olha o TOP 3 MAIS PROCURADOS que o PreçoSmart filtrou HOJE:',
      `1️⃣ ${d1.title} — ${fmtBRL(d1.salePrice)}${d1.discPct >= 5 ? ` (-${d1.discPct}% OFF)` : ''}${d1.coupon ? ` [Cupom: ${d1.coupon}]` : ''} (${d1.storeName})`,
      `2️⃣ ${d2.title} — ${fmtBRL(d2.salePrice)}${d2.discPct >= 5 ? ` (-${d2.discPct}% OFF)` : ''}${d2.coupon ? ` [Cupom: ${d2.coupon}]` : ''} (${d2.storeName})`,
      `3️⃣ ${d3.title} — ${fmtBRL(d3.salePrice)}${d3.discPct >= 5 ? ` (-${d3.discPct}% OFF)` : ''}${d3.coupon ? ` [Cupom: ${d3.coupon}]` : ''} (${d3.storeName})`,
      '',
      '💬 COMENTA "QUERO" AQUI EMBAIXO que enviamos todos os links oficiais + convite GRÁTIS pro Grupo VIP PreçoSmart no seu Direct! 👇',
      '✈️ Já envia esse vídeo pro amigo que ama pagar barato antes que o preço suba!',
      '',
      '📲 Link do Grupo VIP também na BIO!',
      [...dynTags].join(' '),
      '',
      '=== RESPOSTA PRONTA PRO DIRECT (QUEM COMENTAR "QUERO") ===',
      is1212
        ? 'Oi! 🔥 Tudo certo? Aqui é a equipe do PreçoSmart! Os links oficiais do TOP 3 mais procurados do 12.12 estão aqui:'
        : 'Oi! 🔥 Tudo certo? Aqui é a equipe do PreçoSmart! Os links oficiais do vídeo estão aqui:',
      '',
      `*1. ${d1.title}* (${fmtBRL(d1.salePrice)})${d1.coupon ? ` • 🎟️ Cupom: *${d1.coupon}*` : ''}`,
      `🔗 ${d1.url}`,
      '',
      `*2. ${d2.title}* (${fmtBRL(d2.salePrice)})${d2.coupon ? ` • 🎟️ Cupom: *${d2.coupon}*` : ''}`,
      `🔗 ${d2.url}`,
      '',
      `*3. ${d3.title}* (${fmtBRL(d3.salePrice)})${d3.coupon ? ` • 🎟️ Cupom: *${d3.coupon}*` : ''}`,
      `🔗 ${d3.url}`,
      '',
      '🎁 Entre GRÁTIS no nosso Grupo VIP do WhatsApp pra receber as quedas antes do preço subir:',
      `👉 ${GROUP_LINK}`
    ].join('\n');

    const captionPath = path.join(OUT_DIR, captionFileName);
    fs.writeFileSync(captionPath, captionText, 'utf8');

    const sizeMB = Number((fs.statSync(outMp4).size / (1024 * 1024)).toFixed(2));
    return {
      ok: true,
      outMp4,
      captionPath,
      encoder,
      durationSec: Number(totalDuration.toFixed(1)),
      sizeMB,
      deals: deals.map((d) => ({ store: d.storeName, title: d.title, salePrice: fmtBRL(d.salePrice), discPct: d.discPct, coupon: d.coupon || '', url: d.url }))
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) {
  (async () => {
    const t0 = Date.now();
    console.log('🎬 Produzindo Comercial VIRAL PRO "Thiago & Smartinho" (Open Loop ~33s + SFX + Auto-Ducking -14 LUFS + GTX 1660 SUPER NVENC)...');
    const res = await buildBuddyDialogueCommercial();
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`✅ Pronto em ${elapsed}s | Encoder: ${res.encoder} | ${res.durationSec}s | ${res.sizeMB} MB`);
    console.log(`📁 MP4: ${res.outMp4}`);
    console.log(`📝 Legenda: ${res.captionPath}`);
    for (const d of res.deals) {
      console.log(`   • [${d.store}] ${d.title.slice(0, 52)} — ${d.salePrice} (-${d.discPct}%)${d.coupon ? ` [Cupom: ${d.coupon}]` : ''}`);
    }
  })().catch((err) => {
    console.error('❌ Erro ao gerar comercial Viral Pro Thiago & Smartinho:', err.message);
    process.exit(1);
  });
}

module.exports = { buildBuddyDialogueCommercial };
