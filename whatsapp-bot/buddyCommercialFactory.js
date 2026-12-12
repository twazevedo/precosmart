'use strict';

/**
 * Fábrica de Comercial Animado — Diálogo "Amigos & Smartinho" (9:16 • 1080×1920 • 30fps)
 * -----------------------------------------------------------------------------------------
 * Cria um comercial animado limpo estilo propaganda de TV/Pixar com dois amigos conversando:
 *   - LUCAS (personagem 3D Pixar genérico, voz natural PT-BR)
 *   - SMARTINHO (mascote robô 3D do PreçoSmart, voz robótica animada PT-BR)
 *
 * Visual 100% limpo estilo cinema/TV:
 *   - SEM legendas de fala queimadas na tela e SEM selos de "quem está falando"
 *   - 4 cenas 3D Pixar consistentes (choque, zoeira, vitrine dupla e celebração com QR Code)
 *   - Duas vozes neurais PT-BR distintas (edge-tts + EQ dedicada por personagem)
 *   - 3 ofertas reais coletadas ao vivo (Shopee API + Amazon Prime + Mercado Livre)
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
const { fetchLiveAmazonDeals, fetchLiveMlDeals } = require('./pechinchouCrawler');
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
  shopee: { label: 'ACHADINHO SHOPEE', accent: '#EE4D2D', accent2: '#FF8A00' },
  amazon: { label: 'AMAZON PRIME', accent: '#FF9900', accent2: '#FFD166' },
  ml: { label: 'MERCADO LIVRE', accent: '#FFE600', accent2: '#22C55E' }
};

function fmtBRL(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return 'R$ 0,00';
  return `R$ ${num.toFixed(2).replace('.', ',')}`;
}

function parsePriceBRL(str) {
  const m = String(str || '').match(/(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{2}))?/);
  if (!m) return 0;
  return parseFloat(`${m[1].replace(/\./g, '')}.${m[2] || '00'}`);
}

function priceToSpeech(num) {
  const val = Number(num) || 0;
  const reais = Math.floor(val);
  const centavos = Math.round((val - reais) * 100);
  if (centavos === 0) return `${reais} reais`;
  return `${reais} reais e ${centavos} centavos`;
}

function shortSpeechTitle(raw) {
  const clean = cleanProductTitle(raw)
    .replace(/\([^)]*\)/g, '')
    .replace(/\b\d+\s?(ml|mg|g|kg|un|unidades|cm|mm|pcs|peças)\b/gi, '')
    .replace(/[-–|/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = clean.split(' ').filter(Boolean);
  return words.slice(0, 4).join(' ');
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
  return Number.isFinite(dur) && dur > 0 ? dur : 3.5;
}

/**
 * Gera cabeçalho superior limpo e discreto da marca (sem indicadores de quem está falando).
 */
function buildBrandHeaderSvg(badgeRight) {
  return `
    <rect x="52" y="72" width="320" height="60" rx="30" fill="rgba(7,11,26,0.86)" stroke="#FF7337" stroke-width="2.5"/>
    <text x="212" y="111" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="900" fill="#FFFFFF" letter-spacing="1.2">PREÇOSMART VIP</text>

    <rect x="698" y="72" width="330" height="60" rx="30" fill="rgba(7,11,26,0.86)" stroke="rgba(255,255,255,0.26)" stroke-width="2.5"/>
    <text x="863" y="111" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="23" font-weight="900" fill="#E2E8F0" letter-spacing="1">${escXml(badgeRight)}</text>
  `;
}

/**
 * Cena 1 — Amigo em choque olhando o celular + Smartinho curioso ao lado.
 */
async function renderBuddyScene1Shock(outPath, promoEvent) {
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_01_shock.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const rightBadge = promoEvent?.active ? `ESPECIAL ${promoEvent.tag}` : 'OFERTAS DE HOJE';
  const bannerTxt = promoEvent?.active ? `ESPECIAL ${promoEvent.tag} • PREÇO DESPENCOU!` : 'PREÇO CHEIO NUNCA MAIS!';

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.86"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="300" fill="url(#topFade)"/>

    ${buildBrandHeaderSvg(rightBadge)}

    <rect x="120" y="164" width="840" height="72" rx="36" fill="#EF4444" stroke="#FECACA" stroke-width="3"/>
    <text x="540" y="211" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="31" font-weight="900" fill="#FFFFFF" letter-spacing="1.2">${escXml(bannerTxt)}</text>
  </svg>`;

  await sharp(base)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cena 2 — Smartinho zoando o amigo com sacolas holográficas flutuando.
 */
async function renderBuddyScene2Banter(outPath, promoEvent) {
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_02_banter.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const rightBadge = promoEvent?.active ? `MEGA PROMO ${promoEvent.tag}` : 'RADAR 24H ATIVO';
  const subBanner = promoEvent?.active
    ? `${promoEvent.tag}  •  SHOPEE  •  AMAZON  •  MERCADO LIVRE`
    : 'SHOPEE  •  AMAZON  •  MERCADO LIVRE';

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.86"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="300" fill="url(#topFade)"/>

    ${buildBrandHeaderSvg(rightBadge)}

    <rect x="90" y="164" width="900" height="70" rx="35" fill="rgba(11,18,38,0.88)" stroke="#FF7337" stroke-width="3"/>
    <text x="540" y="210" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="900" fill="#FFE600" letter-spacing="1">${escXml(subBanner)}</text>
  </svg>`;

  await sharp(base)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cenas 3, 4 e 5 — Dois amigos na base apontando para cima, onde brilha o Card REAL da oferta!
 */
async function renderBuddyDealScene(deal, prodBuf, index, total, outPath, promoEvent) {
  const theme = STORE_THEMES[deal.storeKey] || STORE_THEMES.shopee;
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_03_present.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const photoBox = 390;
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

  const titleLines = wrapLines(deal.title, 34, 2);
  const hasOld = deal.origPrice > deal.salePrice;
  const savings = hasOld ? deal.origPrice - deal.salePrice : 0;
  const discText = deal.discPct >= 5 ? `-${deal.discPct}% OFF` : 'OFERTA RELÂMPAGO';

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="priceGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${theme.accent}"/>
        <stop offset="100%" stop-color="${theme.accent2}"/>
      </linearGradient>
    </defs>

    ${buildBrandHeaderSvg(promoEvent?.active ? `${promoEvent.tag} • ${index} DE ${total}` : `ACHADO ${index} DE ${total}`)}

    <!-- Card luminoso de produto posicionado acima dos personagens (y: 174..1074) -->
    <rect x="72" y="174" width="936" height="900" rx="44" fill="rgba(9,14,32,0.92)" stroke="${theme.accent}" stroke-width="5"/>

    <!-- Selos loja + desconto -->
    <rect x="114" y="212" width="430" height="60" rx="30" fill="${theme.accent}"/>
    <text x="329" y="252" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="900" fill="${deal.storeKey === 'ml' ? '#111827' : '#FFFFFF'}">${escXml(theme.label)}</text>

    <rect x="666" y="212" width="300" height="60" rx="30" fill="#16A34A"/>
    <text x="816" y="252" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="29" font-weight="900" fill="#FFFFFF">${escXml(discText)}</text>

    <!-- Moldura branca da foto real do produto -->
    <rect x="315" y="298" width="450" height="430" rx="34" fill="#FFFFFF"/>

    <!-- Título do produto -->
    <text x="540" y="790" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="37" font-weight="900" fill="#FFFFFF">${escXml(titleLines[0] || '')}</text>
    ${titleLines[1] ? `<text x="540" y="836" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="33" font-weight="700" fill="#CBD5E1">${escXml(titleLines[1])}</text>` : ''}

    <!-- Barra de preço -->
    <rect x="118" y="868" width="844" height="174" rx="34" fill="url(#priceGrad)"/>
    ${hasOld
      ? `<text x="540" y="910" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="800" fill="${deal.storeKey === 'ml' ? '#1F2937' : '#FFF7ED'}" text-decoration="line-through">De ${escXml(fmtBRL(deal.origPrice))}</text>`
      : `<text x="540" y="910" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="800" fill="${deal.storeKey === 'ml' ? '#1F2937' : '#FFF7ED'}">MENOR PREÇO DO RADAR HOJE</text>`}
    <text x="540" y="988" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="78" font-weight="900" fill="${deal.storeKey === 'ml' ? '#0F172A' : '#FFFFFF'}">${escXml(fmtBRL(deal.salePrice))}</text>
    ${savings >= 5
      ? `<text x="540" y="1028" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="${deal.storeKey === 'ml' ? '#111827' : '#FEF08A'}">ECONOMIZE ${escXml(fmtBRL(savings))} HOJE!</text>`
      : ''}
  </svg>`;

  const composites = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (productLayer) {
    composites.push({ input: productLayer, top: 318, left: 345 });
  }

  await sharp(base)
    .composite(composites)
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cenas 6 e 7 — Final festivo com os dois amigos celebrando e apontando para o QR Code + CTA!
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
  const headline = promoEvent?.active ? `APROVEITA O ${promoEvent.tag} HOJE!` : 'ECONOMIZE TODO DIA!';

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.88"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
    </defs>

    <rect x="0" y="0" width="${W}" height="320" fill="url(#topFade)"/>

    ${buildBrandHeaderSvg(rightBadge)}

    <text x="540" y="232" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="900" fill="#FFE600" letter-spacing="1.2">${escXml(headline)}</text>

    <!-- Painel inferior VIP posicionado exatamente onde os personagens apontam (y: 1255..1810) -->
    <rect x="64" y="1255" width="952" height="555" rx="44" fill="rgba(9,14,32,0.95)" stroke="#FFE600" stroke-width="5"/>

    <rect x="108" y="1296" width="490" height="58" rx="29" fill="#22C55E"/>
    <text x="353" y="1335" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="900" fill="#052E16">100% GRÁTIS NO WHATSAPP</text>

    <text x="114" y="1434" font-family="Segoe UI, Arial, sans-serif" font-size="56" font-weight="900" fill="#FFFFFF">COMENTA</text>
    <text x="114" y="1512" font-family="Segoe UI, Arial, sans-serif" font-size="72" font-weight="900" fill="#FF7337">"QUERO"!</text>
    <text x="114" y="1578" font-family="Segoe UI, Arial, sans-serif" font-size="29" font-weight="700" fill="#CBD5E1">Enviamos os links no Direct</text>
    <text x="114" y="1620" font-family="Segoe UI, Arial, sans-serif" font-size="29" font-weight="800" fill="#FFE600">ou clique no LINK DA BIO!</text>

    <rect x="114" y="1668" width="484" height="66" rx="33" fill="#EE4D2D"/>
    <text x="356" y="1711" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="900" fill="#FFFFFF">GRUPO VIP PREÇOSMART</text>

    <!-- QR Code VIP oficial -->
    <rect x="646" y="1325" width="324" height="324" rx="28" fill="#FFFFFF"/>
    <text x="808" y="1698" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="#38BDF8">ESCANEIE O QR VIP</text>
    <text x="808" y="1736" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" fill="#94A3B8">GRUPO VIP OFICIAL</text>
  </svg>`;

  await sharp(base)
    .composite([
      { input: Buffer.from(svg), top: 0, left: 0 },
      { input: qrBuf, top: 1337, left: 658 }
    ])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Gera o comercial animado limpo "Amigos & Smartinho" com nome genérico (Lucas),
 * 2 vozes PT-BR distintas, sem legendas/selos de fala e renderização GTX 1660 SUPER NVENC.
 */
async function buildBuddyDialogueCommercial() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'precosmart_buddy_'));
  const promoEvent = getActivePromoEvent();
  const is1212 = promoEvent.active && promoEvent.id === '12.12';

  try {
    // 1. Coleta 3 ofertas reais variadas de hoje (priorizando maiores descontos reais sem erros/pegadinhas)
    //    Meta ideal: 1 Shopee + 1 Mercado Livre + 1 Amazon Prime (ou 2 Shopee + 1 Amazon/ML)
    const deals = [];
    const shpPool = [];
    if (isShopeeApiConfigured()) {
      const rawShp = await fetchExtraCommissionOffers({ limit: 12, minCommissionRate: 0.08, minRating: 4.6, minSales: 25 });
      for (const it of rawShp) {
        if (it.discPct > 85) continue;
        const short = (await generateShopeeShortLink(it.productLink, ['precosmart', is1212 ? '1212' : 'buddy'], { skipExpand: true })) || it.offerLink;
        if (!short) continue;
        shpPool.push({
          storeKey: 'shopee',
          storeName: 'Shopee',
          title: cleanProductTitle(it.title),
          salePrice: it.salePrice,
          origPrice: it.origPrice > it.salePrice ? it.origPrice : 0,
          discPct: it.discPct || 0,
          url: short,
          imageUrl: it.imageUrl
        });
      }
    }
    if (shpPool[0]) deals.push(shpPool[0]);

    const rawMl = await fetchLiveMlDeals({ limit: 8, forceRefresh: true });
    for (const m of rawMl) {
      if (deals.length >= 2) break;
      const sale = parsePriceBRL(m.priceCurrent) || 0;
      const orig = parsePriceBRL(m.priceOld) || 0;
      const disc = m.discountPercent || (orig > sale ? Math.round(((orig - sale) / orig) * 100) : 0);
      // Bloqueia pegadinhas de preço/desconto irreal (>82% ou preço < R$ 20 no ML)
      if (sale >= 20 && disc <= 82 && m.imageUrl && m.affiliateUrl) {
        deals.push({
          storeKey: 'ml',
          storeName: 'Mercado Livre',
          title: cleanProductTitle(m.title),
          salePrice: sale,
          origPrice: orig > sale ? orig : 0,
          discPct: disc,
          url: m.affiliateUrl,
          imageUrl: m.imageUrl
        });
      }
    }

    const rawAmz = await fetchLiveAmazonDeals({ limit: 8, maxFastTicket: 160, forceRefresh: true });
    for (const a of rawAmz) {
      if (deals.length >= 3) break;
      const sale = parsePriceBRL(a.priceCurrent) || 0;
      const orig = parsePriceBRL(a.priceOld) || 0;
      const disc = a.discountPercent || (orig > sale ? Math.round(((orig - sale) / orig) * 100) : 0);
      // Evita bebidas alcoólicas em propaganda aberta de Reels/TikTok
      if (sale >= 18 && disc <= 82 && a.imageUrl && a.affiliateUrl && !/\b(vinho|malbec|cabernet|whisky|vodka|cerveja|gin|espumante)\b/i.test(a.title || '')) {
        deals.push({
          storeKey: 'amazon',
          storeName: 'Amazon Prime',
          title: cleanProductTitle(a.title),
          salePrice: sale,
          origPrice: orig > sale ? orig : 0,
          discPct: disc,
          url: a.affiliateUrl,
          imageUrl: a.imageUrl
        });
      }
    }

    // Completa com a 2ª melhor da Shopee se ainda faltou alguma loja
    for (const extra of shpPool.slice(1)) {
      if (deals.length >= 3) break;
      deals.push(extra);
    }

    if (deals.length < 3) {
      throw new Error(`Ofertas insuficientes para o comercial (${deals.length}/3).`);
    }

    const [d1, d2, d3] = deals;

    const storePrep = (name) => (/mercado/i.test(String(name || '')) ? 'no' : 'na');

    // 2. Roteiro animado de diálogo entre dois amigos com nome genérico (Lucas + Smartinho)
    const scriptScenes = is1212
      ? [
        {
          id: 'c1_friend_shock',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+10%',
          pitch: '-5Hz',
          speech: 'Ô Smartinho, hoje é doze do doze! Me diz que tem desconto de verdade mesmo, ou é tudo metade do dobro?',
          motion: 'shock'
        },
        {
          id: 'c2_smartinho_tease',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '+26Hz',
          speech: 'Hahaha, calma aí, Lucas! No PreçoSmart a gente só posta queda real! Olha os três descontões do doze do doze que eu acabei de achar!',
          motion: 'pan_right'
        },
        {
          id: 'c3_deal1_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '+26Hz',
          speech: `Primeiro: ${shortSpeechTitle(d1.title)} despencou pra apenas ${priceToSpeech(d1.salePrice)} ${storePrep(d1.storeName)} ${d1.storeName}!`,
          motion: 'deal_steady',
          deal: d1
        },
        {
          id: 'c4_deal2_friend',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+10%',
          pitch: '-4Hz',
          speech: `Mentira! E olha esse ${shortSpeechTitle(d2.title)} saindo por ${priceToSpeech(d2.salePrice)} ${storePrep(d2.storeName)} ${d2.storeName}! Tá barato demais!`,
          motion: 'deal_steady',
          deal: d2
        },
        {
          id: 'c5_deal3_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '+26Hz',
          speech: `E ainda tem ${shortSpeechTitle(d3.title)} ${storePrep(d3.storeName)} ${d3.storeName} por só ${priceToSpeech(d3.salePrice)}!`,
          motion: 'deal_steady',
          deal: d3
        },
        {
          id: 'c6_finale_friend',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+10%',
          pitch: '-4Hz',
          speech: 'Galera, o doze do doze acaba rapidinho, não dá bobeira não!',
          motion: 'deal_steady'
        },
        {
          id: 'c7_finale_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+15%',
          pitch: '+26Hz',
          speech: 'Comenta QUERO aqui embaixo ou entra grátis no Grupo VIP PreçoSmart pelo link da bio! Corre!',
          motion: 'deal_steady'
        }
      ]
      : [
        {
          id: 'c1_friend_shock',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+9%',
          pitch: '-5Hz',
          speech: 'Ô Smartinho, olha esse absurdo! Fui comprar na internet e tá tudo pela hora da morte!',
          motion: 'shock'
        },
        {
          id: 'c2_smartinho_tease',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '+26Hz',
          speech: 'Hahaha, calma aí, Lucas! Só paga preço cheio quem não tá no PreçoSmart! Olha o que eu acabei de achar hoje!',
          motion: 'pan_right'
        },
        {
          id: 'c3_deal1_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '+26Hz',
          speech: `Primeiro: ${shortSpeechTitle(d1.title)} caiu pra apenas ${priceToSpeech(d1.salePrice)} na ${d1.storeName}!`,
          motion: 'deal_steady',
          deal: d1
        },
        {
          id: 'c4_deal2_friend',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+10%',
          pitch: '-4Hz',
          speech: `Mentira! E olha esse ${shortSpeechTitle(d2.title)} saindo por ${priceToSpeech(d2.salePrice)}! Tá barato demais!`,
          motion: 'deal_steady',
          deal: d2
        },
        {
          id: 'c5_deal3_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+16%',
          pitch: '+26Hz',
          speech: `E ainda tem ${shortSpeechTitle(d3.title)} na ${d3.storeName} por só ${priceToSpeech(d3.salePrice)}!`,
          motion: 'deal_steady',
          deal: d3
        },
        {
          id: 'c6_finale_friend',
          speaker: 'friend',
          voice: 'pt-BR-AntonioNeural',
          rate: '+10%',
          pitch: '-4Hz',
          speech: 'Galera, não dá bobeira pagando caro não!',
          motion: 'deal_steady'
        },
        {
          id: 'c7_finale_smartinho',
          speaker: 'smartinho',
          voice: 'pt-BR-AntonioNeural',
          rate: '+15%',
          pitch: '+26Hz',
          speech: 'Comenta QUERO aqui embaixo ou entra grátis no Grupo VIP PreçoSmart pelo link da bio! Corre!',
          motion: 'deal_steady'
        }
      ];

    // 3. Gera narrações neurais paralelas com vozes distintas por personagem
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

    await execFileAsync('python', [TTS_SCRIPT, scenesCfgPath, tmpDir], { timeout: 60000 });
    const ttsManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'tts_manifest.json'), 'utf8'));
    const ttsMap = new Map(ttsManifest.scenes.map((s) => [s.id, s]));

    // 4. Baixa fotos HD reais e renderiza todos os frames limpos em paralelo (sem textos de fala)
    const prodBufs = await Promise.all(deals.map((d) => fetchImageBuf(upgradeToHdImage ? upgradeToHdImage(d.imageUrl) : d.imageUrl)));
    const imgPaths = {};
    const finaleImg = path.join(tmpDir, 'c_finale.png');
    await Promise.all([
      renderBuddyScene1Shock(imgPaths.c1_friend_shock = path.join(tmpDir, 'c1_friend_shock.png'), promoEvent),
      renderBuddyScene2Banter(imgPaths.c2_smartinho_tease = path.join(tmpDir, 'c2_smartinho_tease.png'), promoEvent),
      renderBuddyDealScene(d1, prodBufs[0], 1, 3, imgPaths.c3_deal1_smartinho = path.join(tmpDir, 'c3_deal1_smartinho.png'), promoEvent),
      renderBuddyDealScene(d2, prodBufs[1], 2, 3, imgPaths.c4_deal2_friend = path.join(tmpDir, 'c4_deal2_friend.png'), promoEvent),
      renderBuddyDealScene(d3, prodBufs[2], 3, 3, imgPaths.c5_deal3_smartinho = path.join(tmpDir, 'c5_deal3_smartinho.png'), promoEvent),
      renderBuddySceneFinale(finaleImg, promoEvent)
    ]);
    imgPaths.c6_finale_friend = finaleImg;
    imgPaths.c7_finale_smartinho = finaleImg;

    // 5. Calcula linha do tempo exata com cortes dinâmicos e ágeis
    const timeline = [];
    let cursorSec = 0;

    for (let i = 0; i < scriptScenes.length; i++) {
      const sc = scriptScenes[i];
      const tts = ttsMap.get(sc.id);
      const rawDur = await probeDuration(tts.audioPath);
      const fadeDur = i === scriptScenes.length - 1 ? 0.12 : 0.30;
      const padTail = i === scriptScenes.length - 1 ? 1.15 : (i === scriptScenes.length - 2 ? 0.22 : 0.38);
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

    // 6. Monta pipeline FFmpeg limpo estilo cinema/TV:
    //    - Vídeo animado (sem legendas queimadas e sem barras/selos de fala)
    //    - Duas chains de EQ (voz humana natural p/ Lucas vs brilho robótico-alegre p/ Smartinho)
    //    - Trilha comercial pop alegre a 126 BPM mixada suavemente abaixo do diálogo
    const inputs = [];
    const vFilters = [];
    const aFilters = [];

    for (let i = 0; i < timeline.length; i++) {
      const sc = timeline[i];
      inputs.push('-i', sc.imgPath);
      const frames = Math.round(sc.duration * 30);
      let zpExpr;
      if (sc.motion === 'shock') {
        zpExpr = `scale=1160:2062,zoompan=z='min(1.0+0.0014*on,1.05)':x='iw/2-(iw/zoom/2)+if(lt(on,18),12*sin(on*2.5),0)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else if (sc.motion === 'pan_right') {
        zpExpr = `scale=1150:2044,zoompan=z='min(1.01+0.0006*on,1.045)':x='min(iw-iw/zoom,iw/2-(iw/zoom/2)+on*0.18)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else {
        zpExpr = `scale=1120:1992,zoompan=z='min(1.0+0.00035*on,1.028)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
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

    // Mixagem das vozes com EQ distinta por personagem
    const voiceLabels = [];
    for (let i = 0; i < timeline.length; i++) {
      const sc = timeline[i];
      const inIdx = timeline.length + i;
      inputs.push('-i', sc.audioPath);
      const delayMs = Math.round(sc.startOffset * 1000);
      const characterFx = sc.speaker === 'friend'
        ? 'highpass=f=85,equalizer=f=210:t=q:w=1.2:g=2,equalizer=f=3200:t=q:w=1.5:g=1.5,volume=1.42'
        : 'highpass=f=170,equalizer=f=2600:t=q:w=1.4:g=3,aecho=0.82:0.88:11:0.15,volume=1.35';
      aFilters.push(`[${inIdx}:a]aresample=44100,aformat=channel_layouts=stereo,${characterFx},adelay=${delayMs}|${delayMs}[va${i}]`);
      voiceLabels.push(`[va${i}]`);
    }
    aFilters.push(`${voiceLabels.join('')}amix=inputs=${timeline.length}:duration=longest:dropout_transition=0:normalize=0[voice_mix]`);

    // Trilha de propaganda animada (126 BPM pop major suave atrás do diálogo)
    const musicIdx = timeline.length * 2;
    const bgmExpr =
      `0.050*(sin(2*PI*293.66*t)+0.55*sin(2*PI*369.99*t)+0.45*sin(2*PI*440.00*t))*(0.4+0.6*pow(sin(PI*2.10*t),2))` +
      `+0.070*sin(2*PI*146.83*t)*exp(-7*mod(t,0.476))` +
      `+0.028*sin(2*PI*587.33*t)*exp(-12*mod(t+0.238,0.476))`;
    inputs.push('-f', 'lavfi', '-t', String(totalDuration), '-i', `aevalsrc='${bgmExpr}':s=44100:c=stereo`);
    aFilters.push(`[${musicIdx}:a]afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0.5, totalDuration - 1.0).toFixed(2)}:d=1.0[bgm]`);
    aFilters.push(`[voice_mix][bgm]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[afinal]`);

    const mp4FileName = is1212
      ? '06_Comercial_Animado_Especial_12_12_PrecoSmart.mp4'
      : '05_Comercial_Animado_Amigos_e_Smartinho.mp4';
    const outMp4 = path.join(OUT_DIR, mp4FileName);
    const filterComplex = [...vFilters, ...aFilters].join(';');
    const commonArgs = ['-y', ...inputs, '-filter_complex', filterComplex, '-map', `[${prevV}]`, '-map', '[afinal]'];
    const tailArgs = ['-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-t', String(totalDuration), '-movflags', '+faststart', outMp4];

    let encoder = 'h264_nvenc';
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
        '-crf', '21',
        ...tailArgs
      ], { timeout: 180000 });
    }

    const captionFileName = is1212
      ? 'LEGENDA_COMERCIAL_ESPECIAL_12_12.txt'
      : 'LEGENDA_COMERCIAL_AMIGOS_SMARTINHO.txt';

    const captionText = [
      `=== COMERCIAL ANIMADO: ${mp4FileName} ===`,
      '',
      'LEGENDA PARA POSTAR NO REELS / TIKTOK / SHORTS:',
      is1212
        ? '🔥🚨 ESPECIAL 12.12 — DESCONTO DE VERDADE OU METADE DO DOBRO? O Smartinho abriu o radar ao vivo e achou 3 quedas reais HOJE! 🤖⚡'
        : '😂🔥 Quando o amigo reclama que tá tudo caro na internet e o Smartinho dá uma aula de economia ao vivo! 🤖⚡',
      '',
      is1212
        ? 'Olha os 3 achados reais do 12.12 que o PreçoSmart separou HOJE:'
        : 'Olha os 3 achados reais que o PreçoSmart separou HOJE:',
      `1️⃣ ${d1.title} — ${fmtBRL(d1.salePrice)}${d1.discPct >= 5 ? ` (-${d1.discPct}% OFF)` : ''} (${d1.storeName})`,
      `2️⃣ ${d2.title} — ${fmtBRL(d2.salePrice)}${d2.discPct >= 5 ? ` (-${d2.discPct}% OFF)` : ''} (${d2.storeName})`,
      `3️⃣ ${d3.title} — ${fmtBRL(d3.salePrice)}${d3.discPct >= 5 ? ` (-${d3.discPct}% OFF)` : ''} (${d3.storeName})`,
      '',
      '💬 COMENTA "QUERO" AQUI EMBAIXO que enviamos todos os links oficiais + convite GRÁTIS pro Grupo VIP PreçoSmart no seu Direct! 👇',
      '',
      '📲 Link do Grupo VIP também na BIO!',
      is1212
        ? '#1212 #shopee1212 #mercadolivre1212 #precosmart #achadinhos #achadinhosshopee #amazonbrasil #mercadolivre #promocoes #ofertasdodia #economizar'
        : '#precosmart #achadinhos #achadinhosshopee #amazonbrasil #mercadolivre #promocoes #ofertasdodia #economizar',
      '',
      '=== RESPOSTA PRONTA PRO DIRECT (QUEM COMENTAR "QUERO") ===',
      is1212
        ? 'Oi! 🔥 Tudo certo? Aqui é a equipe do PreçoSmart! Os links oficiais dos achados do 12.12 do vídeo estão aqui:'
        : 'Oi! Tudo certo? Aqui é a equipe do PreçoSmart! 🤖🔥 Os links oficiais dos achados do vídeo estão aqui:',
      '',
      `*1. ${d1.title}* (${fmtBRL(d1.salePrice)})`,
      `🔗 ${d1.url}`,
      '',
      `*2. ${d2.title}* (${fmtBRL(d2.salePrice)})`,
      `🔗 ${d2.url}`,
      '',
      `*3. ${d3.title}* (${fmtBRL(d3.salePrice)})`,
      `🔗 ${d3.url}`,
      '',
      '🎁 Entre GRÁTIS no nosso Grupo VIP do WhatsApp pra receber as quedas do 12.12 antes do preço subir:',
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
      deals: deals.map((d) => ({ store: d.storeName, title: d.title, salePrice: fmtBRL(d.salePrice), url: d.url }))
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) {
  (async () => {
    const t0 = Date.now();
    console.log('🎬 Produzindo Comercial Animado "Amigos & Smartinho" (visual limpo, nome genérico, 2 vozes PT-BR + GTX 1660 SUPER NVENC)...');
    const res = await buildBuddyDialogueCommercial();
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`✅ Pronto em ${elapsed}s | Encoder: ${res.encoder} | ${res.durationSec}s | ${res.sizeMB} MB`);
    console.log(`📁 MP4: ${res.outMp4}`);
    console.log(`📝 Legenda: ${res.captionPath}`);
    for (const d of res.deals) {
      console.log(`   • [${d.store}] ${d.title.slice(0, 52)} — ${d.salePrice}`);
    }
  })().catch((err) => {
    console.error('❌ Erro ao gerar comercial Amigos & Smartinho:', err.message);
    process.exit(1);
  });
}

module.exports = { buildBuddyDialogueCommercial };
