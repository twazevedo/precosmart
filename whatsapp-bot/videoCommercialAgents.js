/**
 * @file videoCommercialAgents.js — Esquadrão de 5 Agentes Especializados em Vídeo Comercial Viral (Reels / TikTok / Shorts)
 * @description Produz propagandas verticais profissionais 9:16 com alta retenção e conversão real para o @precos.smart:
 *   V1. V1_script_hook_director       — Diretor de Roteiro & Gancho AIDA (5 frameworks persuasivos anti-repetição)
 *   V2. V2_voice_sound_director       — Diretor de Locução Neural PT-BR (edge-tts Antonio/Francisca) & Mixagem Comercial
 *   V3. V3_motion_kinetic_artist      — Motion Designer 30fps (zoom/shake/xfade) & Legendas Cinéticas CapCut (.ass)
 *   V4. V4_render_distribution_engineer — Engenheiro de Render GPU (GTX 1660 SUPER NVENC / libx264) & CDN HTTPS video/mp4
 *   V5. V5_video_qa_auditor           — Auditor Broadcast Pré-Publicação (ffprobe vídeo+áudio, 9:16, duração, logo oficial)
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const sharp = require('sharp');

sharp.cache(false);
sharp.concurrency(1);

const execFileAsync = promisify(execFile);

const { readJsonSafeSync, writeJsonAtomicSync } = require('./atomicFile');
const {
  DEFAULT_BACKDROP_PATH,
  DEFAULT_LOGO_BADGE_PATH,
  resolveStoreTheme
} = require('./instagramCardRenderer');
const { uploadReelToPublicHttps } = require('./instagramReelsGenerator');
const { sanitizePublicStoreName } = require('./instagramLearningEngine');
const { isSafePublicUrlAsync, upgradeToHdImage } = require('./mirror');
const { inspectProductImageQuality } = require('./instagramCardRenderer');
const axios = require('axios');

const TTS_SCRIPT = path.join(__dirname, 'scripts', 'tts_commercial.py');
const DEFAULT_VIDEO_STATE_PATH = path.join(__dirname, 'data', 'video_agents_state.json');

const VIDEO_COMMERCIAL_AGENTS = [
  { id: 'V1_script_hook_director',         name: 'Diretor de Roteiro & Gancho AIDA',   focus: 'Cria roteiros comerciais persuasivos de 9–12s em 5 frameworks sem repetição' },
  { id: 'V2_voice_sound_director',         name: 'Diretor de Locução PT-BR & Áudio',   focus: 'Gera narração neural brasileira (Antonio/Francisca) + trilha comercial ducked' },
  { id: 'V3_motion_kinetic_artist',        name: 'Motion Designer & Legendas CapCut',  focus: 'Aplica movimento 30fps (shake/zoom/xfade), logo oficial e legendas sincronizadas' },
  { id: 'V4_render_distribution_engineer', name: 'Engenheiro de Render GPU & CDN',     focus: 'Renderiza H.264 NVENC/libx264 + AAC +faststart e sobe MP4 em HTTPS validado' },
  { id: 'V5_video_qa_auditor',             name: 'Auditor Broadcast & Retenção',       focus: 'Audita ffprobe (vídeo 9:16 + áudio real + duração + logo) antes de publicar' }
];

const AD_FRAMEWORKS = [
  {
    id: 'quebra_padrao_choque',
    voice: 'pt-BR-AntonioNeural',
    rate: '+16%',
    pitch: '+5Hz',
    bannerHook: 'PREÇO DESPENCOU HOJE',
    buildScenes: (ctx) => [
      {
        id: 'sc1_hook',
        motion: 'shock',
        subPosition: 'bottom',
        speech: `Para tudo! Olha quanto caiu ${ctx.spokenProduct} hoje!`
      },
      {
        id: 'sc2_price',
        motion: 'zoom_in',
        subPosition: 'bottom',
        speech: ctx.oldSpeech
          ? `${ctx.storePrepEm}, caiu de ${ctx.oldSpeech} pra só ${ctx.priceSpeech}! Menos ${ctx.discPct} por cento!`
          : `${ctx.storePrepEm}, saindo hoje por só ${ctx.priceSpeech}!`
      },
      {
        id: 'sc3_cta',
        motion: 'zoom_out',
        subPosition: 'top',
        speech: 'Corre antes de acabar! Link na bio e no Grupo VIP grátis do WhatsApp!'
      }
    ]
  },
  {
    id: 'economia_bolso_direta',
    voice: 'pt-BR-FranciscaNeural',
    rate: '+15%',
    pitch: '+3Hz',
    bannerHook: 'ECONOMIA REAL NO BOLSO',
    buildScenes: (ctx) => [
      {
        id: 'sc1_hook',
        motion: 'shock',
        subPosition: 'bottom',
        speech: ctx.savingsSpeech
          ? `Economize ${ctx.savingsSpeech} agora nesse achado de hoje!`
          : `Olha o achado que acabou de cair no PreçoSmart!`
      },
      {
        id: 'sc2_price',
        motion: 'zoom_in',
        subPosition: 'bottom',
        speech: `${ctx.spokenProduct} ${ctx.storePrepEm} por só ${ctx.priceSpeech}${ctx.discPct >= 10 ? `, ${ctx.discPct} por cento OFF` : ''}!`
      },
      {
        id: 'sc3_cta',
        motion: 'zoom_out',
        subPosition: 'top',
        speech: 'Garanta no link da bio e entre grátis no Grupo VIP do WhatsApp!'
      }
    ]
  },
  {
    id: 'alerta_radar_urgencia',
    voice: 'pt-BR-AntonioNeural',
    rate: '+16%',
    pitch: '+6Hz',
    bannerHook: 'ALERTA DO RADAR 24H',
    buildScenes: (ctx) => [
      {
        id: 'sc1_hook',
        motion: 'shock',
        subPosition: 'bottom',
        speech: `Alerta de queda real! ${ctx.spokenProduct} despencou agora!`
      },
      {
        id: 'sc2_price',
        motion: 'zoom_in',
        subPosition: 'bottom',
        speech: ctx.oldSpeech
          ? `De ${ctx.oldSpeech} pra ${ctx.priceSpeech} direto ${ctx.storePrepEm}!`
          : `Tá saindo por ${ctx.priceSpeech} direto ${ctx.storePrepEm}!`
      },
      {
        id: 'sc3_cta',
        motion: 'zoom_out',
        subPosition: 'top',
        speech: 'Link direto na bio e no Grupo VIP grátis! Segue o PreçoSmart!'
      }
    ]
  },
  {
    id: 'comparativo_inteligente',
    voice: 'pt-BR-FranciscaNeural',
    rate: '+14%',
    pitch: '+2Hz',
    bannerHook: 'NÃO PAGUE PREÇO CHEIO',
    buildScenes: (ctx) => [
      {
        id: 'sc1_hook',
        motion: 'shock',
        subPosition: 'bottom',
        speech: `Não pague preço cheio em ${ctx.spokenProduct}! Olha isso!`
      },
      {
        id: 'sc2_price',
        motion: 'zoom_in',
        subPosition: 'bottom',
        speech: ctx.savingsSpeech
          ? `Hoje ${ctx.storePrepEm} por ${ctx.priceSpeech}, ${ctx.savingsSpeech} a menos!`
          : `Hoje ${ctx.storePrepEm} por apenas ${ctx.priceSpeech}!`
      },
      {
        id: 'sc3_cta',
        motion: 'zoom_out',
        subPosition: 'top',
        speech: 'Link oficial na bio e ofertas em primeira mão no Grupo VIP grátis!'
      }
    ]
  },
  {
    id: 'achado_grupo_vip',
    voice: 'pt-BR-AntonioNeural',
    rate: '+15%',
    pitch: '+4Hz',
    bannerHook: 'SAIU NO GRUPO VIP',
    buildScenes: (ctx) => [
      {
        id: 'sc1_hook',
        motion: 'shock',
        subPosition: 'bottom',
        speech: `Olha o achado que saiu primeiro no nosso Grupo VIP!`
      },
      {
        id: 'sc2_price',
        motion: 'zoom_in',
        subPosition: 'bottom',
        speech: `${ctx.spokenProduct} ${ctx.storePrepEm} por só ${ctx.priceSpeech}${ctx.discPct >= 10 ? `, menos ${ctx.discPct} por cento` : ''}!`
      },
      {
        id: 'sc3_cta',
        motion: 'zoom_out',
        subPosition: 'top',
        speech: 'Corre no link da bio e entra grátis no Grupo VIP do PreçoSmart!'
      }
    ]
  }
];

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
    if (next.length <= maxChars) cur = next;
    else if (lines.length < maxLines - 1) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      truncated = true;
      break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (truncated && lines.length > 0) {
    lines[lines.length - 1] = lines[lines.length - 1].slice(0, Math.max(4, maxChars - 3)).replace(/[\s,.-]+$/, '') + '...';
  }
  return lines.length ? lines : ['Oferta Verificada PreçoSmart'];
}

function parseBRL(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val || '').replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  if (cleaned.includes(',')) return parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
  return parseFloat(cleaned) || 0;
}

function fmtBRL(num) {
  const n = parseBRL(num);
  if (n <= 0) return '';
  return 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function priceToSpeech(num) {
  const n = parseBRL(num);
  if (n <= 0) return 'preço promocional';
  const reais = Math.floor(n);
  const cents = Math.round((n - reais) * 100);
  if (cents === 0) return `${reais} reais`;
  return `${reais} e ${cents}`;
}

function shortSpeechProduct(rawTitle) {
  const clean = stripEmoji(rawTitle)
    .replace(/\b(?:unissex|masculin[oa]|feminin[oa]|original|oficial|preto|branco|azul|vermelho|verde|rosa|cinza|bege)\b/gi, '')
    .replace(/\b\d+\s*(?:ml|g|kg|un|pcs|pçs|cm|mm|v|w)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return clean.split(/\s+/).slice(0, 4).join(' ') || 'esse produto';
}

function storePrepEm(store) {
  return /^(?:mercado\s*livre|aliexpress|carrefour|ponto|extra)/i.test(String(store || '').trim())
    ? `no ${store}`
    : `na ${store}`;
}

function fmtAssTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - whole) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function loadVideoAgentsState(statePath = DEFAULT_VIDEO_STATE_PATH) {
  const raw = readJsonSafeSync(statePath, null);
  if (raw && typeof raw === 'object' && raw.agents) return raw;
  const agents = {};
  for (const a of VIDEO_COMMERCIAL_AGENTS) {
    agents[a.id] = { name: a.name, focus: a.focus, runs: 0, lastStatus: 'STANDBY', lastDetail: 'Pronto', lastRunAt: null };
  }
  return { totalCommercials: 0, lastFrameworkId: null, lastVoice: null, agents };
}

function markVideoAgent(state, id, status, detail, nowIso) {
  if (!state.agents[id]) {
    const meta = VIDEO_COMMERCIAL_AGENTS.find((a) => a.id === id) || { name: id, focus: '' };
    state.agents[id] = { name: meta.name, focus: meta.focus, runs: 0, lastStatus: 'STANDBY', lastDetail: '', lastRunAt: null };
  }
  state.agents[id].runs = (state.agents[id].runs || 0) + 1;
  state.agents[id].lastStatus = status;
  state.agents[id].lastDetail = String(detail || '').slice(0, 140);
  state.agents[id].lastRunAt = nowIso;
}

/**
 * Agente V1: Diretor de Roteiro & Gancho AIDA (seleciona framework diferente do último usado).
 */
function buildCommercialScript(deal = {}, state = {}) {
  const store = sanitizePublicStoreName(deal.store);
  const curNum = parseBRL(deal.price);
  const oldNum = parseBRL(deal.oldPrice);
  const discPct =
    Number(deal.discountPercent) > 0
      ? Math.round(Number(deal.discountPercent))
      : (oldNum > curNum && curNum > 0 ? Math.round(((oldNum - curNum) / oldNum) * 100) : 0);
  const savingsNum = oldNum > curNum && curNum > 0 ? Number((oldNum - curNum).toFixed(2)) : 0;

  const pool = AD_FRAMEWORKS.filter((f) => f.id !== state.lastFrameworkId);
  const fw = pool[(state.totalCommercials || 0) % pool.length] || AD_FRAMEWORKS[0];

  const ctx = {
    spokenProduct: shortSpeechProduct(deal.title),
    store,
    storePrepEm: storePrepEm(store),
    curNum,
    oldNum,
    discPct,
    savingsNum,
    priceSpeech: priceToSpeech(curNum),
    oldSpeech: oldNum > curNum ? priceToSpeech(oldNum) : '',
    savingsSpeech: savingsNum >= 5 ? priceToSpeech(savingsNum) : ''
  };

  return {
    frameworkId: fw.id,
    voice: fw.voice,
    rate: fw.rate,
    pitch: fw.pitch,
    bannerHook: fw.bannerHook,
    scenes: fw.buildScenes(ctx),
    meta: ctx
  };
}

/**
 * Agente V2: Diretor de Locução Neural PT-BR (chama scripts/tts_commercial.py -> edge-tts com WordBoundary).
 */
async function synthesizeVoiceScenes(script, tmpDir, opts = {}) {
  if (typeof opts.ttsSynthesizer === 'function') {
    return opts.ttsSynthesizer(script, tmpDir);
  }
  if (!fs.existsSync(TTS_SCRIPT)) {
    return { ok: false, reason: 'tts_script_missing' };
  }
  const cfgPath = path.join(tmpDir, 'scenes_tts.json');
  fs.writeFileSync(cfgPath, JSON.stringify({
    voice: script.voice,
    rate: script.rate,
    pitch: script.pitch,
    scenes: script.scenes.map((s) => ({ id: s.id, speech: s.speech }))
  }, null, 2), 'utf8');

  const pyBins = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
  let lastErr = '';
  for (const py of pyBins) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await execFileAsync(py, [TTS_SCRIPT, cfgPath, tmpDir], { timeout: 45000 });
        const manifestPath = path.join(tmpDir, 'tts_manifest.json');
        if (fs.existsSync(manifestPath)) {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          return { ok: true, voice: manifest.voice || script.voice, scenes: manifest.scenes || [] };
        }
      } catch (e) {
        lastErr = String(e?.stderr || e?.message || 'py_err').slice(0, 100);
        if (attempt === 1) await new Promise((r) => setTimeout(r, 1200));
      }
    }
  }
  return { ok: false, reason: `tts_unavailable:${lastErr}` };
}

/**
 * Agente V3 (parte 1): Gera legendas cinéticas estilo CapCut/TikTok (.ass) sincronizadas palavra-a-palavra.
 */
function buildKineticAssSubtitles(timeline, assPath, W, H) {
  const fontSize = Math.round(W * 0.056);
  const marginBottom = Math.round(H * 0.145);
  const marginTop = Math.round(H * 0.085);
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: ViralBot,Trebuchet MS,${fontSize},&H0000EAFF,&H00FFFFFF,&H00100A05,&H96000000,-1,0,0,0,100,100,1,0,1,6,3,2,50,50,${marginBottom},1
Style: ViralTop,Trebuchet MS,${Math.round(fontSize * 0.92)},&H0000EAFF,&H00FFFFFF,&H00100A05,&H96000000,-1,0,0,0,100,100,1,0,1,6,3,8,50,50,${marginTop},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events = [];
  for (const sc of timeline) {
    const style = sc.subPosition === 'top' ? 'ViralTop' : 'ViralBot';
    const words = sc.words || [];
    if (words.length === 0) {
      events.push(
        `Dialogue: 0,${fmtAssTime(sc.startOffset)},${fmtAssTime(sc.startOffset + sc.duration)},${style},,0,0,0,,{\\fscx92\\fscy92\\t(0,100,\\fscx105\\fscy105)\\t(100,180,\\fscx100\\fscy100)}${sc.speech.toUpperCase()}`
      );
      continue;
    }
    const chunkSize = 3;
    for (let i = 0; i < words.length; i += chunkSize) {
      const slice = words.slice(i, i + chunkSize);
      const st = sc.startOffset + slice[0].start;
      const nextSt = words[i + chunkSize] ? (sc.startOffset + words[i + chunkSize].start) : (sc.startOffset + sc.duration - 0.05);
      const en = Math.max(st + 0.22, Math.min(nextSt, sc.startOffset + sc.duration));
      const chunkText = slice.map((w) => w.text.toUpperCase()).join(' ');
      events.push(
        `Dialogue: 0,${fmtAssTime(st)},${fmtAssTime(en)},${style},,0,0,0,,{\\fscx90\\fscy90\\t(0,90,\\fscx106\\fscy106)\\t(90,165,\\fscx100\\fscy100)}${chunkText}`
      );
    }
  }
  fs.writeFileSync(assPath, header + events.join('\n') + '\n', 'utf8');
  return assPath;
}

async function detectCornerStudioBg(buf) {
  try {
    const { data, info } = await sharp(buf, { failOn: 'none', sequentialRead: true })
      .rotate().flatten({ background: '#ffffff' }).resize(24, 24, { fit: 'fill' }).removeAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width, h = info.height;
    const coords = [
      [0, 0], [1, 0], [0, 1], [1, 1],
      [w - 1, 0], [w - 2, 0], [w - 1, 1], [w - 2, 1],
      [0, h - 1], [1, h - 1], [0, h - 2], [1, h - 2],
      [w - 1, h - 1], [w - 2, h - 1], [w - 1, h - 2], [w - 2, h - 2]
    ];
    const top = coords.map(([x, y]) => {
      const i = (y * w + x) * 3;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      return { r, g, b, luma: 0.299 * r + 0.587 * g + 0.114 * b };
    }).sort((a, b) => b.luma - a.luma).slice(0, 10);
    const r = Math.round(top.reduce((s, p) => s + p.r, 0) / top.length);
    const g = Math.round(top.reduce((s, p) => s + p.g, 0) / top.length);
    const b = Math.round(top.reduce((s, p) => s + p.b, 0) / top.length);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxDiff = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
    return { isLightStudio: luma >= 225 && maxDiff <= 16, r, g, b, luma: Math.round(luma) };
  } catch (_) {
    return { isLightStudio: true, r: 255, g: 255, b: 255, luma: 255 };
  }
}

async function fetchCleanProduct(imageUrl, opts = {}) {
  if (Buffer.isBuffer(opts.productBuffer)) return opts.productBuffer;
  if (!imageUrl) return null;
  const hd = upgradeToHdImage(imageUrl) || imageUrl;
  const urls = hd && hd !== imageUrl ? [hd, imageUrl] : [imageUrl];
  const httpClient = opts.httpClient || axios;
  for (const u of urls) {
    try {
      if (!opts.httpClient && !(await isSafePublicUrlAsync(u))) continue;
      const res = await httpClient.get(u, {
        responseType: 'arraybuffer',
        timeout: 10000,
        maxContentLength: 10 * 1024 * 1024,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36' },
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

async function renderCommercialSceneFrames(deal, script, productBuf, tmpDir, W, H, opts = {}) {
  const theme = resolveStoreTheme(deal.store);
  const titleLines = wrapLines(deal.title || 'Achado Verificado', 27, 2);
  const priceText = fmtBRL(script.meta.curNum) || stripEmoji(deal.price || 'EM OFERTA');
  const oldText = script.meta.oldNum > script.meta.curNum ? fmtBRL(script.meta.oldNum) : '';
  const savingsText = script.meta.savingsNum >= 5 ? fmtBRL(script.meta.savingsNum) : '';
  const discPct = script.meta.discPct;
  const siteDisplay = stripEmoji(opts.siteDisplay || 'PRECOSMART.PAGES.DEV').toUpperCase();
  const fontFam = 'Trebuchet MS, sans-serif';
  const sc = W / 720; // escala proporcional 720×1280 ou 1080×1920

  const logoPath = opts.logoBadgePath || DEFAULT_LOGO_BADGE_PATH;
  const hasLogo = fs.existsSync(logoPath);
  const smallLogo = hasLogo ? await sharp(logoPath).resize(Math.round(88 * sc), Math.round(88 * sc)).png().toBuffer() : null;
  const bigLogo = hasLogo ? await sharp(logoPath).resize(Math.round(182 * sc), Math.round(182 * sc)).png().toBuffer() : null;

  const edge = await detectCornerStudioBg(productBuf);
  const makeStage = async (scaleF, yShift) => {
    if (edge.isLightStudio) {
      const bg = {
        r: edge.luma >= 247 ? 255 : edge.r,
        g: edge.luma >= 247 ? 255 : edge.g,
        b: edge.luma >= 247 ? 255 : edge.b
      };
      let prod = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
        .rotate().flatten({ background: bg }).resize(Math.round(800 * sc), Math.round(800 * sc), { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 93 }).toBuffer();
      try {
        const tr = await sharp(prod).trim({ threshold: 14 }).toBuffer();
        const tm = await sharp(tr).metadata();
        if (tm.width >= 100 && tm.height >= 100) prod = tr;
      } catch (_) {}
      const boxW = Math.round(640 * scaleF * sc);
      const boxH = Math.round(700 * scaleF * sc);
      const sized = await sharp(prod).resize(boxW, boxH, { fit: 'inside' }).sharpen({ sigma: 0.65 }).toBuffer();
      const sm = await sharp(sized).metadata();
      const left = Math.max(0, Math.round((W - (sm.width || boxW)) / 2));
      const top = Math.max(Math.round(135 * sc), Math.round((H - Math.round(300 * sc) - (sm.height || boxH)) / 2) + Math.round((75 + yShift) * sc));
      return sharp({ create: { width: W, height: H, channels: 3, background: bg } }).composite([{ input: sized, top, left }]).png().toBuffer();
    }
    const bg = await sharp(productBuf, { failOn: 'none', sequentialRead: true })
      .rotate().resize(W, H, { fit: 'cover' }).blur(26).modulate({ brightness: 0.72 }).jpeg({ quality: 86 }).toBuffer();
    const boxW = Math.round(650 * scaleF * sc);
    const boxH = Math.round(720 * scaleF * sc);
    const fg = await sharp(productBuf, { failOn: 'none', sequentialRead: true }).rotate().resize(boxW, boxH, { fit: 'inside' }).sharpen({ sigma: 0.65 }).toBuffer();
    const fm = await sharp(fg).metadata();
    const left = Math.max(0, Math.round((W - (fm.width || boxW)) / 2));
    const top = Math.max(Math.round(130 * sc), Math.round((H - Math.round(300 * sc) - (fm.height || boxH)) / 2) + Math.round((75 + yShift) * sc));
    return sharp(bg).composite([{ input: fg, top, left }]).png().toBuffer();
  };

  // CENA 1: Gancho visual limpo estilo Creatina + Logo Oficial + Selo -% OFF + Faixa de alerta no topo (deixa espaço inferior para legendas CapCut!)
  const f1 = path.join(tmpDir, 'sc1_hook.png');
  const stage1 = await makeStage(0.98, 10);
  const svg1 = Buffer.from(`<svg viewBox="0 0 720 1280" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="offG" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#FF5A00"/><stop offset="100%" stop-color="#DC2626"/></linearGradient>
      <linearGradient id="brandG" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#9333EA"/><stop offset="50%" stop-color="#EC4899"/><stop offset="100%" stop-color="#FF7A00"/></linearGradient>
    </defs>
    ${hasLogo ? `<circle cx="88" cy="126" r="46" fill="#000000" fill-opacity="0.22"/>` : ''}
    ${discPct >= 10 ? `
      <rect x="502" y="98" width="172" height="56" rx="28" fill="url(#offG)" stroke="#FFFFFF" stroke-width="2.5"/>
      <text x="588" y="135" text-anchor="middle" font-family="${fontFam}" font-size="28" font-weight="700" fill="#FFFFFF">-${discPct}% OFF</text>
    ` : ''}
    <rect x="96" y="192" width="528" height="60" rx="30" fill="#070C18" fill-opacity="0.90" stroke="url(#brandG)" stroke-width="3"/>
    <text x="360" y="231" text-anchor="middle" font-family="${fontFam}" font-size="26" font-weight="700" fill="#FFFFFF" letter-spacing="1.2">${escXml(script.bannerHook)}</text>
  </svg>`);
  const l1 = [{ input: svg1, top: 0, left: 0 }];
  if (smallLogo) l1.push({ input: smallLogo, top: Math.round(80 * sc), left: Math.round(44 * sc) });
  await sharp(stage1).composite(l1).png({ compressionLevel: 6 }).toFile(f1);

  // CENA 2: Prova de preço DE -> POR + Loja oficial (posicionado no meio-baixo deixando espaço seguro para legendas CapCut!)
  const f2 = path.join(tmpDir, 'sc2_price.png');
  const stage2 = await makeStage(0.92, -85);
  const svg2 = Buffer.from(`<svg viewBox="0 0 720 1280" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="offG2" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#FF5A00"/><stop offset="100%" stop-color="#DC2626"/></linearGradient>
      <linearGradient id="pBg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#070C18" stop-opacity="0.95"/><stop offset="100%" stop-color="#111C33" stop-opacity="0.97"/></linearGradient>
    </defs>
    ${hasLogo ? `<circle cx="88" cy="126" r="46" fill="#000000" fill-opacity="0.22"/>` : ''}
    ${discPct >= 10 ? `
      <rect x="502" y="98" width="172" height="56" rx="28" fill="url(#offG2)" stroke="#FFFFFF" stroke-width="2.5"/>
      <text x="588" y="135" text-anchor="middle" font-family="${fontFam}" font-size="28" font-weight="700" fill="#FFFFFF">-${discPct}% OFF</text>
    ` : ''}
    <rect x="46" y="700" width="628" height="310" rx="34" fill="url(#pBg)" stroke="${theme.accent}" stroke-width="3.5"/>
    <rect x="195" y="720" width="330" height="38" rx="19" fill="${theme.accent}"/>
    <text x="360" y="746" text-anchor="middle" font-family="${fontFam}" font-size="19" font-weight="700" fill="${theme.pillText}" letter-spacing="1">${escXml(theme.label)}</text>
    <text x="360" y="796" text-anchor="middle" font-family="${fontFam}" font-size="27" font-weight="700" fill="#FFFFFF">${escXml(titleLines[0])}</text>
    ${titleLines[1] ? `<text x="360" y="828" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#CBD5E1">${escXml(titleLines[1])}</text>` : ''}
    ${oldText ? `<text x="360" y="868" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#94A3B8" text-decoration="line-through">DE ${escXml(oldText)}</text>` : ''}
    <text x="360" y="938" text-anchor="middle" font-family="${fontFam}" font-size="68" font-weight="700" fill="${theme.priceColor}">${escXml(priceText)}</text>
    ${savingsText
      ? `<text x="360" y="982" text-anchor="middle" font-family="${fontFam}" font-size="23" font-weight="700" fill="#34D399">ECONOMIZE ${escXml(savingsText)} HOJE</text>`
      : `<text x="360" y="982" text-anchor="middle" font-family="${fontFam}" font-size="20" font-weight="700" fill="#CBD5E1">OFERTA VERIFICADA NA LOJA OFICIAL</text>`}
  </svg>`);
  const l2 = [{ input: svg2, top: 0, left: 0 }];
  if (smallLogo) l2.push({ input: smallLogo, top: Math.round(80 * sc), left: Math.round(44 * sc) });
  await sharp(stage2).composite(l2).png({ compressionLevel: 6 }).toFile(f2);

  // CENA 3: Fechamento oficial PreçoSmart convertendo para Link na Bio + Grupo VIP WhatsApp (legendas vão no topo!)
  const f3 = path.join(tmpDir, 'sc3_cta.png');
  const backdropPath = opts.backdropPath || DEFAULT_BACKDROP_PATH;
  const base3 = fs.existsSync(backdropPath)
    ? sharp(backdropPath).resize(W, H, { fit: 'cover' })
    : sharp({ create: { width: W, height: H, channels: 3, background: { r: 7, g: 12, b: 25 } } });
  const svg3 = Buffer.from(`<svg viewBox="0 0 720 1280" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="ctaG" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#9333EA"/><stop offset="50%" stop-color="#EC4899"/><stop offset="100%" stop-color="#FF7A00"/></linearGradient>
      <linearGradient id="vipG" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#10B981"/><stop offset="100%" stop-color="#059669"/></linearGradient>
    </defs>
    <rect x="34" y="250" width="652" height="840" rx="40" fill="#070C18" fill-opacity="0.76" stroke="url(#ctaG)" stroke-width="3.5"/>
    <text x="360" y="548" text-anchor="middle" font-family="${fontFam}" font-size="48" font-weight="700" fill="#FFFFFF" letter-spacing="2">PREÇOSMART</text>
    <text x="360" y="592" text-anchor="middle" font-family="${fontFam}" font-size="25" font-weight="700" fill="#F472B6">@precos.smart</text>
    <text x="360" y="672" text-anchor="middle" font-family="${fontFam}" font-size="32" font-weight="700" fill="#FFFFFF">GARANTA ANTES DE ACABAR!</text>
    <rect x="86" y="722" width="548" height="84" rx="42" fill="url(#ctaG)"/>
    <text x="360" y="774" text-anchor="middle" font-family="${fontFam}" font-size="28" font-weight="700" fill="#FFFFFF">LINK DIRETO NA BIO</text>
    <rect x="86" y="832" width="548" height="84" rx="42" fill="url(#vipG)"/>
    <text x="360" y="884" text-anchor="middle" font-family="${fontFam}" font-size="26" font-weight="700" fill="#FFFFFF">GRUPO VIP GRÁTIS NO WHATSAPP</text>
    <text x="360" y="978" text-anchor="middle" font-family="${fontFam}" font-size="24" font-weight="700" fill="#CBD5E1">${escXml(siteDisplay)}</text>
    <text x="360" y="1028" text-anchor="middle" font-family="${fontFam}" font-size="18" font-weight="400" fill="#94A3B8">Divulgação como afiliado oficial • Siga para mais achados</text>
  </svg>`);
  const l3 = [{ input: svg3, top: 0, left: 0 }];
  if (bigLogo) l3.push({ input: bigLogo, top: Math.round(306 * sc), left: Math.round((W - Math.round(182 * sc)) / 2) });
  await base3.composite(l3).png({ compressionLevel: 6 }).toFile(f3);

  return { sc1_hook: f1, sc2_price: f2, sc3_cta: f3, hasLogo };
}

async function probeMedia(filePath) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration,size:stream=codec_name,codec_type,width,height',
    '-of', 'json',
    filePath
  ]);
  return JSON.parse(stdout);
}

/**
 * Inspeciona boxes MP4 de topo para confirmar exigências da Meta Reels API:
 *  - moov antes de mdat (+faststart)
 *  - ausência total de edit list (atom 'elst') dentro do moov (-use_editlist 0)
 */
function inspectMp4ContainerMetaCompliance(mp4Path) {
  try {
    const buf = fs.readFileSync(mp4Path);
    let offset = 0;
    let moovOffset = -1;
    let mdatOffset = -1;
    let hasEditList = false;

    while (offset + 8 <= buf.length) {
      let size = buf.readUInt32BE(offset);
      const type = buf.slice(offset + 4, offset + 8).toString('ascii');
      let headerLen = 8;
      if (size === 1 && offset + 16 <= buf.length) {
        size = Number(buf.readBigUInt64BE(offset + 8));
        headerLen = 16;
      } else if (size === 0) {
        size = buf.length - offset;
      }
      if (size < headerLen || offset + size > buf.length) break;

      if (type === 'moov') {
        moovOffset = offset;
        const moovSlice = buf.slice(offset, offset + size);
        hasEditList = moovSlice.includes(Buffer.from('elst', 'ascii'));
      } else if (type === 'mdat' && mdatOffset < 0) {
        mdatOffset = offset;
      }
      offset += size;
    }

    return {
      faststart: moovOffset >= 0 && mdatOffset >= 0 && moovOffset < mdatOffset,
      hasEditList,
      moovOffset,
      mdatOffset
    };
  } catch (_) {
    return { faststart: false, hasEditList: true, moovOffset: -1, mdatOffset: -1 };
  }
}

/**
 * Agente V5: Auditor Broadcast Pré-Publicação (valida ffprobe vídeo 9:16 + áudio real + duração + logo + MP4 sem elst).
 */
async function auditCommercialVideo(mp4Path, { hasLogo, hasVoice }) {
  const issues = [];
  if (!fs.existsSync(mp4Path)) return { ok: false, issues: ['arquivo_mp4_ausente'] };
  const stats = fs.statSync(mp4Path);
  if (stats.size < 120000) issues.push(`arquivo_muito_pequeno_${stats.size}b`);
  if (stats.size > 50 * 1024 * 1024) issues.push('arquivo_acima_50mb');

  let info;
  try {
    info = await probeMedia(mp4Path);
  } catch (e) {
    return { ok: false, issues: [`ffprobe_falhou:${e.message.slice(0, 60)}`] };
  }

  const vStream = (info.streams || []).find((s) => s.codec_type === 'video');
  const aStream = (info.streams || []).find((s) => s.codec_type === 'audio');
  const dur = parseFloat(info.format?.duration || '0') || 0;

  if (!vStream || vStream.codec_name !== 'h264') issues.push(`codec_video_invalido_${vStream?.codec_name || 'none'}`);
  if (!vStream || vStream.width < 540 || vStream.height <= vStream.width) {
    issues.push(`resolucao_nao_vertical_${vStream?.width}x${vStream?.height}`);
  }
  if (!aStream || aStream.codec_name !== 'aac') issues.push(`codec_audio_invalido_${aStream?.codec_name || 'none'}`);
  if (dur < 5.5 || dur > 30) issues.push(`duracao_fora_faixa_${dur.toFixed(1)}s`);
  if (!hasLogo) issues.push('sem_logo_oficial_precosmart');

  const container = inspectMp4ContainerMetaCompliance(mp4Path);
  if (!container.faststart) issues.push('mp4_sem_faststart_moov_na_frente');
  if (container.hasEditList) issues.push('mp4_com_elst_editlist_proibido_meta');

  return {
    ok: issues.length === 0,
    issues,
    durationSec: Number(dur.toFixed(2)),
    bytes: stats.size,
    width: vStream?.width || 0,
    height: vStream?.height || 0,
    hasVoice,
    faststart: container.faststart,
    hasEditList: container.hasEditList
  };
}

/**
 * Orquestra os 5 Agentes Especializados em Vídeo Comercial para criar um Reel profissional persuasivo.
 */
async function produceCommercialReel(deal = {}, opts = {}) {
  const now = opts.now || new Date();
  const nowIso = now.toISOString();
  const statePath = opts.statePath || DEFAULT_VIDEO_STATE_PATH;
  const state = loadVideoAgentsState(statePath);

  const isLowRamLinux = process.platform === 'linux';
  // 720×1280 (HD 9:16 nativo Reels) mantém nitidez máxima abaixo de ~1.4 MB (zero erro 413 nos CDNs gratuitos e download instantâneo na Meta)
  const W = opts.width || 720;
  const H = opts.height || 1280;
  const fps = opts.fps || (isLowRamLinux ? 24 : 30);

  // V1: Diretor de Roteiro & Gancho AIDA
  const script = buildCommercialScript(deal, state);
  markVideoAgent(
    state,
    'V1_script_hook_director',
    'OK',
    `Framework ${script.frameworkId} • ${script.scenes.length} cenas AIDA (${script.voice})`,
    nowIso
  );

  // Baixa e valida foto real do produto (zero placeholder)
  const productBuf = await fetchCleanProduct(deal.imageUrl, opts);
  if (!productBuf) {
    markVideoAgent(state, 'V3_motion_kinetic_artist', 'ERRO_IMG', 'Foto real indisponível ou bloqueada por anti-placeholder', nowIso);
    writeJsonAtomicSync(statePath, state, 2);
    return { ok: false, reason: 'product_image_unavailable' };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-vid-agents-'));
  const outMp4 = opts.outputPath || path.join(tmpDir, `precosmart_commercial_${Date.now()}.mp4`);

  try {
    // V2: Diretor de Locução Neural PT-BR & Áudio
    const ttsRes = await synthesizeVoiceScenes(script, tmpDir, opts);
    const hasVoice = Boolean(ttsRes.ok && Array.isArray(ttsRes.scenes) && ttsRes.scenes.length === script.scenes.length);
    if (hasVoice) {
      markVideoAgent(state, 'V2_voice_sound_director', 'OK', `Narração neural PT-BR (${ttsRes.voice}) + trilha comercial 124 BPM`, nowIso);
    } else {
      markVideoAgent(state, 'V2_voice_sound_director', 'FALLBACK_BGM', `Sem Python edge-tts (${String(ttsRes.reason || '').slice(0, 45)}); usando trilha comercial + legendas`, nowIso);
    }

    // V3: Motion Designer 30fps & Legendas Cinéticas CapCut
    const frames = await renderCommercialSceneFrames(deal, script, productBuf, tmpDir, W, H, opts);
    const ttsMap = new Map((ttsRes.scenes || []).map((s) => [s.id, s]));
    const fadeDur = 0.35;
    const timeline = [];
    let cursor = 0;

    for (let i = 0; i < script.scenes.length; i++) {
      const sc = script.scenes[i];
      const tts = ttsMap.get(sc.id);
      let rawDur = i === 0 ? 2.6 : (i === 1 ? 3.5 : 3.2);
      if (hasVoice && tts?.audioPath && fs.existsSync(tts.audioPath)) {
        try {
          const p = await probeMedia(tts.audioPath);
          rawDur = Math.max(1.5, parseFloat(p.format?.duration || '2.8') || 2.8);
        } catch (_) {}
      }
      const padTail = i === script.scenes.length - 1 ? 0.9 : 0.4;
      const duration = Number((rawDur + padTail).toFixed(2));
      const startOffset = i === 0 ? 0 : Number((cursor - fadeDur).toFixed(2));
      timeline.push({
        ...sc,
        imgPath: frames[sc.id],
        audioPath: hasVoice ? tts?.audioPath : null,
        words: hasVoice ? (tts?.words || []) : [],
        duration,
        startOffset
      });
      cursor = Number((startOffset + duration).toFixed(2));
    }
    const totalDuration = cursor;

    const assPath = path.join(tmpDir, 'viral_captions.ass');
    buildKineticAssSubtitles(timeline, assPath, W, H);
    markVideoAgent(
      state,
      'V3_motion_kinetic_artist',
      'OK',
      `3 cenas ${W}x${H}@${fps}fps + zoompan/shake + legendas CapCut (.ass) + logo oficial`,
      nowIso
    );

    // V4: Engenheiro de Render GPU (GTX 1660 SUPER NVENC no Windows / libx264 ultrafast no Linux)
    if (opts.outputPath) fs.mkdirSync(path.dirname(outMp4), { recursive: true });
    const inputs = [];
    const vFilters = [];
    const aFilters = [];

    for (let i = 0; i < timeline.length; i++) {
      const sc = timeline[i];
      inputs.push('-i', sc.imgPath);
      const totalFrames = Math.max(24, Math.round(sc.duration * fps));
      if (isLowRamLinux) {
        // Movimento suave econômico em 0.25 vCPU (sem estourar 308 MiB)
        vFilters.push(`[${i}:v]loop=loop=${totalFrames}:size=1:start=0,fps=${fps},format=yuv420p,setsar=1,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`);
      } else {
        const upW = Math.round(W * 1.09);
        const upH = Math.round(H * 1.09);
        let zp;
        if (sc.motion === 'shock') {
          zp = `scale=${upW}:${upH},zoompan=z='min(1.0+0.0022*on,1.08)':x='iw/2-(iw/zoom/2)+if(lt(on,16),12*sin(on*2.4),0)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${W}x${H}:fps=${fps}`;
        } else if (sc.motion === 'zoom_out') {
          zp = `scale=${upW}:${upH},zoompan=z='max(1.07-0.0008*on,1.0)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${W}x${H}:fps=${fps}`;
        } else {
          zp = `scale=${upW}:${upH},zoompan=z='min(1.0+0.0008*on,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${W}x${H}:fps=${fps}`;
        }
        vFilters.push(`[${i}:v]${zp},format=yuv420p,setsar=1,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`);
      }
    }

    const transitions = ['wipeleft', 'slideleft'];
    let prevV = 'v0';
    for (let i = 1; i < timeline.length; i++) {
      const nextV = `xf${i}`;
      vFilters.push(`[${prevV}][v${i}]xfade=transition=${transitions[(i - 1) % transitions.length]}:duration=${fadeDur}:offset=${timeline[i].startOffset}[${nextV}]`);
      prevV = nextV;
    }

    // Aplica legendas dinâmicas .ass (se libass estiver disponível no FFmpeg)
    const assEscaped = assPath.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '$1\\:');
    const buildFilterWithSub = (useAss) => {
      const vf = [...vFilters];
      if (useAss) vf.push(`[${prevV}]ass='${assEscaped}'[vfinal]`);
      else vf.push(`[${prevV}]format=yuv420p[vfinal]`);
      return [...vf, ...aFilters].join(';');
    };

    // Mixagem de áudio: voz neural PT-BR sincronizada + trilha comercial alegre ducked em -17dB
    const bgmExpr =
      '0.052*(sin(2*PI*261.63*t)+0.52*sin(2*PI*329.63*t)+0.42*sin(2*PI*392.00*t))*(0.45+0.55*pow(sin(PI*2.06*t),2))' +
      '+0.070*sin(2*PI*130.81*t)*exp(-7*mod(t,0.484))' +
      '+0.028*sin(2*PI*523.25*t)*exp(-12*mod(t+0.242,0.484))';

    if (hasVoice) {
      const vLabels = [];
      for (let i = 0; i < timeline.length; i++) {
        inputs.push('-i', timeline[i].audioPath);
        const idx = timeline.length + i;
        const delayMs = Math.round(timeline[i].startOffset * 1000);
        aFilters.push(`[${idx}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=1.42[va${i}]`);
        vLabels.push(`[va${i}]`);
      }
      aFilters.push(`${vLabels.join('')}amix=inputs=${timeline.length}:duration=longest:dropout_transition=0:normalize=0[voice_mix]`);
      const bgmIdx = timeline.length * 2;
      inputs.push('-f', 'lavfi', '-t', String(totalDuration), '-i', `aevalsrc='${bgmExpr}':s=48000:c=stereo`);
      aFilters.push(`[${bgmIdx}:a]afade=t=in:st=0:d=0.35,afade=t=out:st=${Math.max(0.5, totalDuration - 0.8).toFixed(2)}:d=0.8[bgm]`);
      aFilters.push(`[voice_mix][bgm]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[afinal]`);
    } else {
      const bgmIdx = timeline.length;
      inputs.push('-f', 'lavfi', '-t', String(totalDuration), '-i', `aevalsrc='${bgmExpr}':s=48000:c=stereo`);
      aFilters.push(`[${bgmIdx}:a]volume=1.5,afade=t=in:st=0:d=0.35,afade=t=out:st=${Math.max(0.5, totalDuration - 0.8).toFixed(2)}:d=0.8,alimiter=limit=0.92[afinal]`);
    }

    // Especificação estrita Meta Instagram Reels API:
    // H.264 4:2:0 closed GOP (-bf 0 +cgop), AAC 128k 48kHz stereo, +faststart (moov na frente) e ZERO edit list (-use_editlist 0)
    const tailArgs = [
      '-pix_fmt', 'yuv420p',
      '-r', String(fps),
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-ac', '2',
      '-t', String(totalDuration),
      '-use_editlist', '0',
      '-movflags', '+faststart',
      outMp4
    ];
    const preferNvenc = Boolean(opts.useNvenc && !isLowRamLinux);
    let encoder = preferNvenc ? 'h264_nvenc' : 'libx264';
    let subtitlesBurned = true;

    const runEncode = async (useNvenc, useAss) => {
      const fc = buildFilterWithSub(useAss);
      const baseArgs = ['-y', ...inputs, '-filter_complex', fc, '-map', '[vfinal]', '-map', '[afinal]'];
      const gop = String(fps * 2);
      const vCodecArgs = useNvenc
        ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-rc', 'vbr', '-cq', '26', '-b:v', '1200k', '-maxrate', '1800k', '-bufsize', '2400k', '-profile:v', 'main', '-bf', '0', '-flags', '+cgop', '-g', gop]
        : ['-c:v', 'libx264', '-preset', isLowRamLinux ? 'ultrafast' : 'fast', '-profile:v', 'main', '-level', '3.1', '-crf', '24', '-bf', '0', '-sc_threshold', '0', '-flags', '+cgop', '-maxrate', '1800k', '-bufsize', '2600k', '-g', gop, '-keyint_min', gop, '-threads', isLowRamLinux ? '1' : '0'];
      await execFileAsync('ffmpeg', [...baseArgs, ...vCodecArgs, ...tailArgs], { timeout: opts.ffmpegTimeoutMs || 90000 });
    };

    try {
      await runEncode(preferNvenc, true);
    } catch (_) {
      encoder = 'libx264';
      try {
        await runEncode(false, true);
      } catch (__) {
        subtitlesBurned = false;
        await runEncode(false, false);
      }
    }

    // V5: Auditor Broadcast Pré-Publicação
    const qa = await auditCommercialVideo(outMp4, { hasLogo: frames.hasLogo, hasVoice });
    if (!qa.ok) {
      markVideoAgent(state, 'V5_video_qa_auditor', 'BLOQUEADO', `Reprovado: ${qa.issues.join(', ')}`, nowIso);
      writeJsonAtomicSync(statePath, state, 2);
      return { ok: false, reason: `video_qa_blocked:${qa.issues.join(',')}` };
    }

    const videoBuffer = fs.readFileSync(outMp4);
    let uploadedUrl = '';
    let host = 'local_only';
    if (opts.upload !== false) {
      const uploader = opts.reelUploader || uploadReelToPublicHttps;
      const up = await uploader(videoBuffer, { httpClient: opts.httpClient });
      if (up.ok && up.url) {
        uploadedUrl = up.url;
        host = up.host;
      } else {
        markVideoAgent(state, 'V4_render_distribution_engineer', 'ERRO_CDN', `Render OK (${encoder}), mas upload MP4 falhou: ${up.reason}`, nowIso);
        writeJsonAtomicSync(statePath, state, 2);
        return { ok: false, reason: `video_cdn_failed:${up.reason}`, localFile: opts.outputPath ? outMp4 : null };
      }
    }

    markVideoAgent(
      state,
      'V4_render_distribution_engineer',
      'OK',
      `${encoder} ${qa.width}x${qa.height} (${Math.round(qa.bytes / 1024)} KB • ${qa.durationSec}s -> ${host})`,
      nowIso
    );
    markVideoAgent(
      state,
      'V5_video_qa_auditor',
      'OK',
      `8/8 travas broadcast+Meta aprovadas (sem elst, faststart, voz=${hasVoice ? 'PT-BR Neural' : 'BGM'}, legendas=${subtitlesBurned ? 'CapCut' : 'overlay'})`,
      nowIso
    );

    state.totalCommercials = (state.totalCommercials || 0) + 1;
    state.lastFrameworkId = script.frameworkId;
    state.lastVoice = hasVoice ? (ttsRes.voice || script.voice) : 'bgm_only';
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    writeJsonAtomicSync(statePath, state, 2);

    return {
      ok: true,
      buffer: videoBuffer,
      videoUrl: uploadedUrl,
      host,
      encoder,
      hasVoice,
      voice: state.lastVoice,
      subtitlesBurned,
      frameworkId: script.frameworkId,
      durationSec: qa.durationSec,
      bytes: qa.bytes,
      width: qa.width,
      height: qa.height,
      discPct: script.meta.discPct,
      officialLogoApplied: frames.hasLogo,
      outputPath: opts.outputPath ? outMp4 : null
    };
  } catch (err) {
    return { ok: false, reason: `commercial_pipeline_err:${String(err?.stderr || err?.message || 'err').slice(-180)}` };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

function buildVideoAgentsStatusReport(statePath = DEFAULT_VIDEO_STATE_PATH) {
  const st = loadVideoAgentsState(statePath);
  const lines = [
    `🎬 *5 AGENTES ESPECIALIZADOS EM VÍDEO COMERCIAL — PREÇOSMART*`,
    `🎞️ Comerciais produzidos: *${st.totalCommercials || 0}* • Última voz: \`${st.lastVoice || 'aguardando'}\` • Último roteiro: \`${st.lastFrameworkId || '-'}\``,
    ``
  ];
  for (const meta of VIDEO_COMMERCIAL_AGENTS) {
    const a = st.agents?.[meta.id] || { lastStatus: 'STANDBY', lastDetail: meta.focus };
    lines.push(`• *${meta.id.slice(0, 2)}. ${meta.name}* [${a.lastStatus}] — ${a.lastDetail}`);
  }
  return lines.join('\n');
}

module.exports = {
  VIDEO_COMMERCIAL_AGENTS,
  AD_FRAMEWORKS,
  DEFAULT_VIDEO_STATE_PATH,
  loadVideoAgentsState,
  buildCommercialScript,
  buildKineticAssSubtitles,
  inspectMp4ContainerMetaCompliance,
  auditCommercialVideo,
  produceCommercialReel,
  buildVideoAgentsStatusReport
};
