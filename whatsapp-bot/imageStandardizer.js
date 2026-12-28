/**
 * @file imageStandardizer.js — Padronizador Visual de Imagens para WhatsApp (800×800 1:1)
 * @description Garante que TODAS as fotos enviadas no Grupo VIP do PreçoSmart cheguem
 * exatamente no mesmo formato e proporção (padrão 800×800 px, 1:1), sem cortar nem
 * distorcer produtos:
 *  - Corrige orientação EXIF automaticamente (.rotate())
 *  - Rejeita ícones minúsculos (< 80px) e banners extremos (> 6:1)
 *  - Detecta fundo claro/estúdio de e-commerce (branco ou cinza suave como Nike/ML):
 *    remove excesso de margem com trim seguro e centraliza sobre a mesma cor de fundo
 *    com respiro uniforme (zero emenda visível)
 *  - Para fotos escuras/lifestyle/banners coloridos:
 *    - Se quase quadrada (0.86–1.16), preenche 800×800 limpo (cover)
 *    - Se retangular, compõe a foto inteira nítida sobre fundo desfocado suave (blur backdrop)
 *  - Exporta em JPEG progressivo otimizado (mozjpeg 4:2:0) para carregamento rápido no 4G
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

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

const DEFAULT_SIZE = 800;
const DEFAULT_PADDING = 32;
const DEFAULT_QUALITY = 86;
const MIN_SIDE_PX = 80;
const MIN_LONG_SIDE_PX = 120;
const MAX_ASPECT_RATIO = 6;

function clampInt(val, min, max, fallback) {
  const n = parseInt(val, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function getStandardImageConfig(env = process.env) {
  const size = clampInt(env.WA_IMAGE_SIZE, 400, 1600, DEFAULT_SIZE);
  const maxPad = Math.floor(size * 0.12);
  const padding = clampInt(env.WA_IMAGE_PADDING, 0, maxPad, Math.min(DEFAULT_PADDING, maxPad));
  const quality = clampInt(env.WA_IMAGE_QUALITY, 70, 95, DEFAULT_QUALITY);
  const badgeEnv = String(env.WA_IMAGE_BADGE ?? 'true').trim().toLowerCase();
  const showBadge = badgeEnv !== 'false' && badgeEnv !== '0' && badgeEnv !== 'off';
  return { size, padding, quality, showBadge };
}

/**
 * Extrai percentual de desconto real (10%–85%) a partir do texto/caption da oferta.
 */
function extractDiscountFromText(text) {
  const s = String(text || '');
  const m =
    s.match(/\(\s*-?(\d{2})\s*%\s*OFF\s*\)/i) ||
    s.match(/-(\d{2})\s*%\s*OFF/i) ||
    s.match(/\b(\d{2})\s*%\s*(?:OFF|de\s+desconto)/i);
  if (!m) return null;
  const pct = parseInt(m[1], 10);
  return Number.isFinite(pct) && pct >= 10 && pct <= 85 ? pct : null;
}

/**
 * Detecta se uma oferta qualifica como queda extrema / menor preço histórico (ativa selo vermelho e prioridade).
 */
function isFlashBugOffer({ discountPercent = null, text = '', isAllTimeLow = false } = {}) {
  if (isAllTimeLow) return true;
  const pct = Number.isFinite(Number(discountPercent)) ? Number(discountPercent) : extractDiscountFromText(text);
  if (pct !== null && pct >= 45) return true;
  if (/menor\s+pre[cç]o\s+hist[oó]rico|pre[cç]o\s+despencou|metade\s+do\s+pre[cç]o|bug\s+de\s+pre[cç]o/i.test(String(text || ''))) {
    return true;
  }
  return false;
}

/**
 * Gera camada SVG transparente com selo MENOR PREÇO (topo esquerdo), selo % OFF (topo direito)
 * e marca discreta PreçoSmart (base direita).
 */
function buildBrandOverlaySvg(size, { discountPercent = null, showWatermark = true, isFlashBug = false } = {}) {
  const pct = Number.isFinite(Number(discountPercent)) ? Math.round(Number(discountPercent)) : null;
  const hasDiscount = pct !== null && pct >= 10 && pct <= 85;
  const hasFlash = Boolean(isFlashBug || (pct !== null && pct >= 45));
  if (!hasDiscount && !showWatermark && !hasFlash) return null;

  const scale = size / 800;
  const r = (n) => Math.round(n * scale);
  const margin = r(18);

  const flashW = r(210);
  const flashH = r(44);
  const flashX = margin;
  const flashY = margin;

  const badgeW = r(152);
  const badgeH = r(46);
  const badgeX = size - margin - badgeW;
  const badgeY = margin;

  const wmW = r(158);
  const wmH = r(34);
  const wmX = size - margin - wmW;
  const wmY = size - margin - wmH;

  return Buffer.from(`
<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="psBadgeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FF6B00"/>
      <stop offset="100%" stop-color="#E11D48"/>
    </linearGradient>
    <linearGradient id="psFlashGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#DC2626"/>
      <stop offset="100%" stop-color="#991B1B"/>
    </linearGradient>
  </defs>
  ${hasFlash ? `
  <rect x="${flashX + r(2)}" y="${flashY + r(3)}" width="${flashW}" height="${flashH}" rx="${r(22)}" fill="#000000" fill-opacity="0.26"/>
  <rect x="${flashX}" y="${flashY}" width="${flashW}" height="${flashH}" rx="${r(22)}" fill="url(#psFlashGrad)" stroke="#FFFFFF" stroke-width="${Math.max(2, r(2))}"/>
  <text x="${flashX + Math.round(flashW / 2)}" y="${flashY + r(29)}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${r(19)}" font-weight="900" fill="#FFFFFF">🚨 MENOR PREÇO</text>
  ` : ''}
  ${hasDiscount ? `
  <rect x="${badgeX + r(2)}" y="${badgeY + r(3)}" width="${badgeW}" height="${badgeH}" rx="${r(23)}" fill="#000000" fill-opacity="0.24"/>
  <rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="${badgeH}" rx="${r(23)}" fill="url(#psBadgeGrad)" stroke="#FFFFFF" stroke-width="${Math.max(2, r(2))}"/>
  <text x="${badgeX + Math.round(badgeW / 2)}" y="${badgeY + r(31)}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${r(23)}" font-weight="900" fill="#FFFFFF">-${pct}% OFF</text>
  ` : ''}
  ${showWatermark ? `
  <rect x="${wmX}" y="${wmY}" width="${wmW}" height="${wmH}" rx="${r(17)}" fill="#0B1220" fill-opacity="0.82" stroke="#FF7A00" stroke-opacity="0.85" stroke-width="${Math.max(1, r(1.5))}"/>
  <text x="${wmX + Math.round(wmW / 2)}" y="${wmY + r(23)}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${r(16)}" font-weight="800" fill="#FFFFFF" letter-spacing="0.4">⚡ Preço<tspan fill="#FF8A1F">Smart</tspan></text>
  ` : ''}
</svg>`);
}

function isValidImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return true;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return true;
  // GIF: GIF8
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return true;
  // AVIF / HEIC: ....ftyp
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  return false;
}

/**
 * Analisa o perímetro da imagem (miniatura 32×32) para determinar se possui fundo claro
 * uniforme de vitrine/catálogo (ex.: #FFFFFF Amazon/ML/Terabyte ou #F5F5F5 Nike)
 * versus foto lifestyle/escura/banner colorido.
 */
async function analyzeBorderBackground(normalizedBuf) {
  const sampleSize = 32;
  const { data, info } = await sharp(normalizedBuf)
    .resize(sampleSize, sampleSize, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const ch = info.channels;

  let total = 0;
  let lightCount = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  const visit = (x, y) => {
    const idx = (y * w + x) * ch;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    total++;
    if (r >= 228 && g >= 228 && b >= 228 && spread <= 18) {
      lightCount++;
      sumR += r;
      sumG += g;
      sumB += b;
    }
  };

  for (let x = 0; x < w; x++) {
    visit(x, 0);
    visit(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    visit(0, y);
    visit(w - 1, y);
  }

  const lightRatio = total > 0 ? lightCount / total : 0;
  const isLightCatalog = lightRatio >= 0.72;

  let bg = { r: 255, g: 255, b: 255 };
  if (isLightCatalog && lightCount > 0) {
    const avgR = Math.round(sumR / lightCount);
    const avgG = Math.round(sumG / lightCount);
    const avgB = Math.round(sumB / lightCount);
    // Se já for praticamente branco puro, trava em #FFFFFF exato
    if (avgR >= 248 && avgG >= 248 && avgB >= 248) {
      bg = { r: 255, g: 255, b: 255 };
    } else {
      bg = { r: avgR, g: avgG, b: avgB };
    }
  }

  return { isLightCatalog, lightRatio, background: bg };
}

/**
 * Padroniza qualquer buffer de imagem para o formato uniforme do Grupo VIP (800×800 1:1).
 * @param {Buffer} buf Buffer bruto da imagem (JPEG/PNG/WebP/GIF/AVIF)
 * @param {object} [options] Opções opcionais ({ size, padding, quality, env })
 * @returns {Promise<Buffer|null>} Buffer JPEG padronizado ou null se imagem inválida/rejeitada
 */
async function standardizeWhatsAppImage(buf, options = {}) {
  if (!isValidImageBuffer(buf)) return null;
  if (!sharp) return buf;

  const cfg = getStandardImageConfig(options.env || process.env);
  const size = clampInt(options.size, 400, 1600, cfg.size);
  const maxPad = Math.floor(size * 0.12);
  const padding = clampInt(options.padding, 0, maxPad, Math.min(cfg.padding, maxPad));
  const quality = clampInt(options.quality, 70, 95, cfg.quality);
  const showBadge = options.showBadge !== undefined ? Boolean(options.showBadge) : cfg.showBadge;
  const discountPercent = options.discountPercent ?? null;
  const isFlashBug = Boolean(options.isFlashBug);
  const overlaySvg = showBadge
    ? buildBrandOverlaySvg(size, { discountPercent, showWatermark: options.showWatermark !== false, isFlashBug })
    : null;

  // 1. Aplica orientação EXIF e remove transparência sobre branco
  const normalized = await sharp(buf, { failOn: 'none', limitInputPixels: 40000000 })
    .rotate()
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer({ resolveWithObject: true });

  const origW = normalized.info.width || 0;
  const origH = normalized.info.height || 0;

  if (
    origW < MIN_SIDE_PX ||
    origH < MIN_SIDE_PX ||
    Math.max(origW, origH) < MIN_LONG_SIDE_PX
  ) {
    return null;
  }

  const aspectRatio = origW / origH;
  if (aspectRatio > MAX_ASPECT_RATIO || aspectRatio < 1 / MAX_ASPECT_RATIO) {
    return null;
  }

  const { isLightCatalog, background } = await analyzeBorderBackground(normalized.data);

  // 2A. Modo Vitrine Clara (E-commerce: Amazon, ML, Shopee, Terabyte, KaBuM, Nike, etc.)
  if (isLightCatalog) {
    let workingBuf = normalized.data;
    let workW = origW;
    let workH = origH;

    // Remove excesso de margem branca/cinza-clara para o produto preencher o quadro com tamanho consistente
    try {
      const trimmed = await sharp(normalized.data)
        .trim({ threshold: 14 })
        .png()
        .toBuffer({ resolveWithObject: true });
      const tw = trimmed.info.width || 0;
      const th = trimmed.info.height || 0;
      const tRatio = th > 0 ? tw / th : 99;
      if (tw >= 60 && th >= 60 && tRatio <= MAX_ASPECT_RATIO && tRatio >= 1 / MAX_ASPECT_RATIO) {
        workingBuf = trimmed.data;
        workW = tw;
        workH = th;
      }
    } catch (_) {
      // Imagem de cor única ou borda irregular: mantém original sem trim
    }

    const innerSize = Math.max(100, size - padding * 2);
    const needsSharpen = workW !== innerSize || workH !== innerSize;

    let pipe = sharp(workingBuf).resize(innerSize, innerSize, {
      fit: 'contain',
      background,
      kernel: 'lanczos3',
      withoutEnlargement: false
    });

    if (padding > 0) {
      pipe = pipe.extend({
        top: padding,
        bottom: padding,
        left: padding,
        right: padding,
        background
      });
    }

    if (needsSharpen) {
      pipe = pipe.sharpen({ sigma: 0.6 });
    }

    if (overlaySvg) {
      const basePng = await pipe.png().toBuffer();
      return await sharp(basePng)
        .composite([{ input: overlaySvg, top: 0, left: 0 }])
        .jpeg({ quality, progressive: true, mozjpeg: true, chromaSubsampling: '4:2:0' })
        .toBuffer();
    }

    return await pipe
      .jpeg({ quality, progressive: true, mozjpeg: true, chromaSubsampling: '4:2:0' })
      .toBuffer();
  }

  // 2B. Modo Fotográfico / Lifestyle / Banner Colorido
  // Se já for quase quadrado (ex.: 1000×950 ou 800×850), preenche 800×800 sem faixas laterais
  if (aspectRatio >= 0.86 && aspectRatio <= 1.16) {
    let pipe = sharp(normalized.data)
      .resize(size, size, {
        fit: 'cover',
        position: 'centre',
        kernel: 'lanczos3',
        withoutEnlargement: false
      })
      .sharpen({ sigma: 0.6 });

    if (overlaySvg) {
      const basePng = await pipe.png().toBuffer();
      return await sharp(basePng)
        .composite([{ input: overlaySvg, top: 0, left: 0 }])
        .jpeg({ quality, progressive: true, mozjpeg: true, chromaSubsampling: '4:2:0' })
        .toBuffer();
    }

    return await pipe
      .jpeg({ quality, progressive: true, mozjpeg: true, chromaSubsampling: '4:2:0' })
      .toBuffer();
  }

  // Se for foto retangular escura/colorida (ex.: 16:9 ou 3:4):
  // compõe a foto inteira nítida (sem cortar) centralizada sobre fundo desfocado da própria foto
  const backdropBuf = await sharp(normalized.data)
    .resize(size, size, { fit: 'cover', position: 'centre' })
    .blur(22)
    .modulate({ brightness: 0.72, saturation: 0.9 })
    .toBuffer();

  const foregroundBuf = await sharp(normalized.data)
    .resize(size, size, {
      fit: 'inside',
      kernel: 'lanczos3',
      withoutEnlargement: false
    })
    .sharpen({ sigma: 0.6 })
    .toBuffer();

  const layers = [{ input: foregroundBuf, gravity: 'centre' }];
  if (overlaySvg) layers.push({ input: overlaySvg, top: 0, left: 0 });

  return await sharp(backdropBuf)
    .composite(layers)
    .jpeg({ quality, progressive: true, mozjpeg: true, chromaSubsampling: '4:2:0' })
    .toBuffer();
}

module.exports = {
  standardizeWhatsAppImage,
  isValidImageBuffer,
  getStandardImageConfig,
  analyzeBorderBackground,
  extractDiscountFromText,
  isFlashBugOffer,
  buildBrandOverlaySvg,
  DEFAULT_SIZE,
  DEFAULT_PADDING,
  DEFAULT_QUALITY
};
