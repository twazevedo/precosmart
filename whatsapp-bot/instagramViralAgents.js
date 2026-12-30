/**
 * @file instagramViralAgents.js — Esquadrão de 10 Agentes Especializados em Crescimento Viral no Instagram
 * @description Orquestra 10 agentes autônomos dedicados ao crescimento orgânico do @precos.smart
 * (100% ocultos da vitrine pública, sem conflito com o bot do WhatsApp, seguindo o Protocolo Global):
 *   01. viral_radar           — Radar de Virais & Tendências (coleta multi-loja e pontuação de demanda viral)
 *   02. price_drop_hunter     — Caçador de Preço Bug & Quedas Reais (% OFF + economia real em R$)
 *   03. viral_hook_strategist — Estrategista de Ganchos Virais (anti-repetição + 20–30% inéditos)
 *   04. visual_card_studio    — Diretor de Arte & Card Studio 4:5 (JPEG 1080×1350 com DE->POR e selo OFF)
 *   05. reels_viral_creator   — Criador de Reels Virais 7–10s (usa NVENC/FFmpeg quando disponível)
 *   06. retention_copywriter  — Copywriter de Retenção & Salvamentos (copy natural, zero jargão técnico)
 *   07. ig_seo_hashtags       — Engenheiro de Hashtags & SEO Instagram (tags de nicho para não seguidores)
 *   08. timing_cadence_agent  — Otimizador de Horários & Cadência (3/dia BRT + anti-spam + cooldown)
 *   09. resilient_publisher   — Publicador Blindado & CDN HTTPS (upload HTTPS + fallback + retry 1x)
 *   10. viral_learning_analyst — Analista de Viralização & Auto-Aprendizado (memória + relatório /instagentes)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { readJsonSafeSync, writeJsonAtomicSync } = require('./atomicFile');
const {
  loadLearningMemory,
  isInstagramRateLimited,
  selectNextInstagramMethod,
  buildOrganicCaptionWithMethod,
  sanitizePublicStoreName,
  recordExecutionSuccess,
  recordTechnicalFailure
} = require('./instagramLearningEngine');
const {
  renderInstagramPromoCard,
  uploadCardToPublicHttps,
  PLACEHOLDER_URL_RX
} = require('./instagramCardRenderer');
const {
  uploadReelToPublicHttps
} = require('./instagramReelsGenerator');
const {
  produceCommercialReel
} = require('./videoCommercialAgents');
const {
  runFacebookGrowthAgents
} = require('./facebookGrowthAgents');

const DEFAULT_AGENTS_STATE_PATH = path.join(__dirname, 'data', 'instagram_viral_agents_state.json');

const INSTAGRAM_VIRAL_AGENTS = [
  { id: '01_viral_radar',           name: 'Radar de Virais & Tendências',        focus: 'Detecta produtos com alta busca e velocidade viral multi-loja' },
  { id: '02_price_drop_hunter',     name: 'Caçador de Preço Bug & Quedas Reais', focus: 'Ranqueia quedas reais (% OFF e economia em R$) sem metade do dobro' },
  { id: '03_viral_hook_strategist', name: 'Estrategista de Ganchos Virais',      focus: 'Seleciona ângulo orgânico anti-repetição e 20–30% testes inéditos' },
  { id: '04_visual_card_studio',    name: 'Diretor de Arte & Foto Limpa 4:5',    focus: 'Padroniza foto grande do produto estilo Creatina (800×1000) + logo oficial PreçoSmart + selo -% OFF discreto' },
  { id: '05_reels_viral_creator',   name: 'Criador de Reels Virais 7–10s',       focus: 'Prepara Reels vertical 1080×1920 acelerado (NVENC/FFmpeg quando ativo)' },
  { id: '06_retention_copywriter',  name: 'Copywriter de Retenção & Salvamentos',focus: 'Gera legenda humana, zero termos técnicos e transparência afiliado' },
  { id: '07_ig_seo_hashtags',       name: 'Engenheiro de Hashtags & SEO IG',     focus: 'Monta cluster de nicho/produto para destravar alcance de não seguidores' },
  { id: '08_timing_cadence_agent',  name: 'Otimizador de Horários & Cadência',   focus: 'Controla janelas 10h30/15h30/20h30 BRT, fila limpa e pausa 429' },
  { id: '09_resilient_publisher',   name: 'Publicador Blindado & CDN HTTPS',     focus: 'Sobe card JPEG em HTTPS, valida HEAD 200 e dispara webhook com fallback' },
  { id: '10_viral_learning_analyst',name: 'Analista de Viralização & Memória',   focus: 'Audita aprendizados, quarentena automática e evolução por ciclo' },
  { id: '11_visual_qa_inspector',   name: 'Inspetor Visual Anti-Placeholder',    focus: 'Bloqueia fotos genéricas/logos ("Picture coming soon"), baixa entropia e miniaturas antes de gerar o card' },
  { id: '12_prepublish_quality_gate',name: 'Auditor Pré-Publicação Zero-Edição', focus: 'Valida 7 travas finais (Card 4:5, legenda limpa, preço real, #publi #afiliado, zero erros) antes do Make' }
];

// Palavras-chave com histórico comprovado de alto alcance/salvamento no Instagram Brasil
const VIRAL_TREND_PATTERNS = [
  { rx: /\b(creatina|whey|pr[eé][- ]?treino|suplemento|hipercal[oó]rico)\b/i, boost: 22, niche: 'fitness', tags: ['#creatina', '#suplementos', '#treino', '#academia'] },
  { rx: /\b(air\s*fryer|fritadeira|cafeteira|aspirador|rob[oô]|panela|liquidificador|copo\s*stanley|stanley)\b/i, boost: 20, niche: 'casa_viral', tags: ['#achadinhoscasa', '#cozinha', '#casaorganizada', '#utilidadesdomesticas'] },
  { rx: /\b(fone|headset|earbuds|bluetooth|smartwatch|rel[oó]gio|powerbank|carregador|caixa\s*de\s*som|jbl)\b/i, boost: 20, niche: 'tech_gadgets', tags: ['#techbrasil', '#gadgets', '#achadinhostech', '#tecnologia'] },
  { rx: /\b(rtx|ssd|nvme|monitor|teclado\s*mec[aâ]nico|mouse\s*gamer|ps5|playstation|xbox|nintendo|notebook|gamer)\b/i, boost: 22, niche: 'setup_gamer', tags: ['#setupgamer', '#pcgamer', '#hardware', '#gamerbrasil'] },
  { rx: /\b(t[eê]nis|nike|adidas|puma|mizuno|olympikus|chinelo|havaianas|moletom|jaqueta|camiseta)\b/i, boost: 18, niche: 'moda_street', tags: ['#tenis', '#modamasculina', '#streetwearbrasil', '#calcados'] },
  { rx: /\b(perfume|skincare|protetor\s*solar|s[eé]rum|shampoo|m[aá]scara|hidratante|maquiagem|botic[aá]rio|eudora)\b/i, boost: 19, niche: 'beleza_viral', tags: ['#skincarebrasil', '#belezabrasil', '#autocuidado', '#perfumaria'] },
  { rx: /\b(lego|mochila|garrafa\s*t[eé]rmica|bicicleta|patinete|ventilador|ar\s*condicionado)\b/i, boost: 16, niche: 'sazonal_virada', tags: ['#achados', '#verao', '#voltaasaulas', '#presentes'] }
];

let cachedFfmpegSupport = null;
function detectFfmpegSupport() {
  if (cachedFfmpegSupport !== null) return cachedFfmpegSupport;
  try {
    const out = execFileSync('ffmpeg', ['-encoders'], { timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
    cachedFfmpegSupport = {
      available: true,
      nvenc: /h264_nvenc/i.test(out)
    };
  } catch (_) {
    cachedFfmpegSupport = { available: false, nvenc: false };
  }
  return cachedFfmpegSupport;
}

function parseBRL(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val || '').replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  if (cleaned.includes(',')) return parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
  return parseFloat(cleaned) || 0;
}

function extractPricesFromDeal(deal = {}) {
  const textRaw = String(deal.text || deal.formattedText || '');
  const priceMatch = textRaw.match(/POR(?:\s+APENAS)?:\s*\*?(R\$\s*[\d.,]+)|POR\s+\*?(R\$\s*[\d.,]+)/i);
  const oldMatch = textRaw.match(/De\s+~?(R\$\s*[\d.,]+)~/i);
  const discMatch = textRaw.match(/-\s*(\d{1,2})%\s*OFF/i);
  const couponMatch = textRaw.match(/Cupom:\*?\s*`([^`]+)`/i);

  const price = deal.price || (priceMatch ? (priceMatch[1] || priceMatch[2]) : '');
  const oldPrice = deal.oldPrice || (oldMatch ? oldMatch[1] : '');
  const curNum = parseBRL(price);
  const oldNum = parseBRL(oldPrice);
  const discountPercent =
    Number(deal.discountPercent) ||
    (discMatch ? Number(discMatch[1]) : 0) ||
    (oldNum > curNum && curNum > 0 ? Math.round(((oldNum - curNum) / oldNum) * 100) : 0);
  const savings = oldNum > curNum && curNum > 0 ? Number((oldNum - curNum).toFixed(2)) : 0;
  const coupon = deal.coupon || (couponMatch ? couponMatch[1] : '');
  return { price, oldPrice, curNum, oldNum, discountPercent, savings, coupon };
}

/**
 * Agente 01 (Radar de Virais) + Agente 02 (Caçador de Quedas Reais):
 * Pontua cada oferta candidata de 0 a 100 combinando tendência viral + queda real + giro.
 */
function scoreDealVirality(deal = {}) {
  const title = String(deal.title || '');
  const store = sanitizePublicStoreName(deal.store);
  const p = extractPricesFromDeal(deal);

  let trendScore = 10;
  let matchedNiche = 'achados_gerais';
  let nicheTags = ['#achadosdodia', '#achadinhos'];

  for (const pat of VIRAL_TREND_PATTERNS) {
    if (pat.rx.test(title)) {
      trendScore += pat.boost;
      matchedNiche = pat.niche;
      nicheTags = pat.tags;
      break;
    }
  }

  // Pontuação de queda real (Agente 02)
  let dropScore = 0;
  if (p.discountPercent >= 45) dropScore += 38;
  else if (p.discountPercent >= 30) dropScore += 30;
  else if (p.discountPercent >= 20) dropScore += 22;
  else if (p.discountPercent >= 10) dropScore += 12;

  if (p.savings >= 150) dropScore += 18;
  else if (p.savings >= 50) dropScore += 14;
  else if (p.savings >= 20) dropScore += 10;
  else if (p.savings >= 5) dropScore += 6;

  // Ticket de alto impulso no Instagram (R$ 25 a R$ 350 converte muito mais no orgânico)
  let impulseScore = 6;
  if (p.curNum >= 20 && p.curNum <= 180) impulseScore = 16;
  else if (p.curNum > 180 && p.curNum <= 450) impulseScore = 12;

  // Bônus de prova social (vendas / nota / cupom)
  let socialScore = 0;
  if (Number(deal.sales) >= 100) socialScore += 8;
  else if (Number(deal.sales) >= 25) socialScore += 4;
  if (Number(deal.rating) >= 4.7) socialScore += 4;
  if (p.coupon) socialScore += 5;

  const viralScore = Math.min(100, trendScore + dropScore + impulseScore + socialScore);

  return {
    viralScore,
    trendScore,
    dropScore,
    matchedNiche,
    nicheTags,
    store,
    ...p
  };
}

/**
 * Agente 07 — Engenheiro de Hashtags & SEO Instagram:
 * Gera cluster equilibrado (nicho + marca + intenção de compra + transparência #publi #afiliado)
 * para maximizar descoberta em não seguidores sem parecer spam.
 */
function buildDynamicViralHashtags(deal = {}, virality = null) {
  const v = virality || scoreDealVirality(deal);
  const storeSlug = sanitizePublicStoreName(deal.store)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\boficial\b/g, '')
    .replace(/[^a-z0-9]/g, '');

  const tags = new Set();
  for (const t of (v.nicheTags || []).slice(0, 3)) tags.add(t.toLowerCase());
  if (storeSlug && storeSlug.length >= 3 && storeSlug.length <= 18) {
    tags.add(`#${storeSlug}`);
  }
  const coreTags = ['#achadosdodia', '#promocoes', '#economia', '#precosmart', '#publi', '#afiliado'];
  for (const t of coreTags) tags.add(t);

  const list = Array.from(tags);
  if (list.length <= 10) return list;
  // Garante que #precosmart, #publi e #afiliado nunca sejam cortados
  const mandatory = ['#precosmart', '#publi', '#afiliado'];
  const optional = list.filter((t) => !mandatory.includes(t)).slice(0, 10 - mandatory.length);
  return [...optional, ...mandatory];
}

/**
 * Agente 08 — Otimizador de Horários & Cadência:
 * Identifica a janela BRT atual e valida se a publicação está liberada.
 */
function evaluateTimingSlot(source = 'CRON_INSTAGRAM', now = new Date(), memoryPath) {
  const rate = isInstagramRateLimited(memoryPath, now.getTime());
  if (rate.paused) {
    return { allowed: false, reason: 'rate_limit_cooldown', until: rate.until, slot: 'pausado' };
  }
  const brHour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(now)
  );
  let slot = 'janela_extra';
  if (brHour >= 9 && brHour <= 12) slot = 'manha_10h30';
  else if (brHour >= 13 && brHour <= 17) slot = 'tarde_15h30';
  else if (brHour >= 18 && brHour <= 22) slot = 'pico_20h30';
  else if (/MANUAL/i.test(source)) slot = 'disparo_manual';

  return { allowed: true, slot, brHour };
}

function loadAgentsState(statePath = DEFAULT_AGENTS_STATE_PATH) {
  const raw = readJsonSafeSync(statePath, null);
  if (raw && typeof raw === 'object' && raw.agents) {
    // Garante que novos agentes adicionados (ex.: 11 e 12) apareçam mesmo em arquivos antigos
    for (const a of INSTAGRAM_VIRAL_AGENTS) {
      if (!raw.agents[a.id]) {
        raw.agents[a.id] = {
          name: a.name,
          focus: a.focus,
          runs: 0,
          lastStatus: 'STANDBY',
          lastDetail: 'Pronto para o próximo ciclo',
          lastRunAt: null
        };
      }
    }
    return raw;
  }
  const agents = {};
  for (const a of INSTAGRAM_VIRAL_AGENTS) {
    agents[a.id] = {
      name: a.name,
      focus: a.focus,
      runs: 0,
      lastStatus: 'STANDBY',
      lastDetail: 'Pronto para o próximo ciclo',
      lastRunAt: null
    };
  }
  return {
    totalCycles: 0,
    cardsRendered: 0,
    cdnUploadsOk: 0,
    reelsPublished: 0,
    placeholdersBlocked: 0,
    lastWinner: null,
    recentProductKeys: [],
    agents
  };
}

/**
 * Agente 12 (Auditor Pré-Publicação Zero-Edição):
 * Executa checklist rigoroso de 7 pontos antes de enviar ao Make.com para garantir que
 * nenhum post saia errado ou precise de edição manual depois.
 */
function runPrePublishQualityGate(payload = {}, cardRes = {}) {
  const issues = [];
  const imgUrl = String(payload.imageUrl || '').trim();
  const caption = String(payload.caption || '').trim();
  const hashtags = Array.isArray(payload.hashtags) ? payload.hashtags : [];

  // 1. URL de mídia HTTPS válida (foto ou vídeo MP4 de Reel) e sem padrão de placeholder
  const isReel = String(payload.mediaType || '').toLowerCase() === 'reel';
  if (isReel) {
    const vidUrl = String(payload.videoUrl || '').trim();
    if (!/^https:\/\//i.test(vidUrl)) issues.push('video_reel_sem_https');
  } else {
    if (!/^https:\/\//i.test(imgUrl)) issues.push('imagem_sem_https');
    if (PLACEHOLDER_URL_RX && PLACEHOLDER_URL_RX.test(imgUrl)) issues.push('url_placeholder_detectada');

    // 2. Proporção segura para Meta Graph API (evita erro 36003 que pausa Make.com)
    const isStudioCard = /^studio_card_4x5_/i.test(String(payload.imageMode || ''));
    if (!isStudioCard && cardRes?.sourceImageMeta && !cardRes.sourceImageMeta.igSafe) {
      issues.push(`foto_crua_fora_proporcao_${cardRes.sourceImageMeta.aspectRatio}`);
    }
  }

  // 3. Zero vazamentos técnicos ou erros gramaticais na legenda
  if (/\(\s*(?:api|ao\s*vivo|mirror|bot|scraper|cache|feed)\s*\)/i.test(caption)) issues.push('vazamento_tag_tecnica_legenda');
  if (/\b(?:undefined|null|NaN)\b|\[object Object\]/i.test(caption)) issues.push('valor_invalido_legenda');
  if (/\bnesse\s+(?:creatina|camiseta|bermuda|bolsa|panela|fritadeira|mochila|jaqueta|cal[çc]a)\b/i.test(caption)) {
    issues.push('erro_concordancia_legenda');
  }
  if (/\bna\s+mercado\s+livre\b/i.test(caption)) issues.push('erro_preposicao_ml');

  // 4. Transparência legal + Link na Bio obrigatórios
  if (!/afiliado/i.test(caption)) issues.push('sem_aviso_afiliado');
  if (!/precosmart/i.test(caption)) issues.push('sem_link_bio_precosmart');
  if (caption.length < 120 || caption.length > 2150) issues.push(`tamanho_legenda_invalido_${caption.length}`);

  // 5. Hashtags limpas e dentro do limite (máx. 10, sem #...aovivo/#...api, com #publi #afiliado)
  if (hashtags.length > 10) issues.push(`excesso_hashtags_${hashtags.length}`);
  if (hashtags.some((t) => /(?:aovivo|api|scraper)$/i.test(String(t)))) issues.push('hashtag_tecnica_vazada');
  if (!caption.includes('#publi') || !caption.includes('#afiliado')) issues.push('falta_publi_ou_afiliado');

  // 6. Sanidade de preço e desconto real
  const curNum = parseBRL(payload.price);
  const oldNum = parseBRL(payload.oldPrice);
  const disc = Number(payload.discountPercent) || 0;
  if (payload.price && curNum <= 0) issues.push('preco_invalido_zero');
  if (oldNum > 0 && curNum > 0 && oldNum < curNum) issues.push('preco_anterior_menor_que_atual');
  if (disc > 92) issues.push(`desconto_suspeito_${disc}pct`);

  // 7. Título real (nunca vazio ou genérico demais)
  if (!payload.title || String(payload.title).trim().length < 6) issues.push('titulo_muito_curto');

  return { ok: issues.length === 0, issues };
}

function normalizeProductDedupKey(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join(' ');
}

function collectPostedProductKeys(state, memoryPath) {
  const keys = new Set();
  const addTitle = (t) => {
    const k = normalizeProductDedupKey(t);
    if (k && k.length >= 6) keys.add(k);
  };
  for (const k of Array.isArray(state?.recentProductKeys) ? state.recentProductKeys : []) {
    addTitle(k);
  }
  if (state?.lastWinner?.title) addTitle(state.lastWinner.title);
  try {
    const mem = loadLearningMemory(memoryPath);
    for (const h of (mem.historico_execucoes || []).slice(-60)) {
      if (h?.status !== 'SUCESSO' || !h?.contexto) continue;
      // contexto formato: "Loja — Título do Produto [nicho | ...]"
      const withoutBracket = String(h.contexto).replace(/\s*\[.*\]\s*$/, '');
      const parts = withoutBracket.split(/\s+[—–-]\s+/);
      const titlePart = parts.length > 1 ? parts.slice(1).join(' ') : withoutBracket;
      addTitle(titlePart);
    }
  } catch (_) {}
  return keys;
}

function saveAgentsState(state, statePath = DEFAULT_AGENTS_STATE_PATH) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  writeJsonAtomicSync(statePath, state, 2);
  return state;
}

function markAgent(state, id, status, detail, nowIso) {
  if (!state.agents[id]) {
    const meta = INSTAGRAM_VIRAL_AGENTS.find((a) => a.id === id) || { name: id, focus: '' };
    state.agents[id] = { name: meta.name, focus: meta.focus, runs: 0, lastStatus: 'STANDBY', lastDetail: '', lastRunAt: null };
  }
  state.agents[id].runs = (state.agents[id].runs || 0) + 1;
  state.agents[id].lastStatus = status;
  state.agents[id].lastDetail = String(detail || '').slice(0, 140);
  state.agents[id].lastRunAt = nowIso;
}

/**
 * Executa o pipeline completo dos 10 Agentes de Crescimento Viral no Instagram.
 */
async function runInstagramViralPipeline({
  source = 'CRON_INSTAGRAM',
  candidates = [],
  webhookUrl = '',
  env = process.env,
  memoryPath,
  statePath = DEFAULT_AGENTS_STATE_PATH,
  httpClient,
  cardRenderer = renderInstagramPromoCard,
  cardUploader = uploadCardToPublicHttps,
  reelRenderer = (deal, opts) => produceCommercialReel(deal, { ...opts, upload: false }),
  reelUploader = uploadReelToPublicHttps,
  preferReel = null,
  webhookSender,
  now = new Date(),
  dryRun = false
} = {}) {
  const nowIso = now.toISOString();
  const state = loadAgentsState(statePath);

  // Agente 08: Cadência & Rate-Limit
  const timing = evaluateTimingSlot(source, now, memoryPath);
  if (!timing.allowed) {
    markAgent(state, '08_timing_cadence_agent', 'PAUSADO', `Cooldown rate-limit até ${timing.until}`, nowIso);
    saveAgentsState(state, statePath);
    return {
      ok: false,
      reason: timing.reason,
      o_que_mudou_proximo_ciclo: `Pausado por rate-limit até ${timing.until}`
    };
  }
  markAgent(state, '08_timing_cadence_agent', 'OK', `Janela ${timing.slot} (${timing.brHour}h BRT) liberada`, nowIso);

  // Agente 01 & 02: Radar Viral + Caçador de Quedas Reais (com anti-repetição de produto recente)
  const validCandidates = Array.isArray(candidates)
    ? candidates.filter((d) => d && d.title && d.imageUrl)
    : [];

  if (validCandidates.length === 0) {
    markAgent(state, '01_viral_radar', 'VAZIO', 'Nenhuma oferta elegível coletada nesta janela', nowIso);
    markAgent(state, '02_price_drop_hunter', 'SKIP', 'Sem candidatos para ranquear', nowIso);
    saveAgentsState(state, statePath);
    return {
      ok: false,
      reason: 'no_compatible_deal',
      o_que_mudou_proximo_ciclo: 'Nenhuma oferta com imagem válida; próximo ciclo tentará outras marcas.'
    };
  }

  const recentSet = collectPostedProductKeys(state, memoryPath);
  const lastStore = state.lastWinner?.store ? sanitizePublicStoreName(state.lastWinner.store).toLowerCase() : '';

  const freshCandidates = validCandidates.filter((d) => {
    const key = normalizeProductDedupKey(d.title);
    if (!key) return false;
    if (recentSet.has(key)) return false;
    // Também bloqueia se um título for prefixo/subconjunto de outro já postado
    for (const prev of recentSet) {
      if (prev.length >= 12 && (key.startsWith(prev) || prev.startsWith(key))) return false;
    }
    return true;
  });

  if (freshCandidates.length === 0) {
    markAgent(state, '01_viral_radar', 'BLOQUEADO_DUP', `Todos os ${validCandidates.length} candidatos já foram postados recentemente`, nowIso);
    markAgent(state, '02_price_drop_hunter', 'SKIP', 'Bloqueio anti-repetição impediu post duplicado', nowIso);
    saveAgentsState(state, statePath);
    return {
      ok: false,
      reason: 'all_candidates_already_posted',
      o_que_mudou_proximo_ciclo: 'Todos os produtos coletados já foram postados recentemente; aguardando ofertas novas para não repetir.'
    };
  }

  // Diversifica loja + prioriza fortemente descontos reais (>=12% OFF) para nunca postar preço cheio se houver oferta real
  const hasDiscountedOption = freshCandidates.some((d) => scoreDealVirality(d).discountPercent >= 12);
  const scored = freshCandidates
    .map((deal) => {
      const virality = scoreDealVirality(deal);
      const sameStorePenalty = lastStore && virality.store.toLowerCase() === lastStore ? -18 : 0;
      const noDiscountPenalty = hasDiscountedOption && virality.discountPercent < 10 ? -45 : 0;
      return { deal, virality, rankScore: virality.viralScore + sameStorePenalty + noDiscountPenalty };
    })
    .sort((a, b) => b.rankScore - a.rankScore);

  // Agente 03: Estrategista de Ganchos Virais (Protocolo Global)
  const selection = selectNextInstagramMethod({ memoryPath, now });
  markAgent(
    state,
    '03_viral_hook_strategist',
    'OK',
    `${selection.metodo_id} (${selection.modo} • ${selection.variacao_controlada})`,
    nowIso
  );

  // Agente 04 + Agente 11 (Visual QA Anti-Placeholder): tenta até 8 melhores candidatos inéditos,
  // pulando imediatamente qualquer foto indisponível ou placeholder/logo ("Picture coming soon...")
  const siteUrl = String(env.PUBLIC_SITE_URL || 'https://precosmart.pages.dev').trim().replace(/\/+$/, '');
  const siteDisplay = siteUrl.replace(/^https?:\/\//i, '');
  let winner = scored[0];
  let formatted = buildOrganicCaptionWithMethod(selection, winner.deal, env);
  let cardRes = { ok: false, reason: 'skipped' };
  const candidatesToRender = scored.slice(0, 8);
  let rejectedImgCount = 0;
  const rejectedReasons = [];

  for (const cand of candidatesToRender) {
    const candFormatted = buildOrganicCaptionWithMethod(selection, cand.deal, env);
    let tryCard = { ok: false, reason: 'skipped' };
    try {
      tryCard = await cardRenderer(
        {
          title: cand.deal.title,
          store: cand.virality.store,
          price: candFormatted.price || cand.virality.price,
          oldPrice: candFormatted.oldPrice || cand.virality.oldPrice,
          discountPercent: candFormatted.discountPercent || cand.virality.discountPercent,
          coupon: candFormatted.coupon || cand.virality.coupon,
          imageUrl: cand.deal.imageUrl,
          viralScore: cand.virality.viralScore
        },
        { siteDisplay, httpClient }
      );
    } catch (err) {
      tryCard = { ok: false, reason: err?.message || 'render_exception' };
    }

    if (tryCard.ok) {
      winner = cand;
      formatted = candFormatted;
      cardRes = tryCard;
      break;
    }
    const isVisualReject =
      tryCard.reason === 'product_image_unavailable' ||
      String(tryCard.reason || '').startsWith('visual_qa_rejected:');
    if (isVisualReject) {
      rejectedImgCount += 1;
      rejectedReasons.push(`${cand.virality.store}:${String(tryCard.reason).replace('visual_qa_rejected:', '')}`);
      continue;
    }
    // Se falhou por motivo não relacionado à imagem do candidato (ex.: skip em teste/ram guard), para na 1ª
    winner = cand;
    formatted = candFormatted;
    cardRes = tryCard;
    break;
  }

  if (rejectedImgCount > 0) {
    state.placeholdersBlocked = (state.placeholdersBlocked || 0) + rejectedImgCount;
  }

  // Se TODAS as imagens testadas foram rejeitadas pelo Agente 11, aborta com segurança antes do Make
  if (!cardRes.ok && rejectedImgCount === candidatesToRender.length) {
    markAgent(
      state,
      '11_visual_qa_inspector',
      'BLOQUEADO',
      `${rejectedImgCount} fotos rejeitadas (${rejectedReasons.slice(0, 2).join(', ')})`,
      nowIso
    );
    markAgent(state, '04_visual_card_studio', 'ERRO_IMG', `Todas as ${rejectedImgCount} fotos falharam no Visual QA`, nowIso);
    saveAgentsState(state, statePath);
    return {
      ok: false,
      reason: 'all_candidate_images_unavailable',
      o_que_mudou_proximo_ciclo: `Agente 11 bloqueou ${rejectedImgCount} fotos inválidas/placeholder (${rejectedReasons.slice(0, 2).join(', ')}); próximo ciclo testará novos produtos.`
    };
  }

  markAgent(
    state,
    '11_visual_qa_inspector',
    'OK',
    rejectedImgCount > 0
      ? `${rejectedImgCount} placeholder/erro pulado (${rejectedReasons[0]}) -> ${winner.virality.store} aprovado`
      : `Foto real verificada (${winner.virality.store}) • zero placeholder`,
    nowIso
  );

  markAgent(
    state,
    '01_viral_radar',
    'OK',
    `${validCandidates.length} ofertas avaliadas • nicho ${winner.virality.matchedNiche}`,
    nowIso
  );
  markAgent(
    state,
    '02_price_drop_hunter',
    'OK',
    `Score viral ${winner.virality.viralScore}/100 (-${winner.virality.discountPercent}% OFF • ${winner.virality.store})`,
    nowIso
  );

  // Agente 06: Copywriter de Retenção & Salvamentos
  markAgent(
    state,
    '06_retention_copywriter',
    'OK',
    `Legenda limpa (${formatted.caption.length} chars) sem jargão técnico`,
    nowIso
  );

  // Agente 07: Engenheiro de Hashtags & SEO Instagram
  const dynamicHashtags = buildDynamicViralHashtags(winner.deal, winner.virality);
  const hashtagLine = dynamicHashtags.join(' ');
  const finalCaption = formatted.caption.replace(/\n#[^\n]+$/m, `\n${hashtagLine}`);
  markAgent(state, '07_ig_seo_hashtags', 'OK', `${dynamicHashtags.length} tags (${winner.virality.matchedNiche})`, nowIso);

  if (cardRes.ok) {
    state.cardsRendered = (state.cardsRendered || 0) + 1;
    const styleNote = cardRes.officialLogoApplied ? 'Foto Limpa 4:5 + Logo Oficial' : 'Foto 4:5';
    const offNote = cardRes.discPct >= 10 ? ` + -${cardRes.discPct}% OFF` : '';
    markAgent(state, '04_visual_card_studio', 'OK', `${styleNote}${offNote} ${cardRes.width}x${cardRes.height} (${Math.round(cardRes.bytes / 1024)} KB)`, nowIso);
  } else {
    markAgent(state, '04_visual_card_studio', 'FALLBACK', `Foto oficial usada (${cardRes.reason})`, nowIso);
  }

  // Agente 05: Criador de Reels Virais 7.5s (ativo automaticamente no horário nobre 20h30 BRT ou quando solicitado via REEL)
  const ff = detectFfmpegSupport();
  const isExplicitReel = preferReel === true || /REEL/i.test(String(source || ''));
  const isEveningReelSlot =
    preferReel !== false &&
    process.env.INSTAGRAM_AUTO_REEL_20H30 !== 'false' &&
    /^CRON_INSTAGRAM_20h30$/i.test(String(source || ''));
  const shouldAttemptReel = (isExplicitReel || isEveningReelSlot) && (ff.available || typeof reelRenderer === 'function');

  let mediaType = 'photo';
  let finalVideoUrl = '';
  let finalImageUrl = winner.deal.imageUrl;
  let imageMode = 'raw_verified_photo';
  let uploadFailureReason = '';

  if (shouldAttemptReel) {
    let reelRes = { ok: false, reason: 'skipped' };
    try {
      reelRes = await reelRenderer(
        {
          title: winner.deal.title,
          store: winner.virality.store,
          price: formatted.price || winner.virality.price,
          oldPrice: formatted.oldPrice || winner.virality.oldPrice,
          discountPercent: formatted.discountPercent || winner.virality.discountPercent,
          imageUrl: winner.deal.imageUrl
        },
        { siteDisplay, httpClient }
      );
    } catch (err) {
      reelRes = { ok: false, reason: err?.message || 'reel_render_exception' };
    }

    if (reelRes.ok && reelRes.buffer) {
      if (dryRun) {
        mediaType = 'reel';
        finalVideoUrl = 'https://envs.sh/dryrun_reel.mp4';
        imageMode = 'viral_reel_9x16_dryrun';
        markAgent(state, '05_reels_viral_creator', 'DRY_RUN', `Reel 7.5s ${reelRes.width}x${reelRes.height} (${Math.round(reelRes.bytes / 1024)} KB)`, nowIso);
      } else {
        const upReel = await reelUploader(reelRes.buffer, { httpClient });
        if (upReel.ok && upReel.url) {
          mediaType = 'reel';
          finalVideoUrl = upReel.url;
          imageMode = `viral_reel_9x16_${upReel.host}`;
          state.reelsPublished = (state.reelsPublished || 0) + 1;
          markAgent(state, '05_reels_viral_creator', 'OK', `Reel 7.5s ${reelRes.width}x${reelRes.height} (${Math.round(reelRes.bytes / 1024)} KB -> ${upReel.host})`, nowIso);
        } else {
          markAgent(state, '05_reels_viral_creator', 'FALLBACK_FOTO', `Upload MP4 falhou (${String(upReel.reason || '').slice(0, 45)}); usando Foto 4:5`, nowIso);
        }
      }
    } else {
      markAgent(state, '05_reels_viral_creator', 'FALLBACK_FOTO', `Render Reel falhou (${String(reelRes.reason || '').slice(0, 45)}); usando Foto 4:5`, nowIso);
    }
  } else {
    markAgent(
      state,
      '05_reels_viral_creator',
      ff.available ? 'READY' : 'HEADLESS_CARD_MODE',
      ff.available ? `FFmpeg pronto • Reel automático ativo às 20h30 BRT` : 'Container sem FFmpeg -> modo Foto Limpa 4:5',
      nowIso
    );
  }

  // Agente 09: Publicador Blindado & CDN HTTPS (sobe Foto Limpa 4:5 quando não for Reel)
  if (mediaType !== 'reel') {
    if (cardRes.ok && cardRes.buffer && !dryRun) {
      const up = await cardUploader(cardRes.buffer, { httpClient });
      if (up.ok && up.url) {
        finalImageUrl = up.url;
        imageMode = `studio_card_4x5_${up.host}`;
        state.cdnUploadsOk = (state.cdnUploadsOk || 0) + 1;
      } else {
        uploadFailureReason = up.reason || 'cdn_upload_failed';
        // Proteção anti-36003 (Meta Graph API): NUNCA envia foto crua fora da proporção 4:5–1.91:1 ou não-JPEG para o Make!
        if (cardRes.sourceImageMeta && !cardRes.sourceImageMeta.igSafe) {
          markAgent(
            state,
            '09_resilient_publisher',
            'BLOQUEADO_36003',
            `CDN falhou (${uploadFailureReason.slice(0, 50)}) e foto crua ${cardRes.sourceImageMeta.format} ratio=${cardRes.sourceImageMeta.aspectRatio} quebraria Make`,
            nowIso
          );
          saveAgentsState(state, statePath);
          return {
            ok: false,
            reason: `cdn_failed_unsafe_raw_aspect_${cardRes.sourceImageMeta.aspectRatio}`,
            o_que_mudou_proximo_ciclo: `Abortado antes do Make para proteger o cenário de erro 36003 (CDN: ${uploadFailureReason}).`
          };
        }
      }
    } else if (cardRes.ok && dryRun) {
      imageMode = 'studio_card_4x5_dryrun';
    }
  }

  // Esquadrão dedicado do Facebook (5 Agentes — Regra Permanente de Agentes por Rede Social):
  // gera copy nativa com link clicável direto, sem "Link na Bio", e 3–5 hashtags limpas
  const fbRes = runFacebookGrowthAgents(
    {
      title: winner.deal.title,
      store: winner.virality.store,
      price: formatted.price || winner.virality.price,
      oldPrice: formatted.oldPrice || winner.virality.oldPrice,
      discountPercent: formatted.discountPercent || winner.virality.discountPercent,
      affiliateUrl: winner.deal.url || winner.deal.affiliateUrl || siteUrl
    },
    { siteUrl, niche: winner.virality.matchedNiche, now, persist: !dryRun }
  );

  const payload = {
    mediaType,
    videoUrl: finalVideoUrl,
    imageUrl: finalImageUrl,
    originalProductImageUrl: winner.deal.imageUrl,
    imageMode,
    caption: finalCaption,
    facebookCaption: fbRes.ok ? fbRes.caption : finalCaption,
    facebookMethodId: fbRes.methodId || null,
    facebookHashtags: fbRes.hashtags || [],
    facebookAgentsActive: fbRes.agentsActive || 5,
    title: winner.deal.title,
    store: winner.virality.store,
    price: formatted.price || winner.virality.price,
    oldPrice: formatted.oldPrice || winner.virality.oldPrice,
    discountPercent: formatted.discountPercent || winner.virality.discountPercent,
    viralScore: winner.virality.viralScore,
    niche: winner.virality.matchedNiche,
    hashtags: dynamicHashtags,
    slot: timing.slot,
    affiliateUrl: winner.deal.url || winner.deal.affiliateUrl || siteUrl,
    siteUrl,
    source,
    sentAt: nowIso,
    metodo_id: selection.metodo_id,
    agente: selection.agente,
    modo: selection.modo,
    variacao_controlada: selection.variacao_controlada,
    o_que_mudou_proximo_ciclo: selection.o_que_mudou_proximo_ciclo,
    agentsActive: INSTAGRAM_VIRAL_AGENTS.length
  };

  // Agente 12: Auditor Pré-Publicação Zero-Edição (trava final de 7 pontos antes do Make)
  const gate = runPrePublishQualityGate(payload, cardRes);
  if (!gate.ok) {
    markAgent(state, '12_prepublish_quality_gate', 'BLOQUEADO', `Reprovado: ${gate.issues.join(', ')}`, nowIso);
    saveAgentsState(state, statePath);
    return {
      ok: false,
      reason: `quality_gate_blocked:${gate.issues.join(',')}`,
      o_que_mudou_proximo_ciclo: `Agente 12 bloqueou envio imperfeito (${gate.issues.join(', ')}) para evitar edição manual no Instagram.`
    };
  }
  markAgent(state, '12_prepublish_quality_gate', 'OK', `7/7 travas aprovadas (${imageMode} • zero edição)`, nowIso);

  if (dryRun) {
    markAgent(state, '09_resilient_publisher', 'DRY_RUN', `Modo simulação (${imageMode})`, nowIso);
    markAgent(state, '10_viral_learning_analyst', 'DRY_RUN', `Score ${winner.virality.viralScore}/100 validado`, nowIso);
    saveAgentsState(state, statePath);
    return { ok: true, dryRun: true, payload, cardBuffer: cardRes.buffer || null };
  }

  // Envio resiliente (máx. 1 retentativa rápida para falha transitória 5xx/rede; pausa 12h em 429)
  let res = null;
  let lastErr = null;
  const doPost = webhookSender || (async (url, body) => {
    const axios = require('axios');
    return axios.post(url, body, { timeout: 30000, headers: { 'Content-Type': 'application/json' } });
  });

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      res = await doPost(webhookUrl, payload);
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      const status = err?.response?.status || 0;
      const errText = String(err?.response?.data || err?.message || '');
      const isRateLimit = status === 429 || /rate[- ]?limit|too many requests/i.test(errText);
      const isTransient = !isRateLimit && (status >= 500 || /ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(errText));
      if (isRateLimit || !isTransient || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  if (lastErr || !res) {
    const status = lastErr?.response?.status || 0;
    const errText = String(lastErr?.response?.data || lastErr?.message || 'webhook_error');
    const isRateLimit = status === 429 || /rate[- ]?limit|too many requests/i.test(errText);

    markAgent(state, '09_resilient_publisher', isRateLimit ? 'RATE_LIMIT' : 'ERRO_TIPO_A', `HTTP ${status || 'ERR'}: ${errText.slice(0, 80)}`, nowIso);

    recordTechnicalFailure({
      memoryPath,
      metodo_id: selection.metodo_id,
      agente: selection.agente,
      causa_provavel: isRateLimit ? `HTTP 429 rate limit: ${errText.slice(0, 120)}` : `HTTP ${status || 'ERR'}: ${errText.slice(0, 120)}`,
      novo_metodo_tentado: isRateLimit ? 'pausa_rate_limit_12h' : 'quarentena_24h_e_troca_de_metodo',
      isRateLimit,
      cooldownHours: isRateLimit ? 12 : 24,
      now
    });

    const nextNote = isRateLimit
      ? 'Rate-limit detectado: publicação pausada por 12h.'
      : `Método ${selection.metodo_id} colocado em quarentena por 24h; próximo ciclo usará outro método.`;
    markAgent(state, '10_viral_learning_analyst', 'QUARENTENA', nextNote, nowIso);
    saveAgentsState(state, statePath);
    return { ok: false, reason: errText, isRateLimit, metodo_id: selection.metodo_id, o_que_mudou_proximo_ciclo: nextNote };
  }

  // Sucesso total!
  const pubNote = uploadFailureReason
    ? `Webhook HTTP ${res.status || 200} (${imageMode} | cdn: ${uploadFailureReason.slice(0, 35)})`
    : `Webhook HTTP ${res.status || 200} (${imageMode})`;
  markAgent(state, '09_resilient_publisher', 'OK', pubNote, nowIso);
  state.totalCycles = (state.totalCycles || 0) + 1;
  const prodKey = normalizeProductDedupKey(winner.deal.title);
  const prevKeys = Array.isArray(state.recentProductKeys) ? state.recentProductKeys : [];
  state.recentProductKeys = [...prevKeys.filter((k) => k !== prodKey), prodKey].slice(-30);
  state.lastWinner = {
    title: winner.deal.title,
    store: winner.virality.store,
    viralScore: winner.virality.viralScore,
    niche: winner.virality.matchedNiche,
    imageMode,
    metodo_id: selection.metodo_id,
    sentAt: nowIso
  };

  recordExecutionSuccess({
    memoryPath,
    metodo_id: selection.metodo_id,
    agente: selection.agente,
    modo: selection.modo,
    variacao_controlada: selection.variacao_controlada,
    contexto: `${winner.virality.store} — ${winner.deal.title.slice(0, 80)} [${winner.virality.matchedNiche} | viral ${winner.virality.viralScore}/100 | ${imageMode}]`,
    metrica_subiu: `webhook_make_${res.status || 200}_ok`,
    o_que_funcionou: `Card ${imageMode} + ${selection.formato} + SEO ${winner.virality.matchedNiche}`,
    proxima_evolucao: selection.o_que_mudou_proximo_ciclo,
    promoteToValidated: false,
    now
  });

  markAgent(state, '10_viral_learning_analyst', 'OK', `Ciclo #${state.totalCycles} salvo • ${selection.o_que_mudou_proximo_ciclo}`, nowIso);
  saveAgentsState(state, statePath);

  return {
    ok: true,
    status: res.status || 200,
    mediaType,
    videoUrl: finalVideoUrl,
    title: winner.deal.title,
    store: winner.virality.store,
    viralScore: winner.virality.viralScore,
    niche: winner.virality.matchedNiche,
    imageMode,
    imageUrl: finalImageUrl,
    metodo_id: selection.metodo_id,
    modo: selection.modo,
    variacao_controlada: selection.variacao_controlada,
    o_que_mudou_proximo_ciclo: selection.o_que_mudou_proximo_ciclo
  };
}

function buildViralAgentsStatusReport(statePath = DEFAULT_AGENTS_STATE_PATH) {
  const st = loadAgentsState(statePath);
  const lines = [
    `🚀 *${INSTAGRAM_VIRAL_AGENTS.length} AGENTES DE CRESCIMENTO VIRAL & QA — INSTAGRAM (@precos.smart)*`,
    `📊 Ciclos concluídos: *${st.totalCycles || 0}* • Fotos 4:5: *${st.cdnUploadsOk || 0}* • Reels 9:16: *${st.reelsPublished || 0}* • Placeholders bloqueados: *${st.placeholdersBlocked || 0}*`,
    ``
  ];
  for (const meta of INSTAGRAM_VIRAL_AGENTS) {
    const a = st.agents?.[meta.id] || { runs: 0, lastStatus: 'STANDBY', lastDetail: meta.focus };
    lines.push(`• *${meta.id.slice(0, 2)}. ${meta.name}* [${a.lastStatus}] — ${a.lastDetail}`);
  }
  if (st.lastWinner) {
    lines.push(``);
    lines.push(`🏆 *Última seleção viral:* ${st.lastWinner.title.slice(0, 60)} (${st.lastWinner.store} • Score ${st.lastWinner.viralScore}/100 • ${st.lastWinner.imageMode})`);
  }
  return lines.join('\n');
}

module.exports = {
  INSTAGRAM_VIRAL_AGENTS,
  DEFAULT_AGENTS_STATE_PATH,
  scoreDealVirality,
  buildDynamicViralHashtags,
  evaluateTimingSlot,
  loadAgentsState,
  runPrePublishQualityGate,
  runInstagramViralPipeline,
  buildViralAgentsStatusReport
};
