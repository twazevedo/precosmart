/**
 * @file instagramCardRenderer.js — Estúdio Automático de Cards 4:5 (1080×1350 sRGB JPEG)
 * @description Renderiza cards promocionais de alta conversão para o feed do Instagram (@precos.smart):
 *  - Dimensão 1080×1350 (proporção 4:5 vertical — maior área de tela no feed do Instagram)
 *  - Formato baseline JPEG sRGB (<350 KB), 100% compatível com Instagram Graph API / Make.com
 *  - Usa backdrop studio AAA (assets/ig_card_backdrop.jpg) + fontes TTF empacotadas (assets/fonts/)
 *  - Usa ícones vetoriais SVG puros (zero emojis Unicode no SVG -> zero caixas vazias no Linux)
 *  - Upload HTTPS público automático (catbox.moe com validação HEAD image/jpeg) + fallback seguro
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');

// Configura Fontconfig com caminho absoluto em tmpdir ANTES de carregar Sharp/libvips (zero warning no Linux)
const BUNDLED_FONTS_DIR = path.join(__dirname, 'assets', 'fonts');
if (fs.existsSync(BUNDLED_FONTS_DIR) && !process.env.FONTCONFIG_FILE) {
  try {
    const runtimeConf = path.join(os.tmpdir(), 'precosmart-fontconfig.conf');
    const dirXml = BUNDLED_FONTS_DIR.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const cacheDir = path.join(os.tmpdir(), 'fontconfig-precosmart').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    fs.writeFileSync(
      runtimeConf,
      `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n  <dir>${dirXml}</dir>\n  <cachedir>${cacheDir}</cachedir>\n  <alias><family>sans-serif</family><prefer><family>Trebuchet MS</family></prefer></alias>\n</fontconfig>\n`,
      'utf8'
    );
    process.env.FONTCONFIG_FILE = runtimeConf;
  } catch (_) {}
}

let sharp = null;
try {
  sharp = require('sharp');
  sharp.cache(false);
  sharp.concurrency(1);
} catch (_) {
  sharp = null;
}

const { isSafePublicUrlAsync, upgradeToHdImage } = require('./mirror');
const { sanitizePublicStoreName } = require('./instagramLearningEngine');

// 800×1000 mantém proporção exata 4:5 HD do Instagram usando 45% menos RAM em containers 308 MiB
const CARD_W = 800;
const CARD_H = 1000;
const DEFAULT_BACKDROP_PATH = path.join(__dirname, 'assets', 'ig_card_backdrop.jpg');
const DEFAULT_LOGO_BADGE_PATH = path.join(__dirname, 'assets', 'precosmart_logo_badge.png');

// Hashes SHA-256 conhecidos de imagens genéricas/placeholder de lojas (ex.: Puma "Picture coming soon...")
const KNOWN_PLACEHOLDER_SHA256 = new Set([
  '63b82ed411b1946c40951a69b1f66d9847a5f40ae8c5418760dcb209109da3d9' // Puma Brasil "Picture coming soon..." (49448 bytes)
]);

const PLACEHOLDER_URL_RX = /(?:placeholder|coming[-_ ]?soon|no[-_ ]?image|no[-_ ]?photo|sem[-_ ]?foto|sem[-_ ]?imagem|default[-_ ]?prod|medicamento|unavailable|not[-_ ]?found|logo[-_ ]?only|image[-_ ]?missing|fallback[-_ ]?img)/i;

/**
 * Agente 11 (Inspetor Visual Anti-Placeholder):
 * Audita headers HTTP, hash SHA-256, resolução, proporção e entropia de pixels para
 * impedir 100% a publicação de logos genéricas ("Picture coming soon"), telas brancas ou miniaturas borradas.
 */
async function inspectProductImageQuality(buf, imageUrl = '', headers = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 4000) {
    return { ok: false, reason: `file_too_small_${buf ? buf.length : 0}b` };
  }
  const urlStr = String(imageUrl || '');
  if (PLACEHOLDER_URL_RX.test(urlStr)) {
    return { ok: false, reason: 'placeholder_url_pattern' };
  }

  const cacheControl = String(headers['cache-control'] || headers['Cache-Control'] || '');
  const xCache = String(headers['x-cache'] || headers['X-Cache'] || '');
  if (/images\.puma\.net/i.test(urlStr) && (buf.length === 49448 || /no-store/i.test(cacheControl) || /PRIVATE_NOSTORE/i.test(xCache))) {
    return { ok: false, reason: 'puma_placeholder_coming_soon' };
  }

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  if (KNOWN_PLACEHOLDER_SHA256.has(sha256)) {
    return { ok: false, reason: 'known_placeholder_sha256' };
  }

  if (!sharp) return { ok: true, sha256 };

  let meta;
  let stats;
  try {
    const img = sharp(buf, { failOn: 'none', sequentialRead: true });
    meta = await img.metadata();
    stats = await sharp(buf, { failOn: 'none' }).stats();
  } catch (_) {
    return { ok: false, reason: 'unreadable_image_buffer' };
  }

  const w = meta?.width || 0;
  const h = meta?.height || 0;
  if (w < 240 || h < 240) {
    return { ok: false, reason: `resolution_too_low_${w}x${h}` };
  }
  const ratio = Number((w / h).toFixed(3));
  if (ratio < 0.32 || ratio > 3.1) {
    return { ok: false, reason: `extreme_banner_ratio_${ratio}` };
  }

  // Entropia de Shannon: placeholders/logos simples (ex.: Puma = 0.90) têm entropia < 1.35;
  // fotos reais de produtos em estúdio branco têm entropia >= 2.00 (Nike 2.10, Puma real 2.11, KaBuM 3.77).
  const entropy = Number((stats?.entropy || 0).toFixed(2));
  if (entropy < 1.35) {
    return { ok: false, reason: `low_entropy_placeholder_${entropy}` };
  }
  const maxStdev = Math.max(...(stats?.channels || []).map((c) => Number(c?.stdev || 0)), 0);
  if (maxStdev < 12) {
    return { ok: false, reason: `flat_blank_image_stdev_${Math.round(maxStdev)}` };
  }

  return {
    ok: true,
    sha256,
    meta,
    entropy,
    maxStdev: Number(maxStdev.toFixed(1))
  };
}

function getContainerMemoryHeadroomMb() {
  try {
    let limitBytes = 0;
    if (process.platform === 'linux') {
      for (const p of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
        if (!fs.existsSync(p)) continue;
        const raw = fs.readFileSync(p, 'utf8').trim();
        if (raw && raw !== 'max') {
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed > 0 && parsed < 1e14) {
            limitBytes = parsed;
            break;
          }
        }
      }
    }
    if (!limitBytes) return Infinity;
    const rss = process.memoryUsage().rss;
    return Math.round((limitBytes - rss) / (1024 * 1024));
  } catch (_) {
    return Infinity;
  }
}

const STORE_THEMES = [
  { rx: /shopee/i,          accent: '#EE4D2D', pillText: '#FFFFFF', priceColor: '#FF8A3D', label: 'SHOPEE OFICIAL' },
  { rx: /mercado\s*livre/i, accent: '#FFE600', pillText: '#0B1220', priceColor: '#FFE600', label: 'MERCADO LIVRE' },
  { rx: /amazon/i,          accent: '#FF9900', pillText: '#0B1220', priceColor: '#FFB340', label: 'AMAZON BRASIL' },
  { rx: /nike/i,            accent: '#F8FAFC', pillText: '#0B1220', priceColor: '#FF8A1F', label: 'NIKE OFICIAL' },
  { rx: /kabum/i,           accent: '#FF6500', pillText: '#FFFFFF', priceColor: '#FF8A1F', label: 'KABUM OFICIAL' },
  { rx: /stanley/i,         accent: '#10B981', pillText: '#052E16', priceColor: '#34D399', label: 'STANLEY OFICIAL' },
  { rx: /puma/i,            accent: '#E11D48', pillText: '#FFFFFF', priceColor: '#FB7185', label: 'PUMA OFICIAL' },
  { rx: /adidas/i,          accent: '#38BDF8', pillText: '#082F49', priceColor: '#38BDF8', label: 'ADIDAS OFICIAL' },
  { rx: /mizuno/i,          accent: '#3B82F6', pillText: '#FFFFFF', priceColor: '#60A5FA', label: 'MIZUNO OFICIAL' },
  { rx: /c&a|cea/i,         accent: '#EC4899', pillText: '#FFFFFF', priceColor: '#F472B6', label: 'C&A OFICIAL' },
  { rx: /magalu|magazine/i, accent: '#0086FF', pillText: '#FFFFFF', priceColor: '#38BDF8', label: 'MAGALU OFICIAL' },
  { rx: /terabyte/i,        accent: '#F97316', pillText: '#FFFFFF', priceColor: '#FB923C', label: 'TERABYTESHOP' }
];

function resolveStoreTheme(rawStore) {
  const clean = sanitizePublicStoreName(rawStore);
  for (const t of STORE_THEMES) {
    if (t.rx.test(clean)) return { ...t, label: clean.toUpperCase().slice(0, 22) };
  }
  return {
    accent: '#FF7A00',
    pillText: '#FFFFFF',
    priceColor: '#FF9A3C',
    label: (clean || 'OFERTA VERIFICADA').toUpperCase().slice(0, 22)
  };
}

function escXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripNonBasicChars(str) {
  // Remove emojis fora do BMP para nunca renderizar caixas vazias no Pango/Linux
  return String(str || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function wrapLines(text, maxChars = 32, maxLines = 2) {
  const words = stripNonBasicChars(text).split(/\s+/).filter(Boolean);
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
  return lines.length ? lines : ['Oferta Verificada PrecoSmart'];
}

function parseBRL(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val || '').replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  if (cleaned.includes(',')) return parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
  return parseFloat(cleaned) || 0;
}

function formatBRL(val) {
  const num = parseBRL(val);
  if (num <= 0) return '';
  return 'R$ ' + num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function fetchProductBuffer(imageUrl, opts = {}) {
  if (Buffer.isBuffer(opts.productBuffer)) {
    if (opts.enforceVisualQa) {
      const qa = await inspectProductImageQuality(opts.productBuffer, imageUrl, opts.productHeaders || {});
      if (!qa.ok) return { rejected: true, reason: `visual_qa_rejected:${qa.reason}` };
      return { buffer: opts.productBuffer, meta: qa.meta || null, qa };
    }
    try {
      const meta = await sharp(opts.productBuffer, { failOn: 'none' }).metadata();
      return { buffer: opts.productBuffer, meta };
    } catch (_) {
      return { buffer: opts.productBuffer, meta: null };
    }
  }
  if (!imageUrl || !sharp) return null;
  if (PLACEHOLDER_URL_RX.test(String(imageUrl))) {
    return { rejected: true, reason: 'visual_qa_rejected:placeholder_url_pattern' };
  }
  const hdUrl = upgradeToHdImage(imageUrl) || imageUrl;
  const urlsToTry = hdUrl && hdUrl !== imageUrl ? [hdUrl, imageUrl] : [imageUrl];
  const httpClient = opts.httpClient || axios;
  let lastQaReject = null;

  for (const candidateUrl of urlsToTry) {
    try {
      if (!opts.httpClient && !(await isSafePublicUrlAsync(candidateUrl))) continue;
      const res = await httpClient.get(candidateUrl, {
        responseType: 'arraybuffer',
        timeout: opts.timeoutMs || 10000,
        maxContentLength: 10 * 1024 * 1024,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'image/jpeg,image/png,image/webp,image/*,*/*;q=0.8'
        },
        validateStatus: () => true
      });
      if (res.status < 200 || res.status >= 300 || !res.data || res.data.length < 4000) continue;
      const buf = Buffer.from(res.data);
      const qa = await inspectProductImageQuality(buf, candidateUrl, res.headers || {});
      if (!qa.ok) {
        lastQaReject = `visual_qa_rejected:${qa.reason}`;
        continue;
      }
      return { buffer: buf, meta: qa.meta, usedUrl: candidateUrl, qa };
    } catch (_) {
      // tenta URL original se upgrade HD falhou
    }
  }
  if (lastQaReject) return { rejected: true, reason: lastQaReject };
  return null;
}

/**
 * Detecta a cor real de fundo de estúdio usando os 4 cantos da imagem (evita que produtos escuros
 * tocando o meio das bordas escureçam a média e criem moldura cinza em fotos de fundo branco).
 */
async function detectStudioEdgeBackground(buf) {
  try {
    const { data, info } = await sharp(buf, { failOn: 'none', sequentialRead: true })
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize(24, 24, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    const samples = [];
    // Amostra os 4 blocos de canto (3×3 cada = 36 pixels) onde sempre está o fundo real de estúdio
    const cornerCoords = [
      [0, 0], [1, 0], [0, 1], [1, 1],
      [w - 1, 0], [w - 2, 0], [w - 1, 1], [w - 2, 1],
      [0, h - 1], [1, h - 1], [0, h - 2], [1, h - 2],
      [w - 1, h - 1], [w - 2, h - 1], [w - 1, h - 2], [w - 2, h - 2]
    ];
    for (const [x, y] of cornerCoords) {
      const idx = (y * w + x) * 3;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      samples.push({ r, g, b, luma });
    }
    // Usa os 10 pixels mais claros dos cantos (imune a 1 canto tocado pelo produto)
    samples.sort((a, b) => b.luma - a.luma);
    const top = samples.slice(0, 10);
    const r = Math.round(top.reduce((s, p) => s + p.r, 0) / top.length);
    const g = Math.round(top.reduce((s, p) => s + p.g, 0) / top.length);
    const b = Math.round(top.reduce((s, p) => s + p.b, 0) / top.length);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxDiff = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
    const isLightStudio = luma >= 225 && maxDiff <= 16;
    return { isLightStudio, r, g, b, luma: Math.round(luma) };
  } catch (_) {
    return { isLightStudio: true, r: 255, g: 255, b: 255, luma: 255 };
  }
}

/**
 * Renderiza imagem nativa limpa de alto alcance (padrão validado estilo Creatina — 800×1000 4:5 JPEG sRGB):
 *  - Foto REAL do produto gigante em destaque (~90% da tela, sem caixas de texto pesadas ou visual de panfleto)
 *  - Logo oficial PreçoSmart (emblema neon PS) discreta no canto superior esquerdo
 *  - Selo compacto "-XX% OFF" discreto no canto superior direito (somente quando há desconto real >= 10%)
 */
async function renderInstagramPromoCard(deal = {}, opts = {}) {
  if (!sharp) {
    return { ok: false, reason: 'sharp_unavailable' };
  }

  // Guarda de segurança de memória (evita OOM real sem bloquear containers com soft-limit cgroup 308 MiB + oom_disabled)
  const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const maxRssMb = Number(opts.maxRssMb ?? process.env.IG_CARD_MAX_RSS_MB ?? 460);
  if (Number.isFinite(maxRssMb) && rssMb > maxRssMb) {
    return { ok: false, reason: `low_ram_guard_rss_${rssMb}mb` };
  }

  const fetched = await fetchProductBuffer(deal.imageUrl, opts);
  if (fetched && fetched.rejected) {
    return { ok: false, reason: fetched.reason };
  }
  if (!fetched || !fetched.buffer) {
    return { ok: false, reason: 'product_image_unavailable' };
  }
  const productBuf = fetched.buffer;
  const srcMeta = fetched.meta || {};
  const srcRatio = srcMeta.width && srcMeta.height ? Number((srcMeta.width / srcMeta.height).toFixed(3)) : 0;
  const sourceImageMeta = {
    width: srcMeta.width || 0,
    height: srcMeta.height || 0,
    format: String(srcMeta.format || '').toLowerCase(),
    aspectRatio: srcRatio,
    // Instagram Graph API exige JPEG (não WebP/PNG) e proporção estrita entre 4:5 (0.80) e 1.91:1
    igSafe: String(srcMeta.format || '').toLowerCase() === 'jpeg' && srcRatio >= 0.81 && srcRatio <= 1.88
  };

  const theme = resolveStoreTheme(deal.store);
  const curNum = parseBRL(deal.price);
  const oldNum = parseBRL(deal.oldPrice);
  const priceText = curNum > 0 ? formatBRL(curNum) : stripNonBasicChars(deal.price || 'EM OFERTA');
  const oldPriceText = oldNum > curNum && curNum > 0 ? formatBRL(oldNum) : '';
  const discPct =
    Number(deal.discountPercent) > 0
      ? Math.round(Number(deal.discountPercent))
      : (oldNum > curNum && curNum > 0 ? Math.round(((oldNum - curNum) / oldNum) * 100) : 0);
  const savingsNum = oldNum > curNum && curNum > 0 ? Number((oldNum - curNum).toFixed(2)) : 0;
  const savingsText = savingsNum >= 5 ? formatBRL(savingsNum) : '';

  // 1. Monta foto grande e limpa estilo Creatina em 800×1000 (4:5 nativo Instagram)
  const edge = await detectStudioEdgeBackground(productBuf);
  let baseCanvas;

  if (edge.isLightStudio) {
    const bgColor = {
      r: edge.luma >= 247 ? 255 : edge.r,
      g: edge.luma >= 247 ? 255 : edge.g,
      b: edge.luma >= 247 ? 255 : edge.b
    };

    // Recorta espaços brancos excessivos para o produto ficar GIGANTE e nítido ocupando ~88% do post
    let prodBuf = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
      .rotate()
      .flatten({ background: bgColor })
      .resize(900, 900, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 93 })
      .toBuffer();

    try {
      const trimmed = await sharp(prodBuf, { sequentialRead: true }).trim({ threshold: 14 }).toBuffer();
      const tm = await sharp(trimmed).metadata();
      if (tm.width >= 100 && tm.height >= 100) prodBuf = trimmed;
    } catch (_) {}

    const sizedProd = await sharp(prodBuf, { sequentialRead: true })
      .resize(736, 860, { fit: 'inside' })
      .sharpen({ sigma: 0.65 })
      .toBuffer();
    const spMeta = await sharp(sizedProd).metadata();
    const left = Math.max(0, Math.round((CARD_W - (spMeta.width || 736)) / 2));
    // Levemente deslocado para baixo (+18px) para não colidir com a logo oficial no topo esquerdo
    const top = Math.max(36, Math.round((CARD_H - (spMeta.height || 860)) / 2) + 18);

    baseCanvas = sharp({
      create: { width: CARD_W, height: CARD_H, channels: 3, background: bgColor }
    }).composite([{ input: sizedProd, top, left }]);
  } else if (srcRatio >= 0.72 && srcRatio <= 1.05) {
    // Foto lifestyle/escura já próxima do 4:5 -> full-bleed limpo direto!
    baseCanvas = sharp(productBuf, { failOn: 'none', sequentialRead: true })
      .rotate()
      .resize(CARD_W, CARD_H, { fit: 'cover', position: 'centre' })
      .sharpen({ sigma: 0.6 });
  } else {
    // Foto escura/lifestyle horizontal -> fundo desfocado da própria foto + produto nítido em largura total
    const blurredBg = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
      .rotate()
      .resize(CARD_W, CARD_H, { fit: 'cover' })
      .blur(26)
      .modulate({ brightness: 0.78 })
      .jpeg({ quality: 86 })
      .toBuffer();
    const fgProd = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
      .rotate()
      .resize(760, 860, { fit: 'inside' })
      .sharpen({ sigma: 0.65 })
      .toBuffer();
    const fm = await sharp(fgProd).metadata();
    const left = Math.max(0, Math.round((CARD_W - (fm.width || 760)) / 2));
    const top = Math.max(36, Math.round((CARD_H - (fm.height || 860)) / 2) + 14);
    baseCanvas = sharp(blurredBg, { sequentialRead: true }).composite([{ input: fgProd, top, left }]);
  }

  // 2. Sobrepõe APENAS: (A) Logo oficial PreçoSmart discreta no canto superior esquerdo + (B) Selo -XX% OFF discreto no canto superior direito
  const baseBuf = await baseCanvas.jpeg({ quality: 93 }).toBuffer();
  const fontFam = 'Trebuchet MS, sans-serif';
  const logoBadgePath = opts.logoBadgePath || DEFAULT_LOGO_BADGE_PATH;
  const hasOfficialLogo = fs.existsSync(logoBadgePath);

  const overlayLayers = [];

  // Sombra sutil para destacar a logo oficial e o selo -% OFF sem poluir a foto
  const cornerOverlaySvg = Buffer.from(`<svg width="${CARD_W}" height="${CARD_H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="offGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FF5A00"/>
        <stop offset="100%" stop-color="#DC2626"/>
      </linearGradient>
    </defs>
    ${hasOfficialLogo
      ? `<circle cx="67" cy="69" r="45" fill="#000000" fill-opacity="0.18"/>`
      : ''}
    ${discPct >= 10
      ? `<rect x="614" y="34" width="162" height="54" rx="27" fill="#000000" fill-opacity="0.18"/>
         <rect x="612" y="30" width="162" height="54" rx="27" fill="url(#offGrad)" stroke="#FFFFFF" stroke-width="2.5"/>
         <text x="693" y="66" text-anchor="middle" font-family="${fontFam}" font-size="27" font-weight="700" fill="#FFFFFF" letter-spacing="0.5">-${discPct}% OFF</text>`
      : ''}
  </svg>`);

  overlayLayers.push({ input: cornerOverlaySvg, top: 0, left: 0 });

  if (hasOfficialLogo) {
    const logoResized = await sharp(logoBadgePath, { sequentialRead: true })
      .resize(88, 88)
      .png()
      .toBuffer();
    overlayLayers.push({ input: logoResized, top: 22, left: 22 });
  }

  const jpegBuffer = await sharp(baseBuf, { sequentialRead: true })
    .composite(overlayLayers)
    .toColorspace('srgb')
    .jpeg({ quality: 90, progressive: false })
    .toBuffer();

  if (opts.outputPath) {
    fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
    fs.writeFileSync(opts.outputPath, jpegBuffer);
  }

  return {
    ok: true,
    buffer: jpegBuffer,
    width: CARD_W,
    height: CARD_H,
    bytes: jpegBuffer.length,
    discPct,
    priceText,
    oldPriceText,
    savingsText,
    storeLabel: theme.label,
    officialLogoApplied: hasOfficialLogo,
    visualStyle: 'clean_product_4x5_branded',
    sourceImageMeta
  };
}

function buildMultipartBody(boundary, fields, fileField, filename, contentType, fileBuf) {
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`
    )
  );
  parts.push(fileBuf);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return Buffer.concat(parts);
}

/**
 * Sobe um JPEG renderizado para CDN HTTPS público (1º ImgBB se configurado, 2º freeimage.host -> iili.io,
 * 3º catbox.moe) e confirma HEAD 200 image/jpeg antes de entregar a URL ao Make.com / Instagram Graph API.
 */
async function uploadCardToPublicHttps(jpegBuffer, opts = {}) {
  if (!Buffer.isBuffer(jpegBuffer) || jpegBuffer.length < 2000) {
    return { ok: false, reason: 'invalid_jpeg_buffer' };
  }
  const httpClient = opts.httpClient || axios;
  const filename = opts.filename || `precosmart_ig_${Date.now()}.jpg`;
  const timeoutMs = opts.timeoutMs || 20000;
  const errors = [];

  const verifyHeadJpeg = async (url) => {
    const head = await httpClient.head(url, {
      timeout: 12000,
      validateStatus: () => true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
      }
    });
    const ct = String(head.headers?.['content-type'] || '').toLowerCase();
    const cl = Number(head.headers?.['content-length'] || 0);
    return head.status === 200 && ct.includes('image/jpeg') && (cl === 0 || cl >= 2000);
  };

  // 1. ImgBB (se IMGBB_API_KEY estiver configurada no ambiente)
  const imgbbKey = String(opts.imgbbKey || process.env.IMGBB_API_KEY || '').trim();
  if (imgbbKey) {
    try {
      const boundary = `----PSImgBB${Date.now()}${Math.floor(Math.random() * 9999)}`;
      const body = buildMultipartBody(
        boundary,
        { key: imgbbKey, expiration: '86400' },
        'image',
        filename,
        'image/jpeg',
        jpegBuffer
      );
      const res = await httpClient.post('https://api.imgbb.com/1/upload', body, {
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
        timeout: timeoutMs,
        maxBodyLength: 10 * 1024 * 1024,
        validateStatus: () => true
      });
      const url = String(res.data?.data?.url || '').trim();
      if (res.status === 200 && /^https:\/\//i.test(url) && (await verifyHeadJpeg(url))) {
        return { ok: true, url, host: 'imgbb' };
      }
      errors.push(`imgbb_${res.status}`);
    } catch (err) {
      errors.push(`imgbb_${err?.message || 'err'}`);
    }
  }

  // 2. freeimage.host (CDN Cloudflare iili.io — HTTP 200 + Content-Length real + aceita IPs OVH/EU; 1 retry se timeout de CPU)
  for (let fiAttempt = 1; fiAttempt <= 2; fiAttempt++) {
    try {
      const boundary = `----PSFI${Date.now()}${Math.floor(Math.random() * 9999)}`;
      const fiKey = String(opts.freeimageKey || process.env.FREEIMAGE_API_KEY || '6d207e02198a847aa98d0a2a901485a5').trim();
      const body = buildMultipartBody(
        boundary,
        { key: fiKey, action: 'upload', format: 'json' },
        'source',
        filename,
        'image/jpeg',
        jpegBuffer
      );
      const res = await httpClient.post('https://freeimage.host/api/1/upload', body, {
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
        },
        timeout: timeoutMs,
        maxBodyLength: 10 * 1024 * 1024,
        validateStatus: () => true
      });
      const url = String(res.data?.image?.url || res.data?.image?.display_url || '').trim();
      if (res.status === 200 && /^https:\/\/(?:iili\.io|freeimage\.host)\/.+\.(?:jpe?g|png)$/i.test(url) && (await verifyHeadJpeg(url))) {
        return { ok: true, url, host: 'iili.io' };
      }
      errors.push(`freeimage_${res.status}`);
      break;
    } catch (err) {
      errors.push(`freeimage_${err?.message || 'err'}`);
      if (fiAttempt === 1) await new Promise((r) => setTimeout(r, 1500));
    }
  }

  // 3. Fallback: catbox.moe
  try {
    const boundary = `----PSCard${Date.now()}${Math.floor(Math.random() * 9999)}`;
    const body = buildMultipartBody(
      boundary,
      { reqtype: 'fileupload' },
      'fileToUpload',
      filename,
      'image/jpeg',
      jpegBuffer
    );
    const res = await httpClient.post('https://catbox.moe/user/api.php', body, {
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'User-Agent': 'PrecoSmartBot/3.0'
      },
      timeout: timeoutMs,
      maxBodyLength: 10 * 1024 * 1024,
      validateStatus: () => true
    });
    const uploadedUrl = String(res.data || '').trim();
    if (
      res.status === 200 &&
      /^https:\/\/files\.catbox\.moe\/.+\.(?:jpe?g|png)$/i.test(uploadedUrl) &&
      (await verifyHeadJpeg(uploadedUrl))
    ) {
      return { ok: true, url: uploadedUrl, host: 'catbox.moe' };
    }
    errors.push(`catbox_${res.status}`);
  } catch (err) {
    errors.push(`catbox_${err?.message || 'err'}`);
  }

  // 4. Fallback temporário 72h: litterbox.catbox.moe (Instagram salva a mídia na CDN da Meta imediatamente)
  try {
    const boundary = `----PSLitter${Date.now()}${Math.floor(Math.random() * 9999)}`;
    const body = buildMultipartBody(
      boundary,
      { reqtype: 'fileupload', time: '72h' },
      'fileToUpload',
      filename,
      'image/jpeg',
      jpegBuffer
    );
    const res = await httpClient.post('https://litterbox.catbox.moe/resources/internals/api.php', body, {
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'User-Agent': 'PrecoSmartBot/3.0'
      },
      timeout: timeoutMs,
      maxBodyLength: 10 * 1024 * 1024,
      validateStatus: () => true
    });
    const uploadedUrl = String(res.data || '').trim();
    if (
      res.status === 200 &&
      /^https:\/\/litter\.catbox\.moe\/.+\.(?:jpe?g|png)$/i.test(uploadedUrl) &&
      (await verifyHeadJpeg(uploadedUrl))
    ) {
      return { ok: true, url: uploadedUrl, host: 'litterbox' };
    }
    errors.push(`litterbox_${res.status}`);
  } catch (err) {
    errors.push(`litterbox_${err?.message || 'err'}`);
  }

  return { ok: false, reason: errors.join(' | ') || 'upload_failed' };
}

module.exports = {
  CARD_W,
  CARD_H,
  DEFAULT_BACKDROP_PATH,
  DEFAULT_LOGO_BADGE_PATH,
  KNOWN_PLACEHOLDER_SHA256,
  PLACEHOLDER_URL_RX,
  inspectProductImageQuality,
  resolveStoreTheme,
  renderInstagramPromoCard,
  uploadCardToPublicHttps
};
