/**
 * @file terabyteReelsFactory.js — Fábrica de Reels / TikTok / Shorts: Top 3 Hardware Terabyte (1080×1920 NVENC)
 * @description Seleciona automaticamente as 3 melhores ofertas reais de Hardware/PC Gamer
 * do `terabyteCatalog.json` (com link oficial `?p=2043261&tag=precosterabyte&pl=...`),
 * renderiza 5 cenas verticais 1080×1920 (Hook + 3 Ofertas HD + CTA Grupo VIP com QR Code),
 * compila com GTX 1660 SUPER NVENC (fallback libx264) e gera legenda + resposta de Direct prontas.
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
  loadTerabyteCatalog,
  isLowDesireHardware,
  scoreTerabyteDesire,
  upgradeTerabyteImageUrl
} = require('./terabyteCatalog');
const { isSafePublicUrlAsync } = require('./mirror');
const { cleanProductTitle } = require('./textSanitizer');
const { escXml, wrapLines } = require('./instagramPack');

const W = 1080;
const H = 1920;
const VIP_INVITE_CODE = process.env.WA_GROUP_INVITE_CODE || 'Lo3ONNfAXVh5cEe2Pg6gM7';
const VIP_INVITE_URL = `https://chat.whatsapp.com/${VIP_INVITE_CODE}`;
const DEFAULT_OUT_DIR = path.resolve(__dirname, '..', 'marketing', 'videos-prontos');
const ASSETS_DIR = path.join(DEFAULT_OUT_DIR, 'assets');

function parseBRL(val) {
  if (!val) return 0;
  const n = parseFloat(String(val).replace(/[^0-9.,]/g, '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function fmtBRL(num) {
  return (Number(num) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
}

function pickTopTerabyteHardwareDeals(limit = 3) {
  const cat = loadTerabyteCatalog(true);
  const candidates = (cat.items || [])
    .filter((it) => it && it.imageUrl && it.price && !isLowDesireHardware(it))
    .map((it) => ({ ...it, _score: scoreTerabyteDesire(it), _priceNum: parseBRL(it.price) }))
    .filter((it) => it._priceNum >= 80 && it._priceNum <= 4500)
    .sort((a, b) => b._score - a._score);

  const picked = [];
  const usedCats = new Set();
  const preferredCats = ['Cadeiras', 'Placas de Vídeo', 'Monitores', 'Processadores', 'Gabinetes', 'Periféricos'];

  for (const catName of preferredCats) {
    if (picked.length >= limit) break;
    const match = candidates.find((c) => c.category === catName && !usedCats.has(c.category));
    if (match) {
      picked.push(match);
      usedCats.add(match.category);
    }
  }
  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (!picked.includes(c)) picked.push(c);
  }
  return picked.slice(0, limit);
}

async function fetchImageBuf(url) {
  const hd = upgradeTerabyteImageUrl(url) || url;
  if (!hd || !(await isSafePublicUrlAsync(hd))) return null;
  try {
    const res = await axios.get(hd, {
      responseType: 'arraybuffer',
      timeout: 10000,
      maxContentLength: 8 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36' },
      validateStatus: () => true
    });
    if (res.status >= 200 && res.status < 300 && res.data && res.data.length > 2000) {
      const buf = Buffer.from(res.data);
      await sharp(buf).metadata();
      return buf;
    }
  } catch (_) {}
  return null;
}

async function renderHookSlide(deals, outPath) {
  const minPrice = Math.min(...deals.map((d) => d._priceNum));
  const svg = `
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070B18"/>
      <stop offset="55%" stop-color="#111827"/>
      <stop offset="100%" stop-color="#2A1205"/>
    </linearGradient>
    <linearGradient id="orange" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#FF5500"/>
      <stop offset="100%" stop-color="#FF8A00"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <circle cx="920" cy="300" r="320" fill="#FF6B00" fill-opacity="0.16"/>
  <circle cx="160" cy="1580" r="360" fill="#FF4500" fill-opacity="0.14"/>
  <rect x="44" y="64" width="${W - 88}" height="${H - 128}" rx="44" fill="#0B1220" fill-opacity="0.55" stroke="#FF6B00" stroke-opacity="0.7" stroke-width="4"/>

  <text x="540" y="230" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="42" font-weight="900" fill="#FFFFFF" letter-spacing="8">PREÇO<tspan fill="#FF7A00">SMART</tspan></text>

  <rect x="165" y="320" width="750" height="76" rx="38" fill="url(#orange)"/>
  <text x="540" y="370" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="31" font-weight="900" fill="#FFFFFF" letter-spacing="2">🔥 ESPECIAL HARDWARE • TERABYTE</text>

  <text x="540" y="690" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="96" font-weight="900" fill="#FFFFFF">TOP ${deals.length} ACHADOS</text>
  <text x="540" y="815" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="108" font-weight="900" fill="#FF7A00">PC GAMER!</text>
  <text x="540" y="930" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="48" font-weight="700" fill="#CBD5E1">Ofertas reais de hoje na TerabyteShop</text>

  <rect x="210" y="1060" width="660" height="112" rx="56" fill="#10B981"/>
  <text x="540" y="1132" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="900" fill="#052E16">A PARTIR DE ${escXml(fmtBRL(minPrice))}</text>

  <text x="540" y="1640" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="800" fill="#F8FAFC">ASSISTA ATÉ O FINAL PARA PEGAR OS LINKS 👇</text>
</svg>`;
  await sharp(Buffer.from(svg)).png({ compressionLevel: 6 }).toFile(outPath);
}

async function renderDealSlide(deal, imgBuf, idx, total, outPath) {
  const title = cleanProductTitle(deal.title, { maxLength: 78 });
  const lines = wrapLines(title, 26).slice(0, 3);
  const oldPriceNum = parseBRL(deal.oldPrice);
  const disc = deal.discountPercent || (oldPriceNum > deal._priceNum ? Math.round(((oldPriceNum - deal._priceNum) / oldPriceNum) * 100) : 15);

  const svg = `
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg2" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070B18"/>
      <stop offset="100%" stop-color="#1E1109"/>
    </linearGradient>
    <linearGradient id="badge" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#FF5500"/>
      <stop offset="100%" stop-color="#E11D48"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg2)"/>
  <rect x="48" y="70" width="${W - 96}" height="${H - 140}" rx="44" fill="#0B1220" fill-opacity="0.72" stroke="#FF7A00" stroke-opacity="0.65" stroke-width="4"/>

  <rect x="92" y="128" width="230" height="64" rx="32" fill="#FF6B00"/>
  <text x="207" y="170" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="900" fill="#FFFFFF">OFERTA #${idx}/${total}</text>

  <rect x="708" y="128" width="280" height="64" rx="32" fill="url(#badge)"/>
  <text x="848" y="170" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="900" fill="#FFFFFF">-${disc}% NO PIX</text>

  <text x="540" y="255" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="800" fill="#FF9E44" letter-spacing="3">${escXml((deal.category || 'HARDWARE').toUpperCase())} • TERABYTESHOP</text>

  <!-- Card branco 720x720 para foto HD do produto -->
  <rect x="180" y="300" width="720" height="720" rx="40" fill="#FFFFFF"/>

  ${lines.map((ln, i) => `<text x="540" y="${1120 + i * 62}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="800" fill="#F8FAFC">${escXml(ln)}</text>`).join('')}

  ${oldPriceNum > deal._priceNum ? `
  <text x="540" y="1355" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="700" fill="#94A3B8" text-decoration="line-through">De ${escXml(fmtBRL(oldPriceNum))}</text>
  ` : ''}

  <rect x="170" y="1395" width="740" height="145" rx="34" fill="#10B981"/>
  <text x="540" y="1455" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="800" fill="#052E16">POR APENAS À VISTA NO PIX</text>
  <text x="540" y="1520" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="72" font-weight="900" fill="#052E16">${escXml(fmtBRL(deal._priceNum))}</text>

  <text x="540" y="1705" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="32" font-weight="800" fill="#E2E8F0">⚡ Link oficial no Grupo VIP • PreçoSmart</text>
</svg>`;

  const layers = [];
  if (imgBuf) {
    const productImg = await sharp(imgBuf)
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize(640, 640, { fit: 'contain', background: '#ffffff', kernel: 'lanczos3' })
      .png()
      .toBuffer();
    layers.push({ input: productImg, left: 220, top: 340 });
  }

  await sharp(Buffer.from(svg))
    .composite(layers)
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

async function renderOutroSlide(outPath) {
  const qrPng = await QRCode.toBuffer(VIP_INVITE_URL, { width: 340, margin: 2, color: { dark: '#0B1220', light: '#FFFFFF' } });
  const svg = `
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg3" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070B18"/>
      <stop offset="100%" stop-color="#2A1205"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg3)"/>
  <rect x="48" y="70" width="${W - 96}" height="${H - 140}" rx="44" fill="#0B1220" fill-opacity="0.72" stroke="#FF7A00" stroke-width="4"/>

  <text x="540" y="250" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="900" fill="#FFFFFF" letter-spacing="8">PREÇO<tspan fill="#FF7A00">SMART</tspan></text>
  <text x="540" y="450" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="82" font-weight="900" fill="#FFFFFF">QUER OS LINKS?</text>

  <rect x="170" y="510" width="740" height="120" rx="60" fill="#FF6B00"/>
  <text x="540" y="590" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="54" font-weight="900" fill="#FFFFFF">COMENTA "QUERO" 👇</text>

  <text x="540" y="730" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="700" fill="#CBD5E1">Envio os 3 links oficiais da Terabyte</text>
  <text x="540" y="788" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="700" fill="#CBD5E1">+ Convite GRÁTIS do Grupo VIP!</text>

  <rect x="340" y="885" width="400" height="400" rx="34" fill="#FFFFFF"/>
  <text x="540" y="1370" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="800" fill="#10B981">📲 OU TOQUE NO LINK DA BIO!</text>
  <text x="540" y="1445" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="700" fill="#94A3B8">Terabyte • Shopee • Mercado Livre • Amazon</text>
</svg>`;
  await sharp(Buffer.from(svg))
    .composite([{ input: qrPng, left: 370, top: 915 }])
    .png({ compressionLevel: 6 })
    .toFile(outPath);
}

async function compileMp4(slides, outMp4Path) {
  const fadeDur = 0.45;
  const inputs = [];
  const filterParts = [];

  for (let i = 0; i < slides.length; i++) {
    const s = slides[i];
    inputs.push('-i', s.path);
    const frames = Math.round(s.duration * 30);
    filterParts.push(
      `[${i}:v]scale=1140:2026,zoompan=z='min(zoom+0.0005,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30,format=yuv420p,setsar=1,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`
    );
  }

  let prev = 'v0';
  let accDur = slides[0].duration;
  const transitions = ['slideleft', 'smoothleft', 'fade', 'slideup'];
  for (let i = 1; i < slides.length; i++) {
    const offset = Number((accDur - fadeDur).toFixed(2));
    const next = `xf${i}`;
    filterParts.push(`[${prev}][v${i}]xfade=transition=${transitions[(i - 1) % transitions.length]}:duration=${fadeDur}:offset=${offset}[${next}]`);
    prev = next;
    accDur = accDur + slides[i].duration - fadeDur;
  }

  const totalDuration = Number(accDur.toFixed(2));
  const audioExpr =
    `0.16*(sin(2*PI*220*t)+0.6*sin(2*PI*277.18*t)+0.5*sin(2*PI*329.63*t))*(0.35+0.65*pow(sin(PI*2*t),2))` +
    `+0.20*sin(2*PI*110*t)*exp(-6*mod(t,0.5))`;
  inputs.push('-f', 'lavfi', '-t', String(totalDuration), '-i', `aevalsrc='${audioExpr}':s=44100:c=stereo`);
  filterParts.push(`[${slides.length}:a]afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0.5, totalDuration - 0.8).toFixed(2)}:d=0.8[aout]`);

  const commonArgs = ['-y', ...inputs, '-filter_complex', filterParts.join(';'), '-map', `[${prev}]`, '-map', '[aout]'];
  const audioArgs = ['-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-movflags', '+faststart', outMp4Path];

  let encoder = 'h264_nvenc';
  try {
    await execFileAsync('ffmpeg', [
      ...commonArgs, '-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', '21',
      '-b:v', '6M', '-maxrate', '10M', '-bufsize', '12M', '-spatial-aq', '1', '-temporal-aq', '1', '-bf', '2', '-profile:v', 'high',
      ...audioArgs
    ], { timeout: 60000 });
  } catch (_) {
    encoder = 'libx264';
    await execFileAsync('ffmpeg', [
      ...commonArgs, '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-preset', 'medium', '-crf', '21', '-maxrate', '8M', '-bufsize', '12M',
      ...audioArgs
    ], { timeout: 90000 });
  }

  return { path: outMp4Path, durationSec: totalDuration, encoder };
}

async function generateTerabyteReelsVideo(opts = {}) {
  const outDir = opts.outputDir || DEFAULT_OUT_DIR;
  fs.mkdirSync(outDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'precosmart_tera_reels_'));

  try {
    const deals = pickTopTerabyteHardwareDeals(3);
    if (deals.length === 0) throw new Error('Nenhuma oferta qualificada encontrada em terabyteCatalog.json');

    const imgBufs = await Promise.all(deals.map((d) => fetchImageBuf(d.imageUrl)));
    const slides = [];

    const hookPath = path.join(tmpDir, '00_hook.png');
    await renderHookSlide(deals, hookPath);
    slides.push({ path: hookPath, duration: 2.4 });

    for (let i = 0; i < deals.length; i++) {
      const sp = path.join(tmpDir, `0${i + 1}_deal.png`);
      await renderDealSlide(deals[i], imgBufs[i], i + 1, deals.length, sp);
      slides.push({ path: sp, duration: 3.0 });
    }

    const outroPath = path.join(tmpDir, '99_outro.png');
    await renderOutroSlide(outroPath);
    slides.push({ path: outroPath, duration: 3.2 });

    const outMp4 = path.join(outDir, '07_Reels_Top3_Hardware_Terabyte.mp4');
    const compiled = await compileMp4(slides, outMp4);

    const listStr = deals.map((d, i) => `${i + 1}️⃣ ${cleanProductTitle(d.title)} — ${fmtBRL(d._priceNum)} (${d.category})`).join('\n');
    const directStr = deals.map((d, i) => `*${i + 1}. ${cleanProductTitle(d.title)}* (${fmtBRL(d._priceNum)})\n🔗 ${d.affiliateUrl}`).join('\n\n');

    const captionTxt = [
      '==================================================================',
      'VÍDEO: 07_Reels_Top3_Hardware_Terabyte.mp4',
      '==================================================================',
      'LEGENDA (INSTAGRAM REELS / TIKTOK / SHORTS):',
      `🔥 TOP 3 ACHADOS DE HARDWARE E PC GAMER HOJE NA TERABYTESHOP! 🖥️⚡\n\n${listStr}\n\n💬 COMENTA "QUERO" AQUI EMBAIXO que eu mando os 3 links oficiais no seu Direct + acesso GRÁTIS ao Grupo VIP de Promoções! 👇\n\n📲 Link do Grupo VIP também na BIO!\n#pcgamer #hardware #terabyteshop #setupgamer #promocao #precosmart`,
      '',
      'RESPOSTA DO DIRECT:',
      `Oi! 🧡 Aqui estão os 3 links oficiais da TerabyteShop que você pediu:\n\n${directStr}\n\n🎁 Entre GRÁTIS no Grupo VIP PreçoSmart para receber ofertas de hardware, Shopee, ML e Amazon todo dia:\n👉 ${VIP_INVITE_URL}`
    ].join('\n');

    const captionFile = path.join(outDir, 'LEGENDA_REELS_TERABYTE.txt');
    fs.writeFileSync(captionFile, captionTxt, 'utf8');

    return { ok: true, video: compiled, captionFile, deals };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) {
  generateTerabyteReelsVideo()
    .then((res) => {
      console.log(JSON.stringify({
        ok: res.ok,
        video: res.video,
        captionFile: res.captionFile,
        deals: res.deals.map((d) => ({ category: d.category, title: d.title, price: d.price, pl: d.pl }))
      }, null, 2));
    })
    .catch((err) => {
      console.error('[TerabyteReelsFactory] Erro:', err.message);
      process.exit(1);
    });
}

module.exports = { generateTerabyteReelsVideo, pickTopTerabyteHardwareDeals };
