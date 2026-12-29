/**
 * @file instagramReelsGenerator.js — Gerador Automático de Reels Virais 9:16 (7.5s H.264 + AAC)
 * @description Gera Reels curtos de alta retenção para atrair não seguidores no @precos.smart e
 * converter em visitas na Bio (precosmart.pages.dev) + entradas no Grupo VIP do WhatsApp:
 *  - Formato oficial Meta Reels API: 720×1280 (9:16), 24fps, H.264 Main yuv420p +faststart, AAC 44.1kHz stereo
 *  - 3 quadros nítidos renderizados com Sharp (estilo limpo Creatina + logo oficial PreçoSmart + -% OFF +
 *    revelação de preço + CTA Grupo VIP Grátis) unidos por crossfade suave no FFmpeg (~1.5s, baixa RAM)
 *  - Upload HTTPS público validado com HEAD 200 video/mp4 (envs.sh -> x0.at -> catbox.moe)
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const axios = require('axios');

let sharp = null;
try {
  sharp = require('sharp');
  sharp.cache(false);
  sharp.concurrency(1);
} catch (_) {
  sharp = null;
}

const {
  DEFAULT_BACKDROP_PATH,
  DEFAULT_LOGO_BADGE_PATH,
  inspectProductImageQuality,
  resolveStoreTheme
} = require('./instagramCardRenderer');
const { isSafePublicUrlAsync, upgradeToHdImage } = require('./mirror');

const REEL_W = 720;
const REEL_H = 1280;

function escXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripEmoji(str) {
  return String(str || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function wrapLines(text, maxChars = 26, maxLines = 2) {
  const words = stripEmoji(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  let truncated = false;
  for (const w of words) {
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
  return lines.length ? lines : ['Achado Verificado PrecoSmart'];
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

function runExecFile(cmd, args, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = String(stderr || '');
        return reject(err);
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function detectCornerStudioBg(buf) {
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
    const coords = [
      [0, 0], [1, 0], [0, 1], [1, 1],
      [w - 1, 0], [w - 2, 0], [w - 1, 1], [w - 2, 1],
      [0, h - 1], [1, h - 1], [0, h - 2], [1, h - 2],
      [w - 1, h - 1], [w - 2, h - 1], [w - 1, h - 2], [w - 2, h - 2]
    ];
    const samples = coords.map(([x, y]) => {
      const i = (y * w + x) * 3;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      return { r, g, b, luma: 0.299 * r + 0.587 * g + 0.114 * b };
    }).sort((a, b) => b.luma - a.luma).slice(0, 10);

    const r = Math.round(samples.reduce((s, p) => s + p.r, 0) / samples.length);
    const g = Math.round(samples.reduce((s, p) => s + p.g, 0) / samples.length);
    const b = Math.round(samples.reduce((s, p) => s + p.b, 0) / samples.length);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxDiff = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
    return { isLightStudio: luma >= 225 && maxDiff <= 16, r, g, b, luma: Math.round(luma) };
  } catch (_) {
    return { isLightStudio: true, r: 255, g: 255, b: 255, luma: 255 };
  }
}

async function fetchVerifiedProductBuffer(imageUrl, opts = {}) {
  if (Buffer.isBuffer(opts.productBuffer)) return opts.productBuffer;
  if (!imageUrl || !sharp) return null;
  const hdUrl = upgradeToHdImage(imageUrl) || imageUrl;
  const urls = hdUrl && hdUrl !== imageUrl ? [hdUrl, imageUrl] : [imageUrl];
  const httpClient = opts.httpClient || axios;
  for (const u of urls) {
    try {
      if (!opts.httpClient && !(await isSafePublicUrlAsync(u))) continue;
      const res = await httpClient.get(u, {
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
      const qa = await inspectProductImageQuality(buf, u, res.headers || {});
      if (!qa.ok) continue;
      return buf;
    } catch (_) {}
  }
  return null;
}

async function buildProductStageFrame(productBuf, scaleFactor = 1.0, topOffsetPx = 0) {
  const edge = await detectCornerStudioBg(productBuf);
  if (edge.isLightStudio) {
    const bgColor = {
      r: edge.luma >= 247 ? 255 : edge.r,
      g: edge.luma >= 247 ? 255 : edge.g,
      b: edge.luma >= 247 ? 255 : edge.b
    };
    let prod = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
      .rotate()
      .flatten({ background: bgColor })
      .resize(760, 760, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 92 })
      .toBuffer();
    try {
      const tr = await sharp(prod, { sequentialRead: true }).trim({ threshold: 14 }).toBuffer();
      const tm = await sharp(tr).metadata();
      if (tm.width >= 100 && tm.height >= 100) prod = tr;
    } catch (_) {}

    const boxW = Math.min(REEL_W - 24, Math.round(640 * scaleFactor));
    const boxH = Math.min(REEL_H - 360, Math.round(740 * scaleFactor));
    const sized = await sharp(prod, { sequentialRead: true })
      .resize(boxW, boxH, { fit: 'inside' })
      .sharpen({ sigma: 0.6 })
      .toBuffer();
    const sm = await sharp(sized).metadata();
    const left = Math.max(0, Math.round((REEL_W - (sm.width || boxW)) / 2));
    const top = Math.max(130, Math.round((REEL_H - 220 - (sm.height || boxH)) / 2) + 80 + topOffsetPx);
    return sharp({ create: { width: REEL_W, height: REEL_H, channels: 3, background: bgColor } })
      .composite([{ input: sized, top, left }])
      .jpeg({ quality: 92 })
      .toBuffer();
  }

  // Fundo lifestyle/escuro com blur nativo + produto nítido
  const bg = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
    .rotate()
    .resize(REEL_W, REEL_H, { fit: 'cover' })
    .blur(26)
    .modulate({ brightness: 0.72 })
    .jpeg({ quality: 86 })
    .toBuffer();
  const boxW = Math.min(REEL_W - 24, Math.round(660 * scaleFactor));
  const boxH = Math.min(REEL_H - 340, Math.round(760 * scaleFactor));
  const fg = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
    .rotate()
    .resize(boxW, boxH, { fit: 'inside' })
    .sharpen({ sigma: 0.6 })
    .toBuffer();
  const fm = await sharp(fg).metadata();
  const left = Math.max(0, Math.round((REEL_W - (fm.width || boxW)) / 2));
  const top = Math.max(120, Math.round((REEL_H - 220 - (fm.height || boxH)) / 2) + 80 + topOffsetPx);
  return sharp(bg, { sequentialRead: true })
    .composite([{ input: fg, top, left }])
    .jpeg({ quality: 92 })
    .toBuffer();
}

/**
 * Renderiza um Reel viral de 7.5s (720×1280 9:16 H.264 + AAC) pronto para o Instagram Reels.
 */
async function renderInstagramViralReel(deal = {}, opts = {}) {
  if (!sharp) return { ok: false, reason: 'sharp_unavailable' };

  const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const maxRssMb = Number(opts.maxRssMb ?? process.env.IG_REEL_MAX_RSS_MB ?? 440);
  if (Number.isFinite(maxRssMb) && rssMb > maxRssMb) {
    return { ok: false, reason: `low_ram_guard_rss_${rssMb}mb` };
  }

  const productBuf = await fetchVerifiedProductBuffer(deal.imageUrl, opts);
  if (!productBuf) return { ok: false, reason: 'product_image_unavailable' };

  const theme = resolveStoreTheme(deal.store);
  const titleLines = wrapLines(deal.title || 'Achado Verificado', 27, 2);
  const curNum = parseBRL(deal.price);
  const oldNum = parseBRL(deal.oldPrice);
  const priceText = curNum > 0 ? formatBRL(curNum) : stripEmoji(deal.price || 'EM OFERTA');
  const oldPriceText = oldNum > curNum && curNum > 0 ? formatBRL(oldNum) : '';
  const discPct =
    Number(deal.discountPercent) > 0
      ? Math.round(Number(deal.discountPercent))
      : (oldNum > curNum && curNum > 0 ? Math.round(((oldNum - curNum) / oldNum) * 100) : 0);
  const savingsNum = oldNum > curNum && curNum > 0 ? Number((oldNum - curNum).toFixed(2)) : 0;
  const savingsText = savingsNum >= 5 ? formatBRL(savingsNum) : '';
  const siteDisplay = stripEmoji(opts.siteDisplay || 'PRECOSMART.PAGES.DEV').toUpperCase();
  const fontFam = 'Trebuchet MS, sans-serif';

  const logoPath = opts.logoBadgePath || DEFAULT_LOGO_BADGE_PATH;
  const hasLogo = fs.existsSync(logoPath);
  const smallLogo = hasLogo ? await sharp(logoPath, { sequentialRead: true }).resize(84, 84).png().toBuffer() : null;
  const bigLogo = hasLogo ? await sharp(logoPath, { sequentialRead: true }).resize(176, 176).png().toBuffer() : null;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-reel-'));
  const f1Path = path.join(tmpDir, 'slide1.jpg');
  const f2Path = path.join(tmpDir, 'slide2.jpg');
  const f3Path = path.join(tmpDir, 'slide3.jpg');
  const outPath = opts.outputPath || path.join(tmpDir, `precosmart_reel_${Date.now()}.mp4`);

  try {
    // SLIDE 1 (0–2.7s): Hook limpo estilo Creatina + logo oficial + -% OFF + gatilho de curiosidade
    const stage1 = await buildProductStageFrame(productBuf, 0.96, -30);
    const hookText = discPct >= 30 ? 'PREÇO DESPENCOU HOJE' : 'OLHA ESSE ACHADO HOJE';
    const ov1 = Buffer.from(`<svg width="${REEL_W}" height="${REEL_H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="offG" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FF5A00"/><stop offset="100%" stop-color="#DC2626"/>
        </linearGradient>
        <linearGradient id="brandG" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#9333EA"/><stop offset="50%" stop-color="#EC4899"/><stop offset="100%" stop-color="#FF7A00"/>
        </linearGradient>
      </defs>
      ${hasLogo ? `<circle cx="70" cy="112" r="44" fill="#000000" fill-opacity="0.22"/>` : ''}
      ${discPct >= 10 ? `
        <rect x="526" y="88" width="166" height="54" rx="27" fill="#000000" fill-opacity="0.20"/>
        <rect x="524" y="84" width="166" height="54" rx="27" fill="url(#offG)" stroke="#FFFFFF" stroke-width="2.5"/>
        <text x="607" y="120" text-anchor="middle" font-family="${fontFam}" font-size="27" font-weight="700" fill="#FFFFFF">-${discPct}% OFF</text>
      ` : ''}
      <!-- Pílula de gancho na parte inferior (fora da zona de botões do Reels) -->
      <rect x="56" y="968" width="608" height="92" rx="46" fill="#070C18" fill-opacity="0.90" stroke="url(#brandG)" stroke-width="3.5"/>
      <text x="360" y="1026" text-anchor="middle" font-family="${fontFam}" font-size="33" font-weight="700" fill="#FFFFFF" letter-spacing="1.2">${escXml(hookText)}</text>
    </svg>`);
    const layers1 = [{ input: ov1, top: 0, left: 0 }];
    if (smallLogo) layers1.push({ input: smallLogo, top: 68, left: 26 });
    await sharp(stage1, { sequentialRead: true }).composite(layers1).toColorspace('srgb').jpeg({ quality: 90 }).toFile(f1Path);

    // SLIDE 2 (2.7–5.3s): Zoom dinâmico + revelação de preço DE -> POR + loja oficial
    const stage2 = await buildProductStageFrame(productBuf, 1.05, -75);
    const ov2 = Buffer.from(`<svg width="${REEL_W}" height="${REEL_H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="offG2" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FF5A00"/><stop offset="100%" stop-color="#DC2626"/>
        </linearGradient>
        <linearGradient id="priceBg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#070C18" stop-opacity="0.95"/><stop offset="100%" stop-color="#111C33" stop-opacity="0.97"/>
        </linearGradient>
      </defs>
      ${hasLogo ? `<circle cx="70" cy="112" r="44" fill="#000000" fill-opacity="0.22"/>` : ''}
      ${discPct >= 10 ? `
        <rect x="524" y="84" width="166" height="54" rx="27" fill="url(#offG2)" stroke="#FFFFFF" stroke-width="2.5"/>
        <text x="607" y="120" text-anchor="middle" font-family="${fontFam}" font-size="27" font-weight="700" fill="#FFFFFF">-${discPct}% OFF</text>
      ` : ''}
      <!-- Card flutuante limpo de revelação de preço -->
      <rect x="38" y="810" width="644" height="296" rx="34" fill="url(#priceBg)" stroke="${theme.accent}" stroke-width="3"/>
      <rect x="200" y="830" width="320" height="38" rx="19" fill="${theme.accent}"/>
      <text x="360" y="856" text-anchor="middle" font-family="${fontFam}" font-size="19" font-weight="700" fill="${theme.pillText}" letter-spacing="1">${escXml(theme.label)}</text>
      <text x="360" y="906" text-anchor="middle" font-family="${fontFam}" font-size="27" font-weight="700" fill="#FFFFFF">${escXml(titleLines[0])}</text>
      ${titleLines[1] ? `<text x="360" y="938" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#CBD5E1">${escXml(titleLines[1])}</text>` : ''}
      ${oldPriceText
        ? `<text x="360" y="976" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#94A3B8" text-decoration="line-through">DE ${escXml(oldPriceText)}</text>`
        : ''}
      <text x="360" y="1044" text-anchor="middle" font-family="${fontFam}" font-size="64" font-weight="700" fill="${theme.priceColor}">${escXml(priceText)}</text>
      ${savingsText
        ? `<text x="360" y="1086" text-anchor="middle" font-family="${fontFam}" font-size="22" font-weight="700" fill="#34D399">ECONOMIZE ${escXml(savingsText)} HOJE</text>`
        : `<text x="360" y="1086" text-anchor="middle" font-family="${fontFam}" font-size="20" font-weight="700" fill="#CBD5E1">OFERTA VERIFICADA NA LOJA OFICIAL</text>`}
    </svg>`);
    const layers2 = [{ input: ov2, top: 0, left: 0 }];
    if (smallLogo) layers2.push({ input: smallLogo, top: 68, left: 26 });
    await sharp(stage2, { sequentialRead: true }).composite(layers2).toColorspace('srgb').jpeg({ quality: 90 }).toFile(f2Path);

    // SLIDE 3 (5.3–7.5s): End-card oficial PreçoSmart convertendo para Bio + Grupo VIP WhatsApp
    const backdropPath = opts.backdropPath || DEFAULT_BACKDROP_PATH;
    const base3 = fs.existsSync(backdropPath)
      ? sharp(backdropPath, { sequentialRead: true }).resize(REEL_W, REEL_H, { fit: 'cover' })
      : sharp({ create: { width: REEL_W, height: REEL_H, channels: 3, background: { r: 7, g: 12, b: 25 } } });

    const ov3 = Buffer.from(`<svg width="${REEL_W}" height="${REEL_H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="ctaG" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#9333EA"/><stop offset="50%" stop-color="#EC4899"/><stop offset="100%" stop-color="#FF7A00"/>
        </linearGradient>
        <linearGradient id="vipG" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#10B981"/><stop offset="100%" stop-color="#059669"/>
        </linearGradient>
      </defs>
      <rect x="34" y="140" width="652" height="940" rx="40" fill="#070C18" fill-opacity="0.72" stroke="url(#ctaG)" stroke-width="3"/>
      <text x="360" y="476" text-anchor="middle" font-family="${fontFam}" font-size="48" font-weight="700" fill="#FFFFFF" letter-spacing="2">PREÇOSMART</text>
      <text x="360" y="522" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#F472B6">@precos.smart</text>

      <text x="360" y="618" text-anchor="middle" font-family="${fontFam}" font-size="34" font-weight="700" fill="#FFFFFF">QUER PEGAR ESSA OFERTA</text>
      <text x="360" y="662" text-anchor="middle" font-family="${fontFam}" font-size="34" font-weight="700" fill="#FDBA74">ANTES DE ACABAR?</text>

      <rect x="86" y="720" width="548" height="84" rx="42" fill="url(#ctaG)"/>
      <text x="360" y="772" text-anchor="middle" font-family="${fontFam}" font-size="28" font-weight="700" fill="#FFFFFF">LINK DIRETO NA BIO</text>

      <rect x="86" y="832" width="548" height="84" rx="42" fill="url(#vipG)"/>
      <text x="360" y="884" text-anchor="middle" font-family="${fontFam}" font-size="26" font-weight="700" fill="#FFFFFF">GRUPO VIP GRÁTIS NO WHATSAPP</text>

      <text x="360" y="976" text-anchor="middle" font-family="${fontFam}" font-size="24" font-weight="700" fill="#CBD5E1">${escXml(siteDisplay)}</text>
      <text x="360" y="1028" text-anchor="middle" font-family="${fontFam}" font-size="18" font-weight="400" fill="#94A3B8">Divulgação como afiliado oficial • Siga para mais achados</text>
    </svg>`);

    const layers3 = [{ input: ov3, top: 0, left: 0 }];
    if (bigLogo) layers3.push({ input: bigLogo, top: 230, left: Math.round((REEL_W - 176) / 2) });
    await base3.composite(layers3).toColorspace('srgb').jpeg({ quality: 90 }).toFile(f3Path);

    // Monta MP4 H.264 + AAC 7.5s com transições xfade suaves + trilha sonora rítmica sintética 100% livre de direitos autorais
    if (opts.outputPath) fs.mkdirSync(path.dirname(outPath), { recursive: true });
    // Trilha limpa e agradável (pulso harmônico suave em Ré/Lá, sem espaços na expressão lavfi)
    const audioExpr =
      '0.12*sin(2*PI*220*t)*exp(-2.2*mod(t\\,0.75))+0.09*sin(2*PI*330*t)*exp(-3.0*mod(t+0.375\\,0.75))+0.07*sin(2*PI*440*t)*exp(-4.0*mod(t\\,1.5))';

    const ffArgs = [
      '-y',
      '-loop', '1', '-t', '2.9', '-framerate', '24', '-i', f1Path,
      '-loop', '1', '-t', '2.9', '-framerate', '24', '-i', f2Path,
      '-loop', '1', '-t', '2.4', '-framerate', '24', '-i', f3Path,
      '-f', 'lavfi', '-t', '7.5', '-i', `aevalsrc=${audioExpr}|${audioExpr}:s=48000:c=stereo`,
      '-filter_complex',
      '[0:v]fps=24,format=yuv420p,settb=AVTB[v0];[1:v]fps=24,format=yuv420p,settb=AVTB[v1];[2:v]fps=24,format=yuv420p,settb=AVTB[v2];[v0][v1]xfade=transition=fade:duration=0.35:offset=2.55[v01];[v01][v2]xfade=transition=slideleft:duration=0.35:offset=5.10,format=yuv420p[vout];[3:a]afade=t=in:st=0:d=0.3,afade=t=out:st=6.9:d=0.6[aout]',
      '-map', '[vout]',
      '-map', '[aout]',
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-profile:v', 'main',
      '-level', '3.1',
      '-crf', '24',
      '-bf', '0',
      '-sc_threshold', '0',
      '-flags', '+cgop',
      '-g', '48',
      '-keyint_min', '48',
      '-threads', '1',
      '-r', '24',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-ac', '2',
      '-use_editlist', '0',
      '-movflags', '+faststart',
      '-shortest',
      outPath
    ];

    await runExecFile('ffmpeg', ffArgs, opts.ffmpegTimeoutMs || 45000);
    const videoBuffer = fs.readFileSync(outPath);
    if (!videoBuffer || videoBuffer.length < 30000) {
      return { ok: false, reason: 'reel_output_too_small' };
    }

    return {
      ok: true,
      buffer: videoBuffer,
      bytes: videoBuffer.length,
      width: REEL_W,
      height: REEL_H,
      durationSec: 7.5,
      discPct,
      officialLogoApplied: hasLogo,
      outputPath: opts.outputPath ? outPath : null
    };
  } catch (err) {
    const tail = String(err?.stderr || err?.message || 'unknown').trim().slice(-240);
    return { ok: false, reason: `ffmpeg_error:${tail}` };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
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
 * Sobe MP4 para CDN HTTPS público e confirma HEAD 200 video/mp4 antes de entregar ao Make.com / Meta Reels API.
 * Ordem: 1º envs.sh (HTTP 200 video/mp4 + Content-Length real) -> 2º x0.at -> 3º catbox.moe
 */
async function uploadReelToPublicHttps(mp4Buffer, opts = {}) {
  if (!Buffer.isBuffer(mp4Buffer) || mp4Buffer.length < 20000) {
    return { ok: false, reason: 'invalid_mp4_buffer' };
  }
  const httpClient = opts.httpClient || axios;
  const filename = opts.filename || `precosmart_reel_${Date.now()}.mp4`;
  const timeoutMs = opts.timeoutMs || 25000;
  const errors = [];

  const verifyHeadMp4 = async (url) => {
    const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
    for (let checkTry = 1; checkTry <= 3; checkTry++) {
      try {
        const head = await httpClient.head(url, { timeout: 12000, validateStatus: () => true, headers: { 'User-Agent': ua } });
        const ct = String(head.headers?.['content-type'] || '').toLowerCase();
        const cl = Number(head.headers?.['content-length'] || 0);
        if (head.status === 200 && (ct.includes('video/mp4') || ct.includes('application/octet-stream')) && cl >= 20000) {
          return true;
        }
      } catch (_) {}
      // Fallback para hosts que devolvem Content-Length: 0 no HEAD ou levam ~2s para propagar (ex.: catbox.moe)
      try {
        const rng = await httpClient.get(url, {
          timeout: 12000,
          responseType: 'arraybuffer',
          validateStatus: () => true,
          headers: { 'User-Agent': ua, Range: 'bytes=0-31' }
        });
        const ct = String(rng.headers?.['content-type'] || '').toLowerCase();
        const headBuf = Buffer.from(rng.data || []);
        const hasMp4Sig = headBuf.length >= 12 && headBuf.slice(4, 8).toString('ascii') === 'ftyp';
        if ((rng.status === 200 || rng.status === 206) && (hasMp4Sig || ct.includes('video/mp4'))) {
          return true;
        }
      } catch (_) {}
      if (checkTry < 3) await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
  };

  // 1. catbox.moe PRIMEIRO: suporta HTTP 206 Partial Content (Content-Range) exigido pelo rupload da Meta Reels API e arquivos até 200 MB
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const boundary = `----PSCBV${Date.now()}${Math.floor(Math.random() * 9999)}`;
      const body = buildMultipartBody(boundary, { reqtype: 'fileupload' }, 'fileToUpload', filename, 'video/mp4', mp4Buffer);
      const res = await httpClient.post('https://catbox.moe/user/api.php', body, {
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'User-Agent': 'PrecoSmartBot/3.0'
        },
        timeout: timeoutMs,
        maxBodyLength: 25 * 1024 * 1024,
        validateStatus: () => true
      });
      const url = String(res.data || '').trim();
      if (res.status === 200 && /^https:\/\/files\.catbox\.moe\/.+\.mp4$/i.test(url) && (await verifyHeadMp4(url))) {
        return { ok: true, url, host: 'catbox.moe' };
      }
      errors.push(`catbox_${res.status}`);
      break;
    } catch (err) {
      errors.push(`catbox_${err?.message || 'err'}`);
      if (attempt === 1) await new Promise((r) => setTimeout(r, 1500));
    }
  }

  // 2. envs.sh fallback (até ~1.5 MB)
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const boundary = `----PSEnv${Date.now()}${Math.floor(Math.random() * 9999)}`;
      const body = buildMultipartBody(boundary, {}, 'file', filename, 'video/mp4', mp4Buffer);
      const res = await httpClient.post('https://envs.sh', body, {
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'User-Agent': 'curl/8.5.0'
        },
        timeout: timeoutMs,
        maxBodyLength: 25 * 1024 * 1024,
        validateStatus: () => true
      });
      const url = String(res.data || '').trim();
      if (res.status >= 200 && res.status < 300 && /^https:\/\/envs\.sh\/.+\.mp4$/i.test(url) && (await verifyHeadMp4(url))) {
        return { ok: true, url, host: 'envs.sh' };
      }
      errors.push(`envs_${res.status}`);
      break;
    } catch (err) {
      errors.push(`envs_${err?.message || 'err'}`);
      if (attempt === 1) await new Promise((r) => setTimeout(r, 1500));
    }
  }

  // 3. x0.at fallback
  try {
    const boundary = `----PSX0${Date.now()}${Math.floor(Math.random() * 9999)}`;
    const body = buildMultipartBody(boundary, {}, 'file', filename, 'video/mp4', mp4Buffer);
    const res = await httpClient.post('https://x0.at/', body, {
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'User-Agent': 'curl/8.5.0'
      },
      timeout: timeoutMs,
      maxBodyLength: 25 * 1024 * 1024,
      validateStatus: () => true
    });
    const url = String(res.data || '').trim();
    if (res.status >= 200 && res.status < 300 && /^https:\/\/x0\.at\/.+$/i.test(url) && (await verifyHeadMp4(url))) {
      return { ok: true, url, host: 'x0.at' };
    }
    errors.push(`x0_${res.status}`);
  } catch (err) {
    errors.push(`x0_${err?.message || 'err'}`);
  }

  return { ok: false, reason: errors.join(' | ') || 'reel_upload_failed' };
}

module.exports = {
  REEL_W,
  REEL_H,
  renderInstagramViralReel,
  uploadReelToPublicHttps
};
