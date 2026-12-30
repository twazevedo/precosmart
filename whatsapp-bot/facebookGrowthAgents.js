/**
 * @file facebookGrowthAgents.js — Esquadrão de 5 Agentes Especializados em Crescimento Orgânico no Facebook (Preços Smart)
 * @description Criado sob a Regra Permanente de Agentes por Rede Social (AGENTS.md).
 * O algoritmo do Facebook funciona diferente do Instagram:
 *  - Links são CLICÁVEIS diretamente na publicação (PROIBIDO copiar "Link na Bio" do Instagram!)
 *  - Compartilhamentos e comentários longos têm peso máximo na distribuição orgânica
 *  - Excesso de hashtags (10+ do Instagram) reduz alcance no Facebook; o ideal são 3 a 5 hashtags limpas
 *
 * Esquadrão (5 agentes):
 *  FB1. FB1_link_conversion_architect — Estrutura links clicáveis diretos (Vitrine + Oferta + Grupo VIP)
 *  FB2. FB2_algorithm_hook_copywriter — Ganchos nativos de compartilhamento e debate em 5 métodos anti-repetição
 *  FB3. FB3_reels_crosspost_director  — Otimiza títulos curtos e CTAs para descoberta no Facebook Reels
 *  FB4. FB4_hashtag_seo_specialist    — Seleciona 3 a 5 hashtags de alta intenção sem poluir alcance
 *  FB5. FB5_quality_memory_auditor    — Audita 7 travas nativas (bloqueia "Link na Bio", >6 tags, vazamentos) e salva estado
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { readJsonSafeSync, writeJsonAtomicSync } = require('./atomicFile');
const { sanitizePublicStoreName } = require('./instagramLearningEngine');

const DEFAULT_FB_AGENTS_STATE_PATH = path.join(__dirname, 'data', 'facebook_growth_agents_state.json');

const FACEBOOK_GROWTH_AGENTS = [
  { id: 'FB1_link_conversion_architect', name: 'Arquiteto de Conversão & Links Clicáveis', focus: 'Monta CTA com link clicável direto (Vitrine + Grupo VIP) sem "Link na Bio"' },
  { id: 'FB2_algorithm_hook_copywriter', name: 'Copywriter de Compartilhamento & Debate FB', focus: 'Cria ganchos nativos para compartilhamentos e comentários (5 métodos anti-repetição)' },
  { id: 'FB3_reels_crosspost_director',  name: 'Diretor de Facebook Reels & Descoberta',   focus: 'Adapta títulos e ritmo para o feed de descoberta do Facebook Reels' },
  { id: 'FB4_hashtag_seo_specialist',    name: 'Especialista SEO & 3–5 Hashtags FB',       focus: 'Mantém 3 a 5 hashtags limpas por nicho + #publi #afiliado sem penalidade' },
  { id: 'FB5_quality_memory_auditor',    name: 'Auditor QA Nativo & Memória Facebook',     focus: 'Bloqueia vazamento de copy do Instagram ("Link na Bio") e grava aprendizado próprio' }
];

const FB_HOOK_METHODS = [
  {
    id: 'fb_alerta_economia_direta',
    opener: (ctx) => `🚨 Queda real detectada agora: ${ctx.shortTitle} (${ctx.store}) baixou ${ctx.discPct >= 10 ? `${ctx.discPct}%` : 'bem'} hoje!`,
    question: () => '💬 Você pagaria esse valor ou ainda esperaria baixar mais? Conta aqui nos comentários!'
  },
  {
    id: 'fb_marca_quem_precisa',
    opener: (ctx) => `👀 Alguém aí estava esperando ${ctx.shortTitle} baixar de preço? Hoje compensou muito ${ctx.storePrepEm}!`,
    question: () => '📲 Compartilha ou marca nos comentários quem estava procurando esse produto!'
  },
  {
    id: 'fb_comparativo_bolso',
    opener: (ctx) => ctx.savingsText
      ? `💸 São ${ctx.savingsText} de economia real hoje em ${ctx.shortTitle} (${ctx.store})!`
      : `💸 Achado verificado hoje ${ctx.storePrepEm}: ${ctx.shortTitle} por ${ctx.priceText}!`,
    question: () => '👍 Salva essa publicação para não perder e comenta se curtiu o achado!'
  },
  {
    id: 'fb_radar_comunidade',
    opener: (ctx) => `🔎 Nosso radar 24h acabou de flagrar ${ctx.shortTitle} em preço promocional ${ctx.storePrepEm}:`,
    question: () => '💬 Qual outro produto você quer que o radar monitore hoje? Escreve aí embaixo!'
  },
  {
    id: 'fb_achado_grupo_vip',
    opener: (ctx) => `⚡ Saiu primeiro no nosso Grupo VIP do WhatsApp e ainda está ativo: ${ctx.shortTitle} (${ctx.store})!`,
    question: () => '🔁 Compartilha com um amigo que adora economizar em loja oficial!'
  }
];

function parseBRL(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const s = String(val || '').replace(/[^\d.,]/g, '').trim();
  if (!s) return 0;
  return s.includes(',') ? parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0 : parseFloat(s) || 0;
}

function fmtBRL(val) {
  const n = parseBRL(val);
  if (n <= 0) return '';
  return 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function storePrepEm(store) {
  return /^(?:mercado\s*livre|aliexpress|carrefour|ponto|extra)/i.test(String(store || '').trim())
    ? `no ${store}`
    : `na ${store}`;
}

function loadFacebookAgentsState(statePath = DEFAULT_FB_AGENTS_STATE_PATH) {
  const raw = readJsonSafeSync(statePath, null);
  if (raw && typeof raw === 'object' && raw.agents) return raw;
  const agents = {};
  for (const a of FACEBOOK_GROWTH_AGENTS) {
    agents[a.id] = { name: a.name, focus: a.focus, runs: 0, lastStatus: 'STANDBY', lastDetail: 'Pronto', lastRunAt: null };
  }
  return { totalPosts: 0, lastMethodId: null, lastTitle: null, agents };
}

function markFbAgent(state, id, status, detail, nowIso) {
  if (!state.agents[id]) {
    const meta = FACEBOOK_GROWTH_AGENTS.find((a) => a.id === id) || { name: id, focus: '' };
    state.agents[id] = { name: meta.name, focus: meta.focus, runs: 0, lastStatus: 'STANDBY', lastDetail: '', lastRunAt: null };
  }
  state.agents[id].runs = (state.agents[id].runs || 0) + 1;
  state.agents[id].lastStatus = status;
  state.agents[id].lastDetail = String(detail || '').slice(0, 140);
  state.agents[id].lastRunAt = nowIso;
}

/**
 * FB4: Gera 3 a 5 hashtags limpas otimizadas para o algoritmo do Facebook (sem bloco excessivo de 10+ tags).
 */
function buildFacebookNativeHashtags(deal = {}, niche = '') {
  const text = `${deal.title || ''} ${deal.store || ''} ${niche || ''}`.toLowerCase();
  let nicheTag = '#ofertasdodia';
  if (/t[eê]nis|nike|adidas|olympikus|jordan|puma|moda|jaqueta|camiseta/i.test(text)) nicheTag = '#modaetenis';
  else if (/fone|jbl|smartwatch|mouse|teclado|monitor|tv|alexa|kabum|gamer|ssd|tech/i.test(text)) nicheTag = '#tecnologia';
  else if (/creatina|whey|suplemento|academia|treino/i.test(text)) nicheTag = '#suplementos';
  else if (/shampoo|perfume|skincare|beleza|protetor|keune|nivea/i.test(text)) nicheTag = '#beleza';
  else if (/stanley|air fryer|cafeteira|casa|cozinha|ferramenta/i.test(text)) nicheTag = '#casaeofertas';

  return [nicheTag, '#promocoes', '#precosmart', '#publi', '#afiliado'];
}

/**
 * FB5: Auditor QA nativo do Facebook (7 travas específicas da plataforma).
 */
function auditFacebookPostCopy(fbCaption, hashtags = []) {
  const issues = [];
  const text = String(fbCaption || '');
  if (!text || text.length < 60) issues.push('legenda_fb_muito_curta');
  if (/link\s+(?:do\s+produto\s+|direto\s+)?na\s+bio/i.test(text)) issues.push('vazamento_instagram_link_na_bio');
  if (/\(api\)|\(ao vivo\)|\bundefined\b|\bnull\b|\bNaN\b/i.test(text)) issues.push('vazamento_termo_tecnico');
  if (/\bna\s+mercado\s+livre\b/i.test(text)) issues.push('erro_preposicao_ml');
  if (!/https:\/\/[^\s]+/i.test(text)) issues.push('falta_link_clicavel_direto_fb');
  if (!/#publi\b/i.test(text) || !/#afiliado\b/i.test(text)) issues.push('falta_transparencia_afiliado');
  const tagCount = (text.match(/#[a-zA-Z0-9_À-ÿ]+/g) || []).length;
  if (tagCount < 3 || tagCount > 6) issues.push(`contagem_hashtags_fb_fora_faixa_${tagCount}`);
  if (Array.isArray(hashtags) && hashtags.length > 6) issues.push('excesso_hashtags_array_fb');

  return { ok: issues.length === 0, issues, hashtagCount: tagCount };
}

/**
 * Executa os 5 Agentes Especializados em Facebook para produzir copy nativa com link clicável direto.
 */
function runFacebookGrowthAgents(deal = {}, opts = {}) {
  const now = opts.now || new Date();
  const nowIso = now.toISOString();
  const statePath = opts.statePath || DEFAULT_FB_AGENTS_STATE_PATH;
  const persist = opts.persist !== false;
  const state = loadFacebookAgentsState(statePath);

  const store = sanitizePublicStoreName(deal.store);
  const curNum = parseBRL(deal.price);
  const oldNum = parseBRL(deal.oldPrice);
  const priceText = fmtBRL(curNum) || String(deal.price || 'Em oferta');
  const oldText = oldNum > curNum && curNum > 0 ? fmtBRL(oldNum) : '';
  const discPct =
    Number(deal.discountPercent) > 0
      ? Math.round(Number(deal.discountPercent))
      : (oldNum > curNum && curNum > 0 ? Math.round(((oldNum - curNum) / oldNum) * 100) : 0);
  const savingsNum = oldNum > curNum && curNum > 0 ? Number((oldNum - curNum).toFixed(2)) : 0;
  const savingsText = savingsNum >= 5 ? fmtBRL(savingsNum) : '';

  const cleanTitle = String(deal.title || 'Oferta Verificada')
    .replace(/\((?:API|Ao Vivo|Oficial)\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const shortTitle = cleanTitle.split(/\s+/).slice(0, 7).join(' ');

  const siteUrl = String(opts.siteUrl || process.env.PUBLIC_SITE_URL || 'https://precosmart.pages.dev').replace(/\/+$/, '');
  const rawAff = String(deal.affiliateUrl || deal.url || '').trim();
  const directOfferUrl = /^https:\/\/[^\s]+$/i.test(rawAff) && !/precosmart\.pages\.dev/i.test(rawAff) ? rawAff : '';

  // FB1: Links clicáveis diretos + gatilho Comment-to-DM oficial da Meta (sem "Link na Bio")
  const linkLines = directOfferUrl
    ? [
        `🛒 Garanta direto na loja oficial: ${directOfferUrl}`,
        `🔎 Vitrine completa + Grupo VIP Grátis no WhatsApp: ${siteUrl}`,
        `📩 Comente "QUERO" ou "LINK" para receber a vitrine e o Grupo VIP direto no Messenger!`
      ]
    : [
        `🛒 Confira essa oferta e entre GRÁTIS no Grupo VIP do WhatsApp: ${siteUrl}`,
        `📩 Comente "QUERO" ou "LINK" para receber o acesso direto no Messenger na hora!`
      ];
  markFbAgent(state, 'FB1_link_conversion_architect', 'OK', directOfferUrl ? 'Link direto da oferta + Vitrine/VIP clicáveis' : 'Link clicável direto da Vitrine + Grupo VIP', nowIso);

  // FB2: Gancho nativo de compartilhamento e comentários (rotação anti-repetição)
  const pool = FB_HOOK_METHODS.filter((m) => m.id !== state.lastMethodId);
  const method = pool[(state.totalPosts || 0) % pool.length] || FB_HOOK_METHODS[0];
  const ctx = { shortTitle, cleanTitle, store, storePrepEm: storePrepEm(store), priceText, oldText, discPct, savingsText };
  const opener = method.opener(ctx);
  const question = method.question(ctx);
  markFbAgent(state, 'FB2_algorithm_hook_copywriter', 'OK', `Método ${method.id} (foco em compartilhamentos + comentários)`, nowIso);

  // FB3: Adaptação Reels/Descoberta Facebook
  const fbReelTitle = discPct >= 10
    ? `${shortTitle} (-${discPct}% OFF por ${priceText})`
    : `${shortTitle} por ${priceText}`;
  markFbAgent(state, 'FB3_reels_crosspost_director', 'OK', `Título curto Reels FB (${fbReelTitle.length} chars)`, nowIso);

  // FB4: 3 a 5 hashtags limpas para Facebook
  const hashtags = buildFacebookNativeHashtags(deal, opts.niche);
  markFbAgent(state, 'FB4_hashtag_seo_specialist', 'OK', `${hashtags.length} hashtags limpas (${hashtags.join(' ')})`, nowIso);

  const priceBlock = oldText
    ? `📉 De ${oldText} por ${priceText}${discPct >= 10 ? ` (-${discPct}% OFF)` : ''}`
    : `🏷️ Hoje por ${priceText}`;

  const lines = [
    opener,
    '',
    `🛍️ ${cleanTitle}`,
    `🏪 Loja oficial: ${store}`,
    priceBlock,
    savingsText ? `💰 Economia imediata: ${savingsText}` : '',
    '',
    ...linkLines,
    '',
    question,
    '🤝 Divulgação como afiliado oficial: você não paga nada a mais por isso e apoia a página! Preços sujeitos à alteração na loja.',
    '',
    hashtags.join(' ')
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));

  const caption = lines.join('\n').trim();

  // FB5: Auditor QA nativo do Facebook
  const qa = auditFacebookPostCopy(caption, hashtags);
  if (!qa.ok) {
    markFbAgent(state, 'FB5_quality_memory_auditor', 'BLOQUEADO', `Reprovado QA FB: ${qa.issues.join(', ')}`, nowIso);
    if (persist) {
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      writeJsonAtomicSync(statePath, state, 2);
    }
    return { ok: false, issues: qa.issues, methodId: method.id };
  }

  markFbAgent(state, 'FB5_quality_memory_auditor', 'OK', `7/7 travas FB aprovadas (link clicável, ${qa.hashtagCount} tags, zero "Link na Bio")`, nowIso);
  state.totalPosts = (state.totalPosts || 0) + 1;
  state.lastMethodId = method.id;
  state.lastTitle = cleanTitle;
  if (persist) {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    writeJsonAtomicSync(statePath, state, 2);
  }

  return {
    ok: true,
    caption,
    fbReelTitle,
    hashtags,
    methodId: method.id,
    directOfferUrl: directOfferUrl || siteUrl,
    agentsActive: FACEBOOK_GROWTH_AGENTS.length
  };
}

function buildFacebookAgentsStatusReport(statePath = DEFAULT_FB_AGENTS_STATE_PATH) {
  const st = loadFacebookAgentsState(statePath);
  const lines = [
    `📘 *5 AGENTES ESPECIALIZADOS EM FACEBOOK — PREÇOS SMART*`,
    `📊 Posts adaptados: *${st.totalPosts || 0}* • Último método: \`${st.lastMethodId || 'aguardando'}\``,
    ``
  ];
  for (const meta of FACEBOOK_GROWTH_AGENTS) {
    const a = st.agents?.[meta.id] || { lastStatus: 'STANDBY', lastDetail: meta.focus };
    lines.push(`• *${meta.id.slice(0, 3)}. ${meta.name}* [${a.lastStatus}] — ${a.lastDetail}`);
  }
  return lines.join('\n');
}

module.exports = {
  FACEBOOK_GROWTH_AGENTS,
  FB_HOOK_METHODS,
  DEFAULT_FB_AGENTS_STATE_PATH,
  loadFacebookAgentsState,
  buildFacebookNativeHashtags,
  auditFacebookPostCopy,
  runFacebookGrowthAgents,
  buildFacebookAgentsStatusReport
};
