'use strict';

/**
 * Fábrica de Comercial Animado — Diálogo "Thiago & Smartinho" (9:16 • 1080×1920 • 30fps)
 * -----------------------------------------------------------------------------------------
 * Cria um comercial animado estilo Pixar/TikTok com dois amigos conversando:
 *   - THIAGO (versão 3D Pixar do criador do PreçoSmart, voz natural PT-BR + legendas ciano/branco)
 *   - SMARTINHO (mascote robô 3D do PreçoSmart, voz robótica animada PT-BR + legendas amarelo pop)
 *
 * Recursos profissionais:
 *   - 4 cenas 3D Pixar consistentes (choque, zoeira, vitrine dupla e celebração com QR Code)
 *   - Duas vozes neurais PT-BR distintas (edge-tts + EQ dedicada por personagem)
 *   - Visualizador de ondas sonoras (showwaves) reagindo ao vivo à fala dos personagens
 *   - Legendas dinâmicas estilo CapCut/TikTok com pop-in sincronizado palavra a palavra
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

function formatAssTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const ss = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - ss) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escAssText(t) {
  return String(t || '').replace(/[{}]/g, '').replace(/\r?\n/g, ' ').trim();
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
 * Gera legendas dinâmicas estilo CapCut/TikTok diferenciadas por personagem:
 *   - Thiago: Branco super nítido com contorno ciano escuro / sombra neon
 *   - Smartinho: Amarelo vibrante comercial com contorno preto forte
 */
function buildDialogueAssSubtitles(timeline, outAssPath) {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: ThiagoBottom,Arial Black,72,&H00FFFFFF,&H00FFFF00,&H00381C00,&H80000000,-1,0,0,0,100,100,1,0,1,7,4,2,70,70,115,1
Style: ThiagoTop,Arial Black,68,&H00FFFFFF,&H00FFFF00,&H00381C00,&H80000000,-1,0,0,0,100,100,1,0,1,7,4,8,70,70,175,1
Style: SmartinhoBottom,Arial Black,72,&H0000EAFF,&H00FFFFFF,&H000B0704,&H80000000,-1,0,0,0,100,100,1,0,1,7,4,2,70,70,115,1
Style: SmartinhoTop,Arial Black,68,&H0000EAFF,&H00FFFFFF,&H000B0704,&H80000000,-1,0,0,0,100,100,1,0,1,7,4,8,70,70,175,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines = [];
  for (const sc of timeline) {
    const isThiago = sc.speaker === 'thiago';
    const style = sc.subPosition === 'top'
      ? (isThiago ? 'ThiagoTop' : 'SmartinhoTop')
      : (isThiago ? 'ThiagoBottom' : 'SmartinhoBottom');
    const words = sc.words || [];

    if (!words.length) {
      const start = formatAssTime(sc.startOffset + 0.05);
      const end = formatAssTime(sc.startOffset + Math.max(0.6, sc.audioDur));
      lines.push(`Dialogue: 0,${start},${end},${style},,0,0,0,,{\\fscx85\\fscy85\\t(0,90,\\fscx106\\fscy106)\\t(90,160,\\fscx100\\fscy100)}${escAssText(sc.speech).toUpperCase()}`);
      continue;
    }

    // Blocos ágeis de 3 palavras para leitura instantânea no Reels/TikTok
    let i = 0;
    while (i < words.length) {
      let chunk = words.slice(i, i + 3);
      if (chunk.length === 3 && chunk.map((w) => w.text).join(' ').length > 22) {
        chunk = words.slice(i, i + 2);
      }
      const chunkStart = sc.startOffset + chunk[0].start;
      const nextWord = words[i + chunk.length];
      const rawEnd = nextWord ? sc.startOffset + nextWord.start : sc.startOffset + chunk[chunk.length - 1].end + 0.22;
      const chunkEnd = Math.min(sc.startOffset + sc.duration - 0.04, Math.max(chunkStart + 0.22, rawEnd));

      const txt = escAssText(chunk.map((w) => w.text).join(' ')).toUpperCase();
      const pop = '{\\fscx84\\fscy84\\t(0,80,\\fscx109\\fscy109)\\t(80,150,\\fscx100\\fscy100)}';
      lines.push(`Dialogue: 0,${formatAssTime(chunkStart)},${formatAssTime(chunkEnd)},${style},,0,0,0,,${pop}${txt}`);
      i += chunk.length;
    }
  }

  fs.writeFileSync(outAssPath, header + lines.join('\n') + '\n', 'utf8');
}

/**
 * Gera cabeçalho superior consistente dentro da zona segura (não sofre corte no zoompan).
 * Esquerda: selo do personagem falando | Direita: selo de status/etapa.
 * Centro (entre x=430 e x=650): espaço limpo reservado para a onda sonora ao vivo!
 */
function buildSpeakerHeaderSvg(speaker, subtitleRight) {
  const isThiago = speaker === 'thiago';
  const pillFill = isThiago ? '#06B6D4' : '#FF5C00';
  const pillStroke = isThiago ? '#67E8F9' : '#FDBA74';
  const label = isThiago ? 'THIAGO FALANDO' : 'SMARTINHO IA';

  return `
    <rect x="52" y="72" width="368" height="64" rx="32" fill="rgba(7,11,26,0.90)" stroke="${pillStroke}" stroke-width="3"/>
    <circle cx="90" cy="104" r="13" fill="${pillFill}"/>
    <circle cx="90" cy="104" r="5" fill="#FFFFFF"/>
    <text x="120" y="113" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="900" fill="#FFFFFF" letter-spacing="0.8">${escXml(label)}</text>

    <rect x="690" y="72" width="338" height="64" rx="32" fill="rgba(7,11,26,0.90)" stroke="rgba(255,255,255,0.28)" stroke-width="2.5"/>
    <text x="859" y="113" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="#E2E8F0" letter-spacing="1">${escXml(subtitleRight)}</text>
  `;
}

/**
 * Cena 1 — Thiago em choque olhando o celular + Smartinho curioso ao lado.
 */
async function renderBuddyScene1Shock(outPath) {
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_01_shock.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.88"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="botFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0.90"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="320" fill="url(#topFade)"/>
    <rect x="0" y="1460" width="${W}" height="460" fill="url(#botFade)"/>

    ${buildSpeakerHeaderSvg('thiago', 'PREÇOSMART VIP')}

    <rect x="190" y="170" width="700" height="74" rx="37" fill="#EF4444" stroke="#FECACA" stroke-width="3"/>
    <text x="540" y="218" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="33" font-weight="900" fill="#FFFFFF" letter-spacing="1.5">PREÇO CHEIO NUNCA MAIS!</text>
  </svg>`;

  await sharp(base)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cena 2 — Smartinho zoando o Thiago com sacolas holográficas flutuando.
 */
async function renderBuddyScene2Banter(outPath) {
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_02_banter.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.88"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="botFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0.90"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${W}" height="320" fill="url(#topFade)"/>
    <rect x="0" y="1480" width="${W}" height="440" fill="url(#botFade)"/>

    ${buildSpeakerHeaderSvg('smartinho', 'RADAR 24H ATIVO')}

    <rect x="130" y="170" width="820" height="72" rx="36" fill="rgba(11,18,38,0.88)" stroke="#FF7337" stroke-width="3"/>
    <text x="540" y="216" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="900" fill="#FFE600" letter-spacing="1">SHOPEE  •  AMAZON  •  MERCADO LIVRE</text>
  </svg>`;

  await sharp(base)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cenas 3, 4 e 5 — Thiago e Smartinho na base apontando para cima, onde brilha o Card REAL da oferta!
 */
async function renderBuddyDealScene(deal, prodBuf, index, total, speaker, outPath) {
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
  const cardBorder = speaker === 'thiago' ? '#22D3EE' : theme.accent;

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="priceGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${theme.accent}"/>
        <stop offset="100%" stop-color="${theme.accent2}"/>
      </linearGradient>
      <linearGradient id="botFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0.92"/>
      </linearGradient>
    </defs>

    <rect x="0" y="1590" width="${W}" height="330" fill="url(#botFade)"/>

    ${buildSpeakerHeaderSvg(speaker, `ACHADO ${index} DE ${total}`)}

    <!-- Card luminoso de produto posicionado acima da cabeça/mão do Thiago e Smartinho (y: 174..1074) -->
    <rect x="72" y="174" width="936" height="900" rx="44" fill="rgba(9,14,32,0.92)" stroke="${cardBorder}" stroke-width="5"/>

    <!-- Selos loja + desconto -->
    <rect x="106" y="206" width="430" height="60" rx="30" fill="${theme.accent}"/>
    <text x="321" y="246" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="900" fill="${deal.storeKey === 'ml' ? '#111827' : '#FFFFFF'}">${escXml(theme.label)}</text>

    <rect x="674" y="206" width="300" height="60" rx="30" fill="#16A34A"/>
    <text x="824" y="246" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="29" font-weight="900" fill="#FFFFFF">${escXml(discText)}</text>

    <!-- Moldura branca da foto real do produto -->
    <rect x="315" y="294" width="450" height="430" rx="34" fill="#FFFFFF"/>

    <!-- Título do produto -->
    <text x="540" y="786" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="37" font-weight="900" fill="#FFFFFF">${escXml(titleLines[0] || '')}</text>
    ${titleLines[1] ? `<text x="540" y="832" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="33" font-weight="700" fill="#CBD5E1">${escXml(titleLines[1])}</text>` : ''}

    <!-- Barra de preço -->
    <rect x="114" y="864" width="852" height="174" rx="34" fill="url(#priceGrad)"/>
    ${hasOld
      ? `<text x="540" y="906" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="800" fill="${deal.storeKey === 'ml' ? '#1F2937' : '#FFF7ED'}" text-decoration="line-through">De ${escXml(fmtBRL(deal.origPrice))}</text>`
      : `<text x="540" y="906" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="800" fill="${deal.storeKey === 'ml' ? '#1F2937' : '#FFF7ED'}">MENOR PREÇO DO RADAR HOJE</text>`}
    <text x="540" y="984" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="78" font-weight="900" fill="${deal.storeKey === 'ml' ? '#0F172A' : '#FFFFFF'}">${escXml(fmtBRL(deal.salePrice))}</text>
    ${savings >= 5
      ? `<text x="540" y="1024" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="${deal.storeKey === 'ml' ? '#111827' : '#FEF08A'}">ECONOMIZE ${escXml(fmtBRL(savings))} HOJE!</text>`
      : ''}
  </svg>`;

  const composites = [{ input: Buffer.from(svg), top: 0, left: 0 }];
  if (productLayer) {
    composites.push({ input: productLayer, top: 314, left: 345 });
  }

  await sharp(base)
    .composite(composites)
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

/**
 * Cenas 6 e 7 — Final festivo com Thiago e Smartinho celebrando e apontando para o QR Code + CTA!
 * Posicionado em y=1260..1810 para ficar 100% livre abaixo das mãos e botas dos personagens.
 */
async function renderBuddySceneFinale(speaker, outPath) {
  const base = await sharp(path.join(ASSETS_DIR, 'thiago_smartinho_04_finale.jpg'))
    .resize(W, H, { fit: 'cover', position: 'center' })
    .png()
    .toBuffer();

  const qrBuf = await QRCode.toBuffer(GROUP_LINK, {
    width: 300,
    margin: 2,
    color: { dark: '#0B1226', light: '#FFFFFF' }
  });

  const panelStroke = speaker === 'thiago' ? '#22D3EE' : '#FFE600';

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#050816" stop-opacity="0.92"/>
        <stop offset="100%" stop-color="#050816" stop-opacity="0"/>
      </linearGradient>
    </defs>

    <rect x="0" y="0" width="${W}" height="380" fill="url(#topFade)"/>

    ${buildSpeakerHeaderSvg(speaker, 'ENTRADA 100% GRÁTIS')}

    <!-- Painel inferior VIP posicionado exatamente onde Thiago e Smartinho apontam (y: 1255..1815) -->
    <rect x="64" y="1255" width="952" height="555" rx="44" fill="rgba(9,14,32,0.95)" stroke="${panelStroke}" stroke-width="5"/>

    <rect x="108" y="1296" width="490" height="58" rx="29" fill="#22C55E"/>
    <text x="353" y="1335" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="900" fill="#052E16">100% GRÁTIS NO WHATSAPP</text>

    <text x="114" y="1434" font-family="Segoe UI, Arial, sans-serif" font-size="56" font-weight="900" fill="#FFFFFF">COMENTA</text>
    <text x="114" y="1512" font-family="Segoe UI, Arial, sans-serif" font-size="72" font-weight="900" fill="#FF7337">"QUERO"!</text>
    <text x="114" y="1578" font-family="Segoe UI, Arial, sans-serif" font-size="29" font-weight="700" fill="#CBD5E1">Mando os links no Direct</text>
    <text x="114" y="1620" font-family="Segoe UI, Arial, sans-serif" font-size="29" font-weight="800" fill="#FFE600">ou clique no LINK DA BIO!</text>

    <rect x="114" y="1668" width="484" height="66" rx="33" fill="#EE4D2D"/>
    <text x="356" y="1711" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="900" fill="#FFFFFF">GRUPO VIP PREÇOSMART</text>

    <!-- QR Code VIP oficial -->
    <rect x="646" y="1325" width="324" height="324" rx="28" fill="#FFFFFF"/>
    <text x="808" y="1698" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="24" font-weight="900" fill="#38BDF8">ESCANEIE O QR VIP</text>
    <text x="808" y="1736" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" fill="#94A3B8">THIAGO + SMARTINHO</text>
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
 * Gera o comercial animado completo "Thiago & Smartinho" com 2 vozes PT-BR,
 * legendas coloridas por personagem, ondas sonoras ao vivo e GPU GTX 1660 SUPER NVENC.
 */
async function buildBuddyDialogueCommercial() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'precosmart_buddy_'));

  try {
    // 1. Coleta 3 ofertas reais variadas de hoje (2 Shopee alta comissão + 1 Amazon Prime / ML)
    const deals = [];
    if (isShopeeApiConfigured()) {
      const rawShp = await fetchExtraCommissionOffers({ limit: 10, minCommissionRate: 0.08, minRating: 4.6, minSales: 25 });
      for (const it of rawShp) {
        if (deals.length >= 2) break;
        const short = (await generateShopeeShortLink(it.productLink, ['precosmart', 'buddy'], { skipExpand: true })) || it.offerLink;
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

    if (deals.length < 3) {
      throw new Error(`Ofertas insuficientes para o comercial (${deals.length}/3).`);
    }

    const [d1, d2, d3] = deals;

    // 2. Roteiro animado de diálogo entre dois amigos (Thiago + Smartinho)
    //    Voz do Thiago: natural, firme e simpática (rate +9%, pitch -5Hz)
    //    Voz do Smartinho: energética, alegre e robótica-fofa (rate +16%, pitch +26Hz)
    const scriptScenes = [
      {
        id: 'c1_thiago_shock',
        speaker: 'thiago',
        voice: 'pt-BR-AntonioNeural',
        rate: '+9%',
        pitch: '-5Hz',
        speech: 'Ô Smartinho, olha esse absurdo! Fui comprar na internet e tá tudo pela hora da morte!',
        motion: 'shock',
        subPosition: 'bottom'
      },
      {
        id: 'c2_smartinho_tease',
        speaker: 'smartinho',
        voice: 'pt-BR-AntonioNeural',
        rate: '+16%',
        pitch: '+26Hz',
        speech: 'Hahaha, calma aí Thiago! Só paga preço cheio quem não tá no PreçoSmart! Olha o que eu acabei de achar hoje!',
        motion: 'pan_right',
        subPosition: 'bottom'
      },
      {
        id: 'c3_deal1_smartinho',
        speaker: 'smartinho',
        voice: 'pt-BR-AntonioNeural',
        rate: '+16%',
        pitch: '+26Hz',
        speech: `Primeiro: ${shortSpeechTitle(d1.title)} caiu pra apenas ${priceToSpeech(d1.salePrice)} na ${d1.storeName}!`,
        motion: 'deal_steady',
        subPosition: 'bottom',
        deal: d1
      },
      {
        id: 'c4_deal2_thiago',
        speaker: 'thiago',
        voice: 'pt-BR-AntonioNeural',
        rate: '+10%',
        pitch: '-4Hz',
        speech: `Mentira! E olha esse ${shortSpeechTitle(d2.title)} saindo por ${priceToSpeech(d2.salePrice)}! Tá barato demais!`,
        motion: 'deal_steady',
        subPosition: 'bottom',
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
        subPosition: 'bottom',
        deal: d3
      },
      {
        id: 'c6_finale_thiago',
        speaker: 'thiago',
        voice: 'pt-BR-AntonioNeural',
        rate: '+10%',
        pitch: '-4Hz',
        speech: 'Galera, não dá bobeira pagando caro não!',
        motion: 'deal_steady',
        subPosition: 'top'
      },
      {
        id: 'c7_finale_smartinho',
        speaker: 'smartinho',
        voice: 'pt-BR-AntonioNeural',
        rate: '+15%',
        pitch: '+26Hz',
        speech: 'Comenta QUERO aqui embaixo ou entra grátis no Grupo VIP PreçoSmart pelo link da bio! Corre!',
        motion: 'deal_steady',
        subPosition: 'top'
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

    // 4. Baixa fotos HD reais e renderiza todos os 7 frames em paralelo
    const prodBufs = await Promise.all(deals.map((d) => fetchImageBuf(upgradeToHdImage ? upgradeToHdImage(d.imageUrl) : d.imageUrl)));
    const imgPaths = {};
    await Promise.all([
      renderBuddyScene1Shock(imgPaths.c1_thiago_shock = path.join(tmpDir, 'c1_thiago_shock.png')),
      renderBuddyScene2Banter(imgPaths.c2_smartinho_tease = path.join(tmpDir, 'c2_smartinho_tease.png')),
      renderBuddyDealScene(d1, prodBufs[0], 1, 3, 'smartinho', imgPaths.c3_deal1_smartinho = path.join(tmpDir, 'c3_deal1_smartinho.png')),
      renderBuddyDealScene(d2, prodBufs[1], 2, 3, 'thiago', imgPaths.c4_deal2_thiago = path.join(tmpDir, 'c4_deal2_thiago.png')),
      renderBuddyDealScene(d3, prodBufs[2], 3, 3, 'smartinho', imgPaths.c5_deal3_smartinho = path.join(tmpDir, 'c5_deal3_smartinho.png')),
      renderBuddySceneFinale('thiago', imgPaths.c6_finale_thiago = path.join(tmpDir, 'c6_finale_thiago.png')),
      renderBuddySceneFinale('smartinho', imgPaths.c7_finale_smartinho = path.join(tmpDir, 'c7_finale_smartinho.png'))
    ]);

    // 5. Calcula linha do tempo exata com cortes dinâmicos e rápidos de diálogo
    const timeline = [];
    let cursorSec = 0;

    for (let i = 0; i < scriptScenes.length; i++) {
      const sc = scriptScenes[i];
      const tts = ttsMap.get(sc.id);
      const rawDur = await probeDuration(tts.audioPath);
      const fadeDur = i === scriptScenes.length - 1 ? 0.18 : 0.30; // Corte ágil no bate-bola final
      const padTail = i === scriptScenes.length - 1 ? 1.15 : (i === scriptScenes.length - 2 ? 0.25 : 0.38);
      const sceneDur = Number((rawDur + padTail).toFixed(2));
      const startOffset = i === 0 ? 0 : Number((cursorSec - fadeDur).toFixed(2));

      timeline.push({
        ...sc,
        imgPath: imgPaths[sc.id],
        audioPath: tts.audioPath,
        words: tts.words || [],
        audioDur: rawDur,
        duration: sceneDur,
        fadeDur,
        startOffset
      });
      cursorSec = Number((startOffset + sceneDur).toFixed(2));
    }

    const totalDuration = cursorSec;

    // 6. Gera legendas dinâmicas estilo TikTok/CapCut diferenciadas por personagem (.ass)
    const assPath = path.join(tmpDir, 'subtitles.ass');
    buildDialogueAssSubtitles(timeline, assPath);

    // 7. Monta pipeline FFmpeg completo:
    //    - Câmera dinâmica (tremor de susto, zoom-in, pan suave para quem está falando)
    //    - Visualizador de ondas sonoras (showwaves) reagindo ao vivo à fala no selo do topo direito!
    //    - Legendas .ass coloridas por personagem
    //    - Duas chains de EQ (voz humana encorpada p/ Thiago vs brilho robótico-divertido p/ Smartinho)
    //    - Trilha comercial pop alegre a 126 BPM mixada suavemente abaixo da voz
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
      } else if (sc.motion === 'deal_steady') {
        // Zoom suave e perfeitamente centralizado para manter o card de oferta e QR 100% íntegros
        zpExpr = `scale=1120:1992,zoompan=z='min(1.0+0.00035*on,1.028)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
      } else {
        zpExpr = `scale=1140:2026,zoompan=z='min(1.0+0.0005*on,1.035)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30`;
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

    // Mixagem das vozes com EQ distinta por personagem + duplicação p/ alimentar o visualizador showwaves
    const voiceLabels = [];
    for (let i = 0; i < timeline.length; i++) {
      const sc = timeline[i];
      const inIdx = timeline.length + i;
      inputs.push('-i', sc.audioPath);
      const delayMs = Math.round(sc.startOffset * 1000);
      const characterFx = sc.speaker === 'thiago'
        ? 'highpass=f=85,equalizer=f=210:t=q:w=1.2:g=2,equalizer=f=3200:t=q:w=1.5:g=1.5,volume=1.42'
        : 'highpass=f=170,equalizer=f=2600:t=q:w=1.4:g=3,aecho=0.82:0.88:11:0.15,volume=1.35';
      aFilters.push(`[${inIdx}:a]aresample=44100,aformat=channel_layouts=stereo,${characterFx},adelay=${delayMs}|${delayMs}[va${i}]`);
      voiceLabels.push(`[va${i}]`);
    }
    aFilters.push(`${voiceLabels.join('')}amix=inputs=${timeline.length}:duration=longest:dropout_transition=0:normalize=0,asplit=2[voice_mix][voice_viz]`);

    // Onda sonora neon transparente reagindo à voz no centro superior entre as 2 pílulas (x=434, y=72, 236x56)
    // eof_action=pass garante que o vídeo vá até o último milissegundo em sincronia exata com o áudio!
    vFilters.push(`[voice_viz]showwaves=s=236x56:mode=cline:rate=30:colors=0x00E5FF|0xFF7337:scale=sqrt,colorkey=0x000000:0.18:0.15,format=rgba[waves]`);
    vFilters.push(`[${prevV}][waves]overlay=x=434:y=72:eof_action=pass[vwave]`);

    const assEscaped = assPath.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '$1\\:');
    vFilters.push(`[vwave]ass='${assEscaped}'[vfinal]`);

    // Trilha de propaganda animada (126 BPM pop major suave atrás do diálogo)
    const musicIdx = timeline.length * 2;
    const bgmExpr =
      `0.050*(sin(2*PI*293.66*t)+0.55*sin(2*PI*369.99*t)+0.45*sin(2*PI*440.00*t))*(0.4+0.6*pow(sin(PI*2.10*t),2))` +
      `+0.070*sin(2*PI*146.83*t)*exp(-7*mod(t,0.476))` +
      `+0.028*sin(2*PI*587.33*t)*exp(-12*mod(t+0.238,0.476))`;
    inputs.push('-f', 'lavfi', '-t', String(totalDuration), '-i', `aevalsrc='${bgmExpr}':s=44100:c=stereo`);
    aFilters.push(`[${musicIdx}:a]afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0.5, totalDuration - 1.0).toFixed(2)}:d=1.0[bgm]`);
    aFilters.push(`[voice_mix][bgm]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[afinal]`);

    const outMp4 = path.join(OUT_DIR, '05_Comercial_Animado_Thiago_e_Smartinho.mp4');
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

    const captionText = [
      '=== COMERCIAL ANIMADO: 05_Comercial_Animado_Thiago_e_Smartinho.mp4 ===',
      '',
      'LEGENDA PARA POSTAR NO REELS / TIKTOK / SHORTS:',
      '😂🔥 Fui reclamar que tá tudo caro na internet e o Smartinho me deu uma aula de economia ao vivo! 🤖⚡',
      '',
      'Olha os 3 achados reais que a gente separou HOJE pra vocês:',
      `1️⃣ ${d1.title} — ${fmtBRL(d1.salePrice)} (${d1.storeName})`,
      `2️⃣ ${d2.title} — ${fmtBRL(d2.salePrice)} (${d2.storeName})`,
      `3️⃣ ${d3.title} — ${fmtBRL(d3.salePrice)} (${d3.storeName})`,
      '',
      '💬 COMENTA "QUERO" AQUI EMBAIXO que eu mando todos os links oficiais + convite GRÁTIS pro Grupo VIP PreçoSmart no seu Direct! 👇',
      '',
      '📲 Link do Grupo VIP também na BIO!',
      '#precosmart #achadinhos #achadinhosshopee #amazonbrasil #mercadolivre #promocoes #ofertasdodia #economizar',
      '',
      '=== RESPOSTA PRONTA PRO DIRECT (QUEM COMENTAR "QUERO") ===',
      'Fala! Tudo certo? Aqui é o Thiago do PreçoSmart! 🤖🔥 Os links oficiais dos achados do vídeo estão aqui:',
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
      '🎁 Entre GRÁTIS no nosso Grupo VIP do WhatsApp pra receber antes do preço subir:',
      `👉 ${GROUP_LINK}`
    ].join('\n');

    const captionPath = path.join(OUT_DIR, 'LEGENDA_COMERCIAL_THIAGO_SMARTINHO.txt');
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
    console.log('🎬 Produzindo Comercial Animado "Thiago & Smartinho" (2 vozes PT-BR + ondas ao vivo + GTX 1660 SUPER NVENC)...');
    const res = await buildBuddyDialogueCommercial();
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`✅ Pronto em ${elapsed}s | Encoder: ${res.encoder} | ${res.durationSec}s | ${res.sizeMB} MB`);
    console.log(`📁 MP4: ${res.outMp4}`);
    console.log(`📝 Legenda: ${res.captionPath}`);
    for (const d of res.deals) {
      console.log(`   • [${d.store}] ${d.title.slice(0, 52)} — ${d.salePrice}`);
    }
  })().catch((err) => {
    console.error('❌ Erro ao gerar comercial Thiago & Smartinho:', err.message);
    process.exit(1);
  });
}

module.exports = { buildBuddyDialogueCommercial };
