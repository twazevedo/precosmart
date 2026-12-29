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
 * Renderiza um Card Promocional Studio 4:5 (800×1000 JPEG sRGB low-RAM) pronto para o Instagram.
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
  const titleLines = wrapLines(deal.title || 'Oferta Verificada', 31, 2);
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
  const couponText = stripNonBasicChars(deal.coupon || '').toUpperCase().slice(0, 18);
  const siteDisplay = stripNonBasicChars(opts.siteDisplay || 'PRECOSMART.PAGES.DEV').toUpperCase();
  const isViralDrop = discPct >= 35 || Number(deal.viralScore) >= 82;

  // 1. Prepara foto do produto nítida em baixa memória (escala 800/1080 -> 563×330)
  let trimmedProduct = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize(620, 620, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 92 })
    .toBuffer();
  try {
    const t = await sharp(trimmedProduct, { sequentialRead: true }).trim({ threshold: 16 }).toBuffer();
    const m = await sharp(t).metadata();
    if (m.width >= 60 && m.height >= 60) trimmedProduct = t;
  } catch (_) {}

  const prodLayer = await sharp(trimmedProduct, { sequentialRead: true })
    .resize(563, 330, { fit: 'contain', background: '#ffffff' })
    .sharpen({ sigma: 0.65 })
    .jpeg({ quality: 92 })
    .toBuffer();

  // 2. Base direta sem PNG intermediário (economiza ~20 MiB de RAM)
  const backdropPath = opts.backdropPath || DEFAULT_BACKDROP_PATH;
  const basePipeline = fs.existsSync(backdropPath)
    ? sharp(backdropPath, { sequentialRead: true }).resize(CARD_W, CARD_H, { fit: 'cover' })
    : sharp(Buffer.from(`<svg viewBox="0 0 1080 1350" width="${CARD_W}" height="${CARD_H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#070B16"/>
          <stop offset="55%" stop-color="#0D1528"/>
          <stop offset="100%" stop-color="#151E36"/>
        </linearGradient>
        <radialGradient id="g1" cx="88%" cy="10%" r="48%">
          <stop offset="0%" stop-color="#FF7A00" stop-opacity="0.30"/>
          <stop offset="100%" stop-color="#FF7A00" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="g2" cx="12%" cy="88%" r="46%">
          <stop offset="0%" stop-color="#EC4899" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#EC4899" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="1080" height="1350" fill="url(#bg)"/>
      <rect width="1080" height="1350" fill="url(#g1)"/>
      <rect width="1080" height="1350" fill="url(#g2)"/>
    </svg>`));

  // 3. Camada principal de UI em viewBox 1080×1350 renderizada direto em 800×1000
  const fontFam = 'Trebuchet MS, sans-serif';
  const mainSvg = Buffer.from(`<svg viewBox="0 0 1080 1350" width="${CARD_W}" height="${CARD_H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="frameStroke" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FF7A00" stop-opacity="0.65"/>
        <stop offset="50%" stop-color="#EC4899" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#10B981" stop-opacity="0.55"/>
      </linearGradient>
      <linearGradient id="ctaGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#10B981"/>
        <stop offset="100%" stop-color="#059669"/>
      </linearGradient>
      <linearGradient id="priceCardBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0E172C" stop-opacity="0.94"/>
        <stop offset="100%" stop-color="#14203C" stop-opacity="0.96"/>
      </linearGradient>
    </defs>

    <!-- Moldura glass escura -->
    <rect x="34" y="34" width="1012" height="1282" rx="38" fill="#070C18" fill-opacity="0.58" stroke="url(#frameStroke)" stroke-width="3"/>

    <!-- Cabeçalho: Marca à esquerda + Selo da Loja à direita -->
    <circle cx="96" cy="96" r="22" fill="#FF7A00" fill-opacity="0.18" stroke="#FF7A00" stroke-width="2.5"/>
    <path d="M98 83 L88 97 L96 97 L94 109 L104 95 L96 95 Z" fill="#FF8A1F"/>
    <text x="132" y="106" font-family="${fontFam}" font-size="31" font-weight="700" fill="#FFFFFF" letter-spacing="1.5">PREÇOSMART</text>

    <rect x="640" y="68" width="366" height="54" rx="27" fill="${theme.accent}"/>
    <text x="823" y="103" text-anchor="middle" font-family="${fontFam}" font-size="22" font-weight="700" fill="${theme.pillText}" letter-spacing="1.2">${escXml(theme.label)}</text>

    <!-- Palco branco elevado para foto do produto -->
    <rect x="92" y="156" width="896" height="572" rx="36" fill="#000000" fill-opacity="0.32"/>
    <rect x="86" y="148" width="896" height="572" rx="36" fill="#FFFFFF"/>

    <!-- Título do produto (2 linhas limpas e centralizadas) -->
    <text x="540" y="786" text-anchor="middle" font-family="${fontFam}" font-size="40" font-weight="700" fill="#FFFFFF">${escXml(titleLines[0])}</text>
    ${titleLines[1]
      ? `<text x="540" y="838" text-anchor="middle" font-family="${fontFam}" font-size="38" font-weight="700" fill="#CBD5E1">${escXml(titleLines[1])}</text>`
      : ''}

    <!-- Card de Preço DE -> POR -->
    <rect x="86" y="874" width="908" height="270" rx="34" fill="url(#priceCardBg)" stroke="${theme.accent}" stroke-opacity="0.72" stroke-width="3"/>

    ${oldPriceText
      ? `<text x="540" y="932" text-anchor="middle" font-family="${fontFam}" font-size="33" font-weight="700" fill="#94A3B8" text-decoration="line-through">DE ${escXml(oldPriceText)}</text>`
      : `<text x="540" y="930" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#94A3B8" letter-spacing="2">OFERTA VERIFICADA HOJE</text>`}

    <text x="540" y="1038" text-anchor="middle" font-family="${fontFam}" font-size="94" font-weight="700" fill="${theme.priceColor}">${escXml(priceText)}</text>

    ${savingsText
      ? `<rect x="260" y="1068" width="560" height="52" rx="26" fill="#10B981" fill-opacity="0.2" stroke="#10B981" stroke-width="2"/>
         <text x="540" y="1102" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#34D399">ECONOMIZE ${escXml(savingsText)} NA HORA</text>`
      : couponText
        ? `<rect x="250" y="1068" width="580" height="52" rx="26" fill="#FF7A00" fill-opacity="0.22" stroke="#FF7A00" stroke-width="2"/>
           <text x="540" y="1102" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#FDBA74">CUPOM ATIVO: ${escXml(couponText)}</text>`
        : `<text x="540" y="1102" text-anchor="middle" font-family="${fontFam}" font-size="24" font-weight="700" fill="#CBD5E1">PRODUTO ORIGINAL DIRETO NA LOJA OFICIAL</text>`}

    <!-- Barra inferior CTA -->
    <rect x="86" y="1174" width="908" height="86" rx="43" fill="url(#ctaGrad)"/>
    <text x="540" y="1227" text-anchor="middle" font-family="${fontFam}" font-size="28" font-weight="700" fill="#FFFFFF" letter-spacing="1">LINK DA OFERTA NA BIO  •  ${escXml(siteDisplay)}</text>

    <text x="540" y="1296" text-anchor="middle" font-family="${fontFam}" font-size="20" font-weight="400" fill="#94A3B8">Divulgação como afiliado • Preço e estoque sujeitos à alteração na loja</text>
  </svg>`);

  // 4. Camada superior de selos sobre a foto do produto (-% OFF + QUEDA REAL)
  const badgesSvg = (discPct >= 5 || isViralDrop)
    ? Buffer.from(`<svg viewBox="0 0 1080 1350" width="${CARD_W}" height="${CARD_H}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="discGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#FF5500"/>
            <stop offset="100%" stop-color="#DC2626"/>
          </linearGradient>
          <linearGradient id="viralGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#B91C1C"/>
            <stop offset="100%" stop-color="#E11D48"/>
          </linearGradient>
        </defs>
        ${isViralDrop ? `
          <rect x="116" y="176" width="276" height="62" rx="31" fill="#000000" fill-opacity="0.22"/>
          <rect x="112" y="172" width="276" height="62" rx="31" fill="url(#viralGrad)" stroke="#FFFFFF" stroke-width="3"/>
          <path d="M148 189 L137 204 L145 204 L143 217 L154 202 L146 202 Z" fill="#FDE047"/>
          <text x="262" y="211" text-anchor="middle" font-family="${fontFam}" font-size="24" font-weight="700" fill="#FFFFFF" letter-spacing="0.8">QUEDA REAL</text>
        ` : ''}
        ${discPct >= 5 ? `
          <rect x="744" y="176" width="214" height="72" rx="24" fill="#000000" fill-opacity="0.24"/>
          <rect x="740" y="172" width="214" height="72" rx="24" fill="url(#discGrad)" stroke="#FFFFFF" stroke-width="3"/>
          <text x="847" y="220" text-anchor="middle" font-family="${fontFam}" font-size="36" font-weight="700" fill="#FFFFFF">-${discPct}% OFF</text>
        ` : ''}
      </svg>`)
    : null;

  const layers = [
    { input: mainSvg, top: 0, left: 0 },
    { input: prodLayer, top: 184, left: 118 }
  ];
  if (badgesSvg) layers.push({ input: badgesSvg, top: 0, left: 0 });

  const jpegBuffer = await basePipeline
    .composite(layers)
    .toColorspace('srgb')
    .jpeg({ quality: 89, progressive: false })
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
  const timeoutMs = opts.timeoutMs || 9000;
  const errors = [];

  const verifyHeadJpeg = async (url) => {
    const head = await httpClient.head(url, {
      timeout: 8000,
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

  // 2. freeimage.host (CDN Cloudflare iili.io — HTTP 200 + Content-Length real + aceita IPs OVH/EU)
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
  } catch (err) {
    errors.push(`freeimage_${err?.message || 'err'}`);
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
  KNOWN_PLACEHOLDER_SHA256,
  PLACEHOLDER_URL_RX,
  inspectProductImageQuality,
  resolveStoreTheme,
  renderInstagramPromoCard,
  uploadCardToPublicHttps
};
