/**
 * @file commercialFactory.js — Produtora de Comercial Animado 3D com Mascote Falando (Smartinho)
 * @description Cria um comercial vertical 1080x1920 estilo propaganda de TV/TikTok com:
 *   • Mascote 3D Pixar ("Smartinho") em 4 cenas narrativas (Dor -> Virada -> 3 Ofertas Reais -> Convite VIP)
 *   • Narração real em Português do Brasil (Microsoft Edge Neural TTS — pt-BR-AntonioNeural)
 *   • Legendas dinâmicas estilo TikTok/CapCut sincronizadas palavra-a-palavra com a fala (.ass)
 *   • Animação dinâmica por cena (tremor de choque, zoom animado, equalizador de voz pulsante, xfade rápido)
 *   • Trilha musical comercial alegre mixada atrás da voz + aceleração GPU NVIDIA GTX 1660 SUPER (h264_nvenc)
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
const OUT_DIR = path.resolve(__dirname, '..', 'marketing', 'videos-prontos');
const ASSETS_DIR = path.join(OUT_DIR, 'assets');
const TTS_SCRIPT = path.join(__dirname, 'scripts', 'tts_commercial.py');

const STORE_BADGES = {
  shopee: { label: 'SHOPEE OFICIAL', accent: '#EE4D2D', fg: '#FFFFFF' },
  amazon: { label: 'AMAZON PRIME', accent: '#FF9900', fg: '#0B1220' },
  ml:     { label: 'MERCADO LIVRE', accent: '#FFE600', fg: '#0B1220' }
};

function fmtBRL(num) {
  const n = Number(num) || 0;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
}

function priceToSpeech(num) {
  const n = Number(num) || 0;
  const reais = Math.floor(n);
  const cents = Math.round((n - reais) * 100);
  if (cents === 0) return `${reais} reais`;
  return `${reais} reais e ${cents} centavos`;
}

function shortSpeechTitle(rawTitle) {
  const clean = cleanProductTitle(rawTitle)
    .replace(/\b\d+\s*(?:ml|g|kg|un|pcs|pçs|peças|unidades|cm|mm|v|w)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const words = clean.split(' ').slice(0, 4).join(' ');
  return words || 'esse achadinho';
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

async function probeDuration(filePath) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath
  ]);
  return Math.max(1.2, parseFloat(String(stdout).trim()) || 2.5);
}

/**
 * Formata segundos para timestamp ASS (H:MM:SS.cc).
 */
function fmtAssTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - whole) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Gera legendas dinâmicas estilo TikTok/Reels (3-4 palavras por bloco com destaque amarelo vibrante).
 */
function buildTikTokAssSubtitles(timelineScenes, assPath) {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: TikTok,Arial Black,66,&H0000EAFF,&H00FFFFFF,&H00120B06,&H96000000,-1,0,0,0,100,100,1,0,1,8,4,2,65,65,245,1
Style: TikTokTop,Arial Black,62,&H0000EAFF,&H00FFFFFF,&H00120B06,&H96000000,-1,0,0,0,100,100,1,0,1,8,4,8,65,65,120,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events = [];
  for (const sc of timelineScenes) {
    const style = sc.subPosition === 'top' ? 'TikTokTop' : 'TikTok';
    const words = sc.words || [];
    if (words.length === 0) {
      events.push(
        `Dialogue: 0,${fmtAssTime(sc.startOffset)},${fmtAssTime(sc.startOffset + sc.duration)},${style},,0,0,0,,{\\fscx92\\fscy92\\t(0,110,\\fscx104\\fscy104)\\t(110,190,\\fscx100\\fscy100)}${sc.speech.toUpperCase()}`
      );
      continue;
    }

    // Agrupa de 3 em 3 palavras para leitura instantânea e ritmo dinâmico de propaganda
    const chunkSize = 3;
    for (let i = 0; i < words.length; i += chunkSize) {
      const slice = words.slice(i, i + chunkSize);
      const st = sc.startOffset + slice[0].start;
      const nextWordStart = words[i + chunkSize] ? (sc.startOffset + words[i + chunkSize].start) : (sc.startOffset + sc.duration - 0.05);
      const en = Math.max(st + 0.25, Math.min(nextWordStart, sc.startOffset + sc.duration));
      const chunkText = slice.map((w) => w.text.toUpperCase()).join(' ');
      // Animação pop-in leve (escala 90% -> 106% -> 100%) estilo CapCut
      const styled = `{\\fscx90\\fscy90\\t(0,95,\\fscx106\\fscy106)\\t(95,170,\\fscx100\\fscy100)}${chunkText}`;
      events.push(`Dialogue: 0,${fmtAssTime(st)},${fmtAssTime(en)},${style},,0,0,0,,${styled}`);
    }
  }

  fs.writeFileSync(assPath, header + events.join('\n') + '\n', 'utf8');
  return assPath;
}

/**
 * Renderiza Cena 1 (Choque) com Smartinho + faixa de alerta no topo.
 */
async function renderMascotScene1(outPath) {
  const base = await sharp(path.join(ASSETS_DIR, 'smartinho_01_shock.jpg')).resize(W, H, { fit: 'cover' }).png().toBuffer();
  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#060A14" stop-opacity="0.88"/>
        <stop offset="100%" stop-color="#060A14" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <rect width="${W}" height="430" fill="url(#topFade)"/>
    <rect x="200" y="96" width="680" height="68" rx="34" fill="#EF4444"/>
    <text x="540" y="141" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="900" fill="#FFFFFF" letter-spacing="2">ALERTA DE ECONOMIA • PREÇOSMART</text>
    <text x="540" y="265" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="78" font-weight="900" fill="#FFFFFF">PREÇO CHEIO?!</text>
    <text x="540" y="346" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="60" font-weight="900" fill="#FFE600">NUNCA MAIS!</text>
  </svg>`;
  await sharp(base).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).png({ compressionLevel: 6 }).toFile(outPath);
}

/**
 * Renderiza Cena 2 (Eureka / Virada) com Smartinho + selo das 3 grandes lojas.
 */
async function renderMascotScene2(outPath) {
  const base = await sharp(path.join(ASSETS_DIR, 'smartinho_02_eureka.jpg')).resize(W, H, { fit: 'cover' }).png().toBuffer();
  const logoPath = path.join(ASSETS_DIR, 'logo_precosmart.jpg');
  const logoBuf = fs.existsSync(logoPath) ? await sharp(logoPath).resize(210).png().toBuffer() : null;

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#060A14" stop-opacity="0.86"/>
        <stop offset="100%" stop-color="#060A14" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <rect width="${W}" height="460" fill="url(#topFade)"/>
    <rect x="120" y="295" width="260" height="64" rx="32" fill="#EE4D2D"/>
    <text x="250" y="338" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="#FFFFFF">SHOPEE</text>
    <rect x="410" y="295" width="260" height="64" rx="32" fill="#FFE600"/>
    <text x="540" y="338" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="900" fill="#0B1220">MERCADO LIVRE</text>
    <rect x="700" y="295" width="260" height="64" rx="32" fill="#00A8E1"/>
    <text x="830" y="338" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="#FFFFFF">AMAZON</text>
    <text x="540" y="425" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="900" fill="#10B981">CAÇADOR DE OFERTAS 24 HORAS</text>
  </svg>`;

  const layers = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (logoBuf) {
    const m = await sharp(logoBuf).metadata();
    layers.push({ input: logoBuf, top: 68, left: Math.round((W - (m.width || 210)) / 2), blend: 'lighten' });
  }
  await sharp(base).composite(layers).png({ compressionLevel: 6 }).toFile(outPath);
}

/**
 * Renderiza Cena 3 (Smartinho apontando para CIMA apresentando produto REAL de hoje!).
 */
async function renderMascotDealScene(deal, prodBuf, idx, total, outPath) {
  const base = await sharp(path.join(ASSETS_DIR, 'smartinho_03_present.jpg')).resize(W, H, { fit: 'cover' }).png().toBuffer();
  const badge = STORE_BADGES[deal.storeKey] || STORE_BADGES.shopee;
  const titleLines = wrapLines(deal.title, 28, 2);
  const savings = deal.origPrice > deal.salePrice ? Number((deal.origPrice - deal.salePrice).toFixed(2)) : 0;
  const hasDisc = savings >= 1 && deal.discPct >= 5;

  const prodImg = prodBuf
    ? await sharp(prodBuf).flatten({ background: '#ffffff' }).resize(520, 440, { fit: 'contain', background: '#ffffff' }).png().toBuffer()
    : null;

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <!-- Pill da loja no topo -->
    <rect x="190" y="78" width="700" height="66" rx="33" fill="${badge.accent}"/>
    <text x="540" y="122" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="900" fill="${badge.fg}" letter-spacing="2">ACHADO #0${idx} DE 0${total} • ${escXml(badge.label)}</text>

    <!-- Card branco flutuante iluminado acima das mãos do Smartinho -->
    <rect x="115" y="176" width="850" height="530" rx="38" fill="#FFFFFF"/>

    <!-- Faixa de título e preço impactante -->
    <rect x="115" y="728" width="850" height="320" rx="34" fill="#0B1326" fill-opacity="0.93" stroke="${badge.accent}" stroke-width="4"/>
    <text x="540" y="788" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="900" fill="#FFFFFF">${escXml(titleLines[0])}</text>
    ${titleLines[1] ? `<text x="540" y="832" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="700" fill="#CBD5E1">${escXml(titleLines[1])}</text>` : ''}

    ${hasDisc ? `<text x="540" y="886" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="700" fill="#94A3B8" text-decoration="line-through">De ${escXml(fmtBRL(deal.origPrice))}</text>` : ''}
    <text x="540" y="990" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="98" font-weight="900" fill="${badge.accent}">${escXml(fmtBRL(deal.salePrice))}</text>
    ${hasDisc ? `
      <rect x="275" y="1008" width="530" height="44" rx="22" fill="#10B981"/>
      <text x="540" y="1038" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="#FFFFFF">ECONOMIZE ${escXml(fmtBRL(savings))} AGORA!</text>
    ` : ''}
  </svg>`;

  const layers = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (prodImg) layers.push({ input: prodImg, top: 220, left: 280 });
  if (hasDisc) {
    const discSvg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <rect x="735" y="200" width="205" height="76" rx="22" fill="#EF4444"/>
      <text x="837" y="250" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="900" fill="#FFFFFF">-${deal.discPct}% OFF</text>
    </svg>`;
    layers.push({ input: Buffer.from(discSvg), top: 0, left: 0 });
  }
  await sharp(base).composite(layers).png({ compressionLevel: 6 }).toFile(outPath);
}

/**
 * Renderiza Cena 4 (Comemoração Final com Smartinho apontando para o QR Code + CTA VIP).
 */
async function renderMascotScene4Finale(outPath) {
  const base = await sharp(path.join(ASSETS_DIR, 'smartinho_04_celebrate.jpg')).resize(W, H, { fit: 'cover' }).png().toBuffer();
  const qrBuf = await QRCode.toBuffer(VIP_INVITE_URL, {
    width: 300,
    margin: 2,
    color: { dark: '#0B1220', light: '#FFFFFF' }
  });

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="botFade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#060A14" stop-opacity="0"/>
        <stop offset="35%" stop-color="#060A14" stop-opacity="0.92"/>
        <stop offset="100%" stop-color="#060A14" stop-opacity="0.98"/>
      </linearGradient>
    </defs>
    <rect x="0" y="960" width="${W}" height="960" fill="url(#botFade)"/>

    <!-- Card VIP onde o Smartinho aponta -->
    <rect x="85" y="1090" width="910" height="515" rx="40" fill="#0F1B33" fill-opacity="0.96" stroke="#10B981" stroke-width="4"/>
    <rect x="135" y="1132" width="490" height="54" rx="27" fill="#10B981"/>
    <text x="380" y="1168" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="#FFFFFF">ENTRADA 100% GRÁTIS</text>

    <text x="135" y="1265" font-family="Segoe UI, Arial, sans-serif" font-size="56" font-weight="900" fill="#FFFFFF">COMENTA</text>
    <text x="135" y="1340" font-family="Segoe UI, Arial, sans-serif" font-size="70" font-weight="900" fill="#FF7337">"QUERO"!</text>
    <text x="135" y="1404" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="700" fill="#CBD5E1">Envio os links no Direct</text>
    <text x="135" y="1444" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="700" fill="#FFE600">ou clique no LINK DA BIO!</text>

    <rect x="635" y="1145" width="320" height="320" rx="28" fill="#FFFFFF"/>
    <text x="795" y="1505" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="800" fill="#94A3B8">ESCANEIE O QR VIP</text>

    <rect x="135" y="1518" width="470" height="58" rx="29" fill="#EE4D2D"/>
    <text x="370" y="1556" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="900" fill="#FFFFFF">GRUPO VIP PREÇOSMART</text>
  </svg>`;

  await sharp(base)
    .composite([
      { input: Buffer.from(svg), top: 0, left: 0 },
      { input: qrBuf, top: 1155, left: 645 }
    ])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Gera o comercial animado completo com voz neural PT-BR, legendas TikTok, música e GPU NVENC.
 */
async function buildAnimatedMascotCommercial(opts = {}) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'precosmart_commercial_'));

  try {
    // 1. Coleta 3 ofertas reais variadas de hoje (2 Shopee + 1 Amazon Prime barato)
    const deals = [];
    if (isShopeeApiConfigured()) {
      const rawShp = await fetchExtraCommissionOffers({ limit: 10, minCommissionRate: 0.08, minRating: 4.6, minSales: 25 });
      for (const it of rawShp) {
        if (deals.length >= 2) break;
        const short = (await generateShopeeShortLink(it.productLink, ['precosmart', 'comercial'], { skipExpand: true })) || it.offerLink;
        if (!short) continue;
        deals.push({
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

    const rawAmz = await fetchLiveAmazonDeals({ limit: 5, maxFastTicket: 120 });
    for (const a of rawAmz) {
      if (deals.length >= 3) break;
      const sale = parsePriceBRL(a.priceCurrent) || 0;
      const orig = parsePriceBRL(a.priceOld) || 0;
      if (sale > 0 && a.imageUrl) {
        deals.push({
          storeKey: 'amazon',
          storeName: 'Amazon Prime',
          title: cleanProductTitle(a.title),
          salePrice: sale,
          origPrice: orig > sale ? orig : 0,
          discPct: a.discountPercent || (orig > sale ? Math.round(((orig - sale) / orig) * 100) : 0),
          url: a.affiliateUrl,
          imageUrl: a.imageUrl
        });
      }
    }

    if (deals.length < 3) {
      const rawMl = await fetchLiveMlDeals({ limit: 4 });
      for (const m of rawMl) {
        if (deals.length >= 3) break;
        const sale = parsePriceBRL(m.priceCurrent) || 0;
        const orig = parsePriceBRL(m.priceOld) || 0;
        if (sale > 0 && m.imageUrl) {
          deals.push({
            storeKey: 'ml',
            storeName: 'Mercado Livre',
            title: cleanProductTitle(m.title),
            salePrice: sale,
            origPrice: orig > sale ? orig : 0,
            discPct: m.discountPercent || 0,
            url: m.affiliateUrl,
            imageUrl: m.imageUrl
          });
        }
      }
    }

    // 2. Monta roteiro animado de propaganda (história com gancho, virada, 3 ofertas e convite VIP)
    const d1 = deals[0];
    const d2 = deals[1];
    const d3 = deals[2];

    const scriptScenes = [
      {
        id: 'sc1_shock',
        speech: 'Pera aí! Você ainda tá pagando preço cheio na internet? Para com isso agora!',
        motion: 'shock',
        subPosition: 'bottom'
      },
      {
        id: 'sc2_eureka',
        speech: 'Eu sou o robô do PreçoSmart! Fico vinte e quatro horas caçando onde o preço cai de verdade na Shopee, Amazon e Mercado Livre!',
        motion: 'zoom_in',
        subPosition: 'bottom'
      },
      {
        id: 'sc3_deal1',
        speech: `Olha o que saiu hoje! ${shortSpeechTitle(d1.title)} por apenas ${priceToSpeech(d1.salePrice)} na ${d1.storeName}!`,
        motion: 'zoom_soft',
        subPosition: 'bottom',
        deal: d1
      },
      {
        id: 'sc4_deal2',
        speech: `Tem também ${shortSpeechTitle(d2.title)} saindo por ${priceToSpeech(d2.salePrice)}! Quase de graça!`,
        motion: 'zoom_soft',
        subPosition: 'bottom',
        deal: d2
      },
      {
        id: 'sc5_deal3',
        speech: `E na ${d3.storeName}, ${shortSpeechTitle(d3.title)} por só ${priceToSpeech(d3.salePrice)}!`,
        motion: 'zoom_soft',
        subPosition: 'bottom',
        deal: d3
      },
      {
        id: 'sc6_finale',
        speech: 'Quer receber essas ofertas antes de acabarem? Comenta QUERO aqui embaixo ou entra grátis no Grupo VIP PreçoSmart pelo link da bio! Corre!',
        motion: 'zoom_out',
        subPosition: 'top'
      }
    ];

    // 3. Gera narração neural PT-BR cena a cena com Python edge-tts
    const scenesCfgPath = path.join(tmpDir, 'scenes.json');
    fs.writeFileSync(scenesCfgPath, JSON.stringify({
      voice: 'pt-BR-AntonioNeural',
      rate: '+13%',
      pitch: '+6Hz',
      scenes: scriptScenes.map((s) => ({ id: s.id, speech: s.speech }))
    }, null, 2), 'utf8');

    await execFileAsync('python', [TTS_SCRIPT, scenesCfgPath, tmpDir], { timeout: 60000 });
    const ttsManifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'tts_manifest.json'), 'utf8'));
    const ttsMap = new Map(ttsManifest.scenes.map((s) => [s.id, s]));

    // 4. Baixa fotos HD reais e renderiza todos os 6 frames em paralelo
    const prodBufs = await Promise.all(deals.map((d) => fetchImageBuf(d.imageUrl)));
    const imgPaths = {};
    await Promise.all([
      renderMascotScene1(imgPaths.sc1_shock = path.join(tmpDir, 'sc1_shock.png')),
      renderMascotScene2(imgPaths.sc2_eureka = path.join(tmpDir, 'sc2_eureka.png')),
      renderMascotDealScene(d1, prodBufs[0], 1, 3, imgPaths.sc3_deal1 = path.join(tmpDir, 'sc3_deal1.png')),
      renderMascotDealScene(d2, prodBufs[1], 2, 3, imgPaths.sc4_deal2 = path.join(tmpDir, 'sc4_deal2.png')),
      renderMascotDealScene(d3, prodBufs[2], 3, 3, imgPaths.sc5_deal3 = path.join(tmpDir, 'sc5_deal3.png')),
      renderMascotScene4Finale(imgPaths.sc6_finale = path.join(tmpDir, 'sc6_finale.png'))
    ]);

    // 5. Mede a duração exata de cada narração + adiciona respiro de 0.35s entre cenas
    const fadeDur = 0.35;
    const timeline = [];
    let cursorSec = 0;

    for (let i = 0; i < scriptScenes.length; i++) {
      const sc = scriptScenes[i];
      const tts = ttsMap.get(sc.id);
      const rawDur = await probeDuration(tts.audioPath);
      // Respiro extra na última cena para leitura do QR Code
      const padTail = i === scriptScenes.length - 1 ? 1.0 : 0.45;
      const sceneDur = Number((rawDur + padTail).toFixed(2));
      const startOffset = i === 0 ? 0 : Number((cursorSec - fadeDur).toFixed(2));

      timeline.push({
        ...sc,
        imgPath: imgPaths[sc.id],
        audioPath: tts.audioPath,
        words: tts.words || [],
        audioDur: rawDur,
        duration: sceneDur,
        startOffset
      });
      cursorSec = Number((startOffset + sceneDur).toFixed(2));
    }

    const totalDuration = cursorSec;

    // 6. Gera arquivo de legendas dinâmicas estilo TikTok/CapCut (.ass)
    const assPath = path.join(tmpDir, 'subtitles.ass');
    buildTikTokAssSubtitles(timeline, assPath);

    // 7. Monta pipeline FFmpeg completo:
    //    - Vídeo animado (shake/zoom/fade/slideleft/smoothleft/zoom-out)
    //    - Legendas .ass queimadas com nitidez máxima
    //    - Narração sincronizada exatamente no startOffset de cada cena (adelay)
    //    - Trilha comercial alegre em Dó Maior (C-G-Am-F, 124 BPM) mixada suavemente atrás da voz!
    const inputs = [];
    const vFilters = [];
    const aFilters = [];

    for (let i = 0; i < timeline.length; i++) {
      const sc = timeline[i];
      inputs.push('-i', sc.imgPath);
      const frames = Math.round(sc.duration * 30);
      let zpExpr;
      if (sc.motion === 'shock') {
        // Zoom rápido + micro-tremor dramático nos primeiros 18 frames
        zpExpr = `scale=1180:2098,zoompan=z='min(1.0+0.0022*on,1.09)':x='iw/2-(iw/zoom/2)+if(lt(on,18),14*sin(on*2.4),0)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else if (sc.motion === 'zoom_out') {
        zpExpr = `scale=1180:2098,zoompan=z='max(1.08-0.0009*on,1.0)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else if (sc.motion === 'zoom_in') {
        zpExpr = `scale=1160:2062,zoompan=z='min(1.0+0.0009*on,1.07)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else {
        zpExpr = `scale=1150:2044,zoompan=z='min(1.0+0.0007*on,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      }
      vFilters.push(`[${i}:v]${zpExpr},format=yuv420p,setsar=1,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`);
    }

    // Encadeia transições animadas rápidas entre cenas
    const transitions = ['wipeleft', 'slideleft', 'smoothleft', 'slideup', 'radial'];
    let prevV = 'v0';
    for (let i = 1; i < timeline.length; i++) {
      const tr = transitions[(i - 1) % transitions.length];
      const nextV = `xf${i}`;
      vFilters.push(`[${prevV}][v${i}]xfade=transition=${tr}:duration=${fadeDur}:offset=${timeline[i].startOffset}[${nextV}]`);
      prevV = nextV;
    }

    // Escapa caminho do arquivo ASS para Windows FFmpeg subtitles filter
    const assEscaped = assPath.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '$1\\:');
    vFilters.push(`[${prevV}]ass='${assEscaped}'[vfinal]`);

    // Inputs de narração sincronizados no tempo exato de cada cena
    const voiceLabels = [];
    for (let i = 0; i < timeline.length; i++) {
      const sc = timeline[i];
      const inIdx = timeline.length + i;
      inputs.push('-i', sc.audioPath);
      const delayMs = Math.round(sc.startOffset * 1000);
      aFilters.push(`[${inIdx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=1.35[va${i}]`);
      voiceLabels.push(`[va${i}]`);
    }
    aFilters.push(`${voiceLabels.join('')}amix=inputs=${timeline.length}:duration=longest:dropout_transition=0:normalize=0[voice_mix]`);

    // Trilha de propaganda alegre (progressão energética pop major + kick leve a 124 BPM, mixada suavemente a -17dB atrás da voz)
    const musicIdx = timeline.length * 2;
    const bgmExpr =
      `0.055*(sin(2*PI*261.63*t)+0.55*sin(2*PI*329.63*t)+0.45*sin(2*PI*392.00*t))*(0.4+0.6*pow(sin(PI*2.06*t),2))` +
      `+0.075*sin(2*PI*130.81*t)*exp(-7*mod(t,0.484))` +
      `+0.03*sin(2*PI*523.25*t)*exp(-12*mod(t+0.242,0.484))`;
    inputs.push('-f', 'lavfi', '-t', String(totalDuration), '-i', `aevalsrc='${bgmExpr}':s=44100:c=stereo`);
    aFilters.push(`[${musicIdx}:a]afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0.5, totalDuration - 1.0).toFixed(2)}:d=1.0[bgm]`);
    aFilters.push(`[voice_mix][bgm]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[afinal]`);

    const outMp4 = path.join(OUT_DIR, '04_Comercial_Animado_Smartinho_PrecoSmart.mp4');
    const filterComplex = [...vFilters, ...aFilters].join(';');
    const commonArgs = ['-y', ...inputs, '-filter_complex', filterComplex, '-map', '[vfinal]', '-map', '[afinal]'];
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
      ], { timeout: 90000 });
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
      ], { timeout: 120000 });
    }

    // Salva legenda + resposta do Direct para o comercial
    const captionTxt = [
      '=== COMERCIAL ANIMADO: 04_Comercial_Animado_Smartinho_PrecoSmart.mp4 ===',
      '',
      'LEGENDA PARA POSTAR NO REELS / TIKTOK / SHORTS:',
      `🤖 O Smartinho não aguenta ver ninguém pagando preço cheio na internet! 😂🔥`,
      '',
      'Olha o que ele garimpou HOJE pra você:',
      ...deals.map((d, i) => `${i + 1}️⃣ ${d.title} — ${fmtBRL(d.salePrice)} (${d.storeName})`),
      '',
      '💬 COMENTA "QUERO" AQUI EMBAIXO que o Smartinho manda os links oficiais + convite GRÁTIS pro Grupo VIP no seu Direct! 👇',
      '',
      '📲 Link do Grupo VIP também na BIO!',
      '#precosmart #achadinhos #achadinhosshopee #amazonbrasil #mercadolivre #promocoes #ofertasdodia #economizar',
      '',
      '=== RESPOSTA PRONTA PRO DIRECT (QUEM COMENTAR "QUERO") ===',
      'Oi! 🤖🔥 Aqui é o PreçoSmart! Os links oficiais dos achados do vídeo estão aqui:',
      '',
      ...deals.map((d, i) => `*${i + 1}. ${d.title}* (${fmtBRL(d.salePrice)})\n🔗 ${d.url}\n`),
      `🎁 Entre GRÁTIS no Grupo VIP do WhatsApp pra pegar ofertas antes do preço subir:\n👉 ${VIP_INVITE_URL}`
    ].join('\n');

    const captionPath = path.join(OUT_DIR, 'LEGENDA_COMERCIAL_SMARTINHO.txt');
    fs.writeFileSync(captionPath, captionTxt, 'utf8');

    return {
      ok: true,
      file: outMp4,
      captionFile: captionPath,
      durationSec: totalDuration,
      encoder,
      voice: 'pt-BR-AntonioNeural',
      deals: deals.map((d) => ({ store: d.storeName, title: d.title, price: fmtBRL(d.salePrice) }))
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) {
  buildAnimatedMascotCommercial()
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error('[CommercialFactory] Erro:', err.message);
      process.exit(1);
    });
}

module.exports = { buildAnimatedMascotCommercial };
