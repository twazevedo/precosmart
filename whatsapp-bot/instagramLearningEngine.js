/**
 * @file instagramLearningEngine.js — Motor Multiagente de Crescimento Orgânico (Instagram PreçoSmart)
 * @description Implementa integralmente o PROTOCOLO GLOBAL — AGENTES PREÇO SMART (INSTAGRAM ORGÂNICO):
 *  1. Regra Anti-Repetição (lê `data/learning_memory.json`, bloqueia quarentena e repetições imediatas)
 *  2. Registro de Sucesso com Padrão Validado + 1 mudança controlada por rodada (nunca congela)
 *  3. Classificação de Erros Tipo A (Técnico com fallback imediato, quarentena e pausa em rate-limit)
 *     e Tipo B (Performance -> `SATURADO_OU_FRACO` + nova hipótese)
 *  4. Regra de Renovação Contínua (20%–30% de testes inéditos + arquivamento após 3 ciclos estagnados)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { readJsonSafeSync, writeJsonAtomicSync } = require('./atomicFile');

const DEFAULT_MEMORY_PATH = path.join(__dirname, 'data', 'learning_memory.json');
const MAX_HISTORY = 120;

const DEFAULT_SEED_MEMORY = {
  metodos_em_quarentena: [
    {
      metodo_id: 'legenda_link_direto_v1',
      agente: 'criador',
      status: 'FRACO_OU_ERRO',
      tipo: 'performance',
      motivo: 'Alcance abaixo da media quando empurra link logo na primeira linha',
      bloqueado_ate: '2027-01-10'
    }
  ],
  metodos_validados: [
    {
      metodo_id: 'comparativo_de_por_carrossel_v2',
      agente: 'estrategista',
      status: 'SUCESSO',
      o_que_funcionou: 'Slide 1 focado em economia real sem parecer propaganda',
      proxima_evolucao: 'Testar o mesmo angulo em formato Reels curto de 7 a 10 segundos'
    }
  ],
  historico_execucoes: []
};

function sanitizePublicStoreName(rawStore) {
  const cleaned = String(rawStore || '')
    .replace(/\s*\(\s*(?:api|scraper|feed|bot|crawler|webhook|sync|auto|ao\s*vivo|live|mirror|cache)\s*\)\s*/gi, ' ')
    .replace(/\b(?:api|scraper|crawler|webhook)\b/gi, ' ')
    .replace(/\s*\(\s*\)\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || 'Loja Parceira Oficial';
}

function storePrepEm(store) {
  return /^(?:mercado\s*livre|aliexpress|carrefour|ponto|extra|casas\s*bahia\s*online)/i.test(String(store || '').trim())
    ? `no ${store}`
    : `na ${store}`;
}

function storePrepDe(store) {
  return /^(?:mercado\s*livre|aliexpress|carrefour|ponto|extra)/i.test(String(store || '').trim())
    ? `do ${store}`
    : `da ${store}`;
}

function buildBioAndDisclosureBlock(ctx) {
  return [
    `👇 Quer o link agora antes de acabar?`,
    `💬 Comente "QUERO" ou "LINK" que eu te mando o acesso direto no Direct na hora!`,
    `🔗 LINK DO PRODUTO NA BIO: ${ctx.siteDisplay} (Vitrine + Grupo VIP Grátis no WhatsApp!)`,
    `🤝 Divulgação como afiliado oficial: você não paga nada a mais por isso e apoia o perfil! Preços sujeitos à alteração na loja.`
  ];
}

/**
 * Catálogo de estratégias orgânicas (sem link na 1ª linha, foco em alcance, salvamento e comentário).
 * Cada método possui variações controladas para evoluir sem congelar no mesmo texto.
 */
const METHOD_CATALOG = [
  {
    metodo_id: 'comparativo_de_por_carrossel_v2',
    agente: 'estrategista',
    formato: 'comparativo_economia_real',
    variacoes: [
      { id: 'cta_salvamento', cta: 'Salva esse post pra não perder essa referência de preço quando for comprar!' },
      { id: 'cta_comentario_preco', cta: 'Você já tinha visto esse modelo nesse valor? Comenta aqui embaixo!' },
      { id: 'cta_duelo_amigo', cta: 'Manda pra aquela pessoa que tava esperando baixar o preço!' }
    ],
    buildCaption: (ctx, variacao) => {
      const econLine = ctx.savingsStr
        ? `Quase ${ctx.savingsStr} a menos do valor normal hoje.`
        : `Um dos menores valores registrados hoje ${storePrepEm(ctx.store)}.`;
      return [
        `Olha a diferença real de preço que apareceu no radar hoje 👇`,
        ``,
        `🛒 ${ctx.title}`,
        ctx.oldPrice && ctx.price
          ? `Antes: ${ctx.oldPrice}  ➜  Hoje: ${ctx.price}${ctx.discountPercent >= 5 ? ` (-${ctx.discountPercent}% OFF)` : ''}`
          : `Valor atual: ${ctx.price || 'Em oferta'}`,
        `💡 ${econLine}`,
        ctx.coupon ? `🎟️ Cupom disponível: ${ctx.coupon}` : null,
        `🏪 Loja oficial: ${ctx.store}`,
        ``,
        `💬 ${variacao.cta}`,
        ...buildBioAndDisclosureBlock(ctx),
        ``,
        `#economia #comparativodeprecos #achadinhos #ofertasreais #precosmart #publi #afiliado`
      ].filter((l) => l !== null).join('\n');
    }
  },
  {
    metodo_id: 'curiosidade_economia_real_v1',
    agente: 'criador',
    formato: 'gancho_curiosidade_salvamento',
    variacoes: [
      { id: 'pergunta_direta', cta: 'Vale a pena nesse valor ou ainda tá caro? Quero saber sua opinião nos comentários!' },
      { id: 'salve_referencia', cta: 'Salva esse achado pra comparar antes de fechar sua próxima compra.' }
    ],
    buildCaption: (ctx, variacao) => {
      return [
        `Muita gente ainda paga preço cheio nisso sem saber que caiu hoje... 👀`,
        ``,
        `Olha essa oferta de ${ctx.shortTitle} (${ctx.store}) que deu uma bela recuada hoje:`,
        ctx.oldPrice && ctx.price
          ? `📉 De ${ctx.oldPrice} caiu para ${ctx.price}${ctx.discountPercent >= 5 ? ` (${ctx.discountPercent}% abaixo)` : ''}`
          : `🏷️ Hoje saindo por ${ctx.price || 'valor promocional'}`,
        ctx.savingsStr ? `💸 Economia real no bolso: ${ctx.savingsStr}` : null,
        ctx.coupon ? `🎟️ Código ativo na loja: ${ctx.coupon}` : null,
        ``,
        `💬 ${variacao.cta}`,
        ...buildBioAndDisclosureBlock(ctx),
        ``,
        `#dicasdecompra #achadosdodia #promocoes #economizar #precosmart #publi #afiliado`
      ].filter((l) => l !== null).join('\n');
    }
  },
  {
    metodo_id: 'duelo_custo_beneficio_v1',
    agente: 'estrategista',
    formato: 'analise_custo_beneficio',
    variacoes: [
      { id: 'nota_0_a_10', cta: 'De 0 a 10, que nota você dá pro custo-benefício desse produto hoje?' },
      { id: 'voce_compraria', cta: 'Você levaria hoje ou esperaria baixar mais? Responde aqui!' }
    ],
    buildCaption: (ctx, variacao) => {
      return [
        `Por que esse item ${storePrepDe(ctx.store)} entrou no radar de custo-benefício hoje? 🎯`,
        ``,
        `📦 Produto: ${ctx.title}`,
        ctx.oldPrice && ctx.price
          ? `💰 Preço normal: ${ctx.oldPrice} | Preço de hoje: ${ctx.price}`
          : `💰 Preço identificado: ${ctx.price || 'Em promoção'}`,
        ctx.discountPercent >= 5
          ? `🔥 Diferença de ${ctx.discountPercent}%${ctx.savingsStr ? ` (economia de ${ctx.savingsStr})` : ''} em relação ao valor anterior`
          : (ctx.savingsStr ? `💸 Economia de ${ctx.savingsStr}` : null),
        ctx.coupon ? `🎟️ Ainda aceita o cupom: ${ctx.coupon}` : null,
        ``,
        `✅ Produto original direto da loja oficial (${ctx.store})`,
        `✅ Monitorado pelo radar PreçoSmart para evitar "metade do dobro"`,
        ``,
        `👇 ${variacao.cta}`,
        ...buildBioAndDisclosureBlock(ctx),
        ``,
        `#custobeneficio #comprainteligente #ofertas #descontos #precosmart #publi #afiliado`
      ].filter((l) => l !== null).join('\n');
    }
  },
  {
    metodo_id: 'checklist_compra_inteligente_v1',
    agente: 'criador',
    formato: 'checklist_utilidade_salvamento',
    variacoes: [
      { id: 'salvar_checklist', cta: 'Salva esse post no seu perfil para consultar o preço de referência depois!' },
      { id: 'compartilhar_grupo', cta: 'Envia pra quem tá montando lista de compras pra começar o ano economizando!' }
    ],
    buildCaption: (ctx, variacao) => {
      return [
        `Antes de comprar ${ctx.shortTitle}, confere esse preço de referência de hoje ✅`,
        ``,
        `1️⃣ Loja verificada: ${ctx.store}`,
        ctx.oldPrice && ctx.price
          ? `2️⃣ Queda real: de ${ctx.oldPrice} por ${ctx.price}${ctx.discountPercent >= 5 ? ` (-${ctx.discountPercent}%)` : ''}`
          : `2️⃣ Valor monitorado hoje: ${ctx.price || 'Em oferta'}`,
        ctx.savingsStr
          ? `3️⃣ Diferença no bolso: ${ctx.savingsStr} de economia imediata`
          : `3️⃣ Conferido hoje sem preço inflado`,
        ctx.coupon ? `🎟️ Bônus: cupom ${ctx.coupon} ativo na loja` : null,
        ``,
        `📌 ${variacao.cta}`,
        ...buildBioAndDisclosureBlock(ctx),
        ``,
        `#comprainteligente #dica #economia #saldaodeanonovo #precosmart #publi #afiliado`
      ].filter((l) => l !== null).join('\n');
    }
  },
  {
    metodo_id: 'radar_alerta_silencioso_v1',
    agente: 'analista',
    formato: 'alerta_radar_comunidade',
    variacoes: [
      { id: 'comentar_categoria', cta: 'Qual categoria você quer ver mais aqui no perfil: Hardware, Moda, Casa ou Beleza?' },
      { id: 'comentar_produto', cta: 'Qual produto você tá esperando cair o preço? Comenta que a gente coloca no radar!' }
    ],
    buildCaption: (ctx, variacao) => {
      return [
        `Alerta do radar (${ctx.timeBR}): queda registrada ${storePrepEm(ctx.store)} ⚡`,
        ``,
        `🛒 ${ctx.title}`,
        ctx.oldPrice && ctx.price
          ? `📉 Saiu de ${ctx.oldPrice} para ${ctx.price}${ctx.discountPercent >= 5 ? ` (-${ctx.discountPercent}% OFF)` : ''}`
          : `🏷️ Registrado por ${ctx.price || 'preço promocional'}`,
        ctx.savingsStr ? `💰 Economia real: ${ctx.savingsStr}` : null,
        ctx.coupon ? `🎟️ Cupom: ${ctx.coupon}` : null,
        ``,
        `💬 ${variacao.cta}`,
        ...buildBioAndDisclosureBlock(ctx),
        ``,
        `#radardeprecos #promocao #desconto #achadinhos #precosmart #publi #afiliado`
      ].filter((l) => l !== null).join('\n');
    }
  }
];

function formatDateISO(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseBlockUntilMs(val) {
  if (!val) return 0;
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.parse(`${s}T23:59:59Z`);
  }
  const ts = Date.parse(s);
  return Number.isFinite(ts) ? ts : 0;
}

function loadLearningMemory(memoryPath = DEFAULT_MEMORY_PATH) {
  const loaded = readJsonSafeSync(memoryPath, null);
  if (!loaded || typeof loaded !== 'object') {
    const fresh = JSON.parse(JSON.stringify(DEFAULT_SEED_MEMORY));
    try {
      fs.mkdirSync(path.dirname(memoryPath), { recursive: true });
      writeJsonAtomicSync(memoryPath, fresh, 2);
    } catch (_) {}
    return fresh;
  }
  return {
    metodos_em_quarentena: Array.isArray(loaded.metodos_em_quarentena) ? loaded.metodos_em_quarentena : [],
    metodos_validados: Array.isArray(loaded.metodos_validados) ? loaded.metodos_validados : [],
    historico_execucoes: Array.isArray(loaded.historico_execucoes) ? loaded.historico_execucoes : [],
    rate_limit_pausa_ate: loaded.rate_limit_pausa_ate || null
  };
}

function saveLearningMemory(memory, memoryPath = DEFAULT_MEMORY_PATH) {
  const sanitized = {
    metodos_em_quarentena: Array.isArray(memory.metodos_em_quarentena) ? memory.metodos_em_quarentena : [],
    metodos_validados: Array.isArray(memory.metodos_validados) ? memory.metodos_validados : [],
    historico_execucoes: (Array.isArray(memory.historico_execucoes) ? memory.historico_execucoes : []).slice(-MAX_HISTORY)
  };
  if (memory.rate_limit_pausa_ate) {
    sanitized.rate_limit_pausa_ate = memory.rate_limit_pausa_ate;
  }
  fs.mkdirSync(path.dirname(memoryPath), { recursive: true });
  writeJsonAtomicSync(memoryPath, sanitized, 2);
  return sanitized;
}

function isMethodQuarantined(memory, metodoId, nowMs = Date.now()) {
  const q = (memory.metodos_em_quarentena || []).find((m) => m && m.metodo_id === metodoId);
  if (!q) return false;
  if (q.status === 'ARQUIVADO') return true;
  const untilMs = parseBlockUntilMs(q.bloqueado_ate);
  if (untilMs > 0) return nowMs <= untilMs;
  return q.status === 'SATURADO_OU_FRACO' || q.status === 'FRACO_OU_ERRO';
}

function isInstagramRateLimited(memoryPath = DEFAULT_MEMORY_PATH, nowMs = Date.now()) {
  const mem = loadLearningMemory(memoryPath);
  if (!mem.rate_limit_pausa_ate) return { paused: false, until: null };
  const untilMs = Date.parse(mem.rate_limit_pausa_ate);
  if (Number.isFinite(untilMs) && nowMs < untilMs) {
    return { paused: true, until: mem.rate_limit_pausa_ate };
  }
  return { paused: false, until: null };
}

/**
 * Regra 4: Arquiva automaticamente métodos que tiveram 3 ciclos seguidos sem crescimento real.
 */
function archiveStagnantMethods(memory, now = new Date()) {
  const hist = memory.historico_execucoes || [];
  const byMethod = new Map();
  for (const h of hist) {
    if (!h?.metodo_id) continue;
    if (!byMethod.has(h.metodo_id)) byMethod.set(h.metodo_id, []);
    byMethod.get(h.metodo_id).push(h);
  }

  let changed = false;
  for (const [metodoId, runs] of byMethod.entries()) {
    if (runs.length < 3) continue;
    const last3 = runs.slice(-3);
    const noGrowth = last3.every((r) => r.status === 'SATURADO_OU_FRACO' || r.crescimento_real === false);
    if (noGrowth && !isMethodQuarantined(memory, metodoId, now.getTime())) {
      const until = new Date(now.getTime() + 21 * 86400000);
      memory.metodos_em_quarentena.push({
        metodo_id: metodoId,
        agente: last3[last3.length - 1].agente || 'estrategista',
        status: 'ARQUIVADO',
        tipo: 'performance',
        motivo: 'Arquivado automaticamente após 3 ciclos seguidos sem crescimento real (Regra 4)',
        bloqueado_ate: formatDateISO(until)
      });
      memory.metodos_validados = (memory.metodos_validados || []).filter((v) => v.metodo_id !== metodoId);
      changed = true;
    }
  }
  return changed;
}

/**
 * Regra 1 + Regra 2.2 + Regra 4:
 * Seleciona o próximo método permitido (nunca em quarentena, nunca repetindo falha ou último ciclo,
 * garantindo 20%–30% de testes inéditos e 1 mudança controlada em padrões validados).
 */
function selectNextInstagramMethod({ memoryPath = DEFAULT_MEMORY_PATH, now = new Date() } = {}) {
  const memory = loadLearningMemory(memoryPath);
  const nowMs = now.getTime();
  if (archiveStagnantMethods(memory, now)) {
    saveLearningMemory(memory, memoryPath);
  }

  const hist = memory.historico_execucoes || [];
  const recentIds = new Set(hist.slice(-2).map((h) => h.metodo_id).filter(Boolean));
  const usedIds = new Set(hist.map((h) => h.metodo_id).filter(Boolean));
  const validatedIds = new Set((memory.metodos_validados || []).map((v) => v.metodo_id));

  // Métodos elegíveis fora da quarentena e que não falharam na última execução própria
  const failedRecently = new Set(
    hist
      .slice(-6)
      .filter((h) => h.status === 'ERRO_TECNICO' || h.status === 'SATURADO_OU_FRACO' || h.status === 'FRACO_OU_ERRO')
      .map((h) => h.metodo_id)
  );

  const allowed = METHOD_CATALOG.filter(
    (m) => !isMethodQuarantined(memory, m.metodo_id, nowMs) && !failedRecently.has(m.metodo_id)
  );
  const pool = allowed.length > 0
    ? allowed
    : METHOD_CATALOG.filter((m) => !isMethodQuarantined(memory, m.metodo_id, nowMs));

  const nonRecent = pool.filter((m) => !recentIds.has(m.metodo_id));
  const candidates = nonRecent.length > 0 ? nonRecent : pool;

  // Regra 4: pelo menos 20%–30% das execuções (1 a cada 4 rodadas, ou quando há inéditos sem rodar) testam método inédito
  const novelCandidates = candidates.filter((m) => !usedIds.has(m.metodo_id) && !validatedIds.has(m.metodo_id));
  const novelCountSoFar = hist.filter((h) => h.modo === 'INEDITO').length;
  const novelRatio = hist.length > 0 ? novelCountSoFar / hist.length : 0;
  const shouldForceNovel = novelCandidates.length > 0 && (hist.length === 0 || novelRatio < 0.28 || hist.length % 4 === 0);

  let chosen = null;
  let modo = 'EXPLORACAO';
  let motivoEscolha = '';

  if (shouldForceNovel) {
    chosen = novelCandidates[0];
    modo = 'INEDITO';
    motivoEscolha = 'Regra de renovação contínua (20%–30% métodos inéditos anti-estagnação)';
  } else {
    const validatedPool = candidates.filter((m) => validatedIds.has(m.metodo_id));
    if (validatedPool.length > 0) {
      chosen = validatedPool[0];
      modo = 'EVOLUCAO_VALIDADA';
      motivoEscolha = 'Padrão validado mantido em essência com 1 mudança controlada de variação';
    } else if (novelCandidates.length > 0) {
      chosen = novelCandidates[0];
      modo = 'INEDITO';
      motivoEscolha = 'Teste de método inédito para descoberta de novo ângulo orgânico';
    } else {
      chosen = candidates[0] || METHOD_CATALOG[0];
      modo = 'ROTACAO_ANTIRREPETICAO';
      motivoEscolha = 'Rotação anti-repetição entre estratégias livres de quarentena';
    }
  }

  // Escolhe 1 variação controlada diferente da última usada por este mesmo método
  const lastVarForMethod = [...hist]
    .reverse()
    .find((h) => h.metodo_id === chosen.metodo_id)?.variacao_controlada;
  const variacao =
    chosen.variacoes.find((v) => v.id !== lastVarForMethod) || chosen.variacoes[0];

  const nextEvolution =
    chosen.variacoes.find((v) => v.id !== variacao.id)?.id || 'testar_novo_angulo_visual';

  return {
    method: chosen,
    metodo_id: chosen.metodo_id,
    agente: chosen.agente,
    formato: chosen.formato,
    modo,
    variacao_controlada: variacao.id,
    variacao_obj: variacao,
    motivo_escolha: motivoEscolha,
    o_que_mudou_proximo_ciclo: `Próximo ciclo alternará para outro método livre ou variação controlada (${nextEvolution}) mantendo quarentena ativa.`
  };
}

function parseBRLNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val || '').replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  if (cleaned.includes(',')) return parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
  return parseFloat(cleaned) || 0;
}

function buildOrganicCaptionWithMethod(selection, deal = {}, env = process.env) {
  const siteUrl = String(env.PUBLIC_SITE_URL || 'https://precosmart.pages.dev').trim().replace(/\/+$/, '');
  const siteDisplay = siteUrl.replace(/^https?:\/\//i, '');
  const title = String(deal.title || 'Achado Verificado PreçoSmart').trim();
  const shortTitle = title.split(/\s+/).slice(0, 6).join(' ');
  const store = sanitizePublicStoreName(deal.store);
  const textRaw = String(deal.text || deal.formattedText || '');
  const priceMatch = textRaw.match(/POR(?:\s+APENAS)?:\s*\*?(R\$\s*[\d.,]+)|POR\s+\*?(R\$\s*[\d.,]+)/i);
  const oldMatch = textRaw.match(/De\s+~?(R\$\s*[\d.,]+)~/i);
  const discMatch = textRaw.match(/-\s*(\d{1,2})%\s*OFF/i);
  const couponMatch = textRaw.match(/Cupom:\*?\s*`([^`]+)`/i);

  const price = deal.price || (priceMatch ? (priceMatch[1] || priceMatch[2]) : '');
  const oldPrice = deal.oldPrice || (oldMatch ? oldMatch[1] : '');
  const curNum = parseBRLNumber(price);
  const oldNum = parseBRLNumber(oldPrice);
  const discountPercent =
    Number(deal.discountPercent) ||
    (discMatch ? Number(discMatch[1]) : 0) ||
    (oldNum > curNum && curNum > 0 ? Math.round(((oldNum - curNum) / oldNum) * 100) : 0);
  const savingsNum = oldNum > curNum && curNum > 0 ? Number((oldNum - curNum).toFixed(2)) : 0;
  const savingsStr = savingsNum >= 5
    ? savingsNum.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : '';
  const coupon = deal.coupon || (couponMatch ? couponMatch[1] : '');
  const timeBR = new Date().toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit'
  });

  const caption = selection.method.buildCaption(
    { title, shortTitle, store, price, oldPrice, discountPercent, savingsStr, coupon, siteDisplay, timeBR },
    selection.variacao_obj
  );

  return { caption, price, oldPrice, discountPercent, savingsStr, coupon };
}

function recordExecutionSuccess({
  memoryPath = DEFAULT_MEMORY_PATH,
  metodo_id,
  agente = 'criador',
  modo = 'EXPLORACAO',
  variacao_controlada = '',
  contexto = '',
  metrica_subiu = 'publicacao_aprovada_api',
  o_que_funcionou = '',
  proxima_evolucao = '',
  promoteToValidated = false,
  now = new Date()
}) {
  const memory = loadLearningMemory(memoryPath);
  const oQueMudou =
    proxima_evolucao ||
    `Manter essência de ${metodo_id} e testar 1 mudança controlada na próxima aparição sem repetir imediatamente.`;

  memory.historico_execucoes.push({
    timestamp: now.toISOString(),
    metodo_id,
    agente,
    modo,
    variacao_controlada,
    status: 'SUCESSO',
    contexto,
    metrica_subiu,
    motivo_sucesso: o_que_funcionou || `Execução limpa com variação ${variacao_controlada}`,
    crescimento_real: true,
    o_que_mudou_proximo_ciclo: oQueMudou
  });

  if (promoteToValidated) {
    const existing = memory.metodos_validados.find((v) => v.metodo_id === metodo_id);
    if (existing) {
      existing.status = 'SUCESSO';
      if (o_que_funcionou) existing.o_que_funcionou = o_que_funcionou;
      existing.proxima_evolucao = oQueMudou;
    } else {
      memory.metodos_validados.push({
        metodo_id,
        agente,
        status: 'SUCESSO',
        o_que_funcionou: o_que_funcionou || `Métrica em alta: ${metrica_subiu}`,
        proxima_evolucao: oQueMudou
      });
    }
    memory.metodos_em_quarentena = memory.metodos_em_quarentena.filter((q) => q.metodo_id !== metodo_id);
  }

  return saveLearningMemory(memory, memoryPath);
}

function recordTechnicalFailure({
  memoryPath = DEFAULT_MEMORY_PATH,
  metodo_id,
  agente = 'publicador',
  causa_provavel = 'erro_tecnico',
  novo_metodo_tentado = 'fallback_proxima_fonte',
  isRateLimit = false,
  cooldownHours = 24,
  now = new Date()
}) {
  const memory = loadLearningMemory(memoryPath);
  const blockHours = isRateLimit ? Math.max(cooldownHours, 12) : cooldownHours;
  const untilDate = new Date(now.getTime() + blockHours * 3600000);
  const oQueMudou = isRateLimit
    ? `Rate-limit detectado: publicação pausada até ${untilDate.toISOString()} com intervalo ampliado.`
    : `Método ${metodo_id} em quarentena até ${formatDateISO(untilDate)}; fallback imediato: ${novo_metodo_tentado}.`;

  if (isRateLimit) {
    memory.rate_limit_pausa_ate = untilDate.toISOString();
  }

  memory.metodos_em_quarentena = memory.metodos_em_quarentena.filter((q) => q.metodo_id !== metodo_id);
  memory.metodos_em_quarentena.push({
    metodo_id,
    agente,
    status: 'FRACO_OU_ERRO',
    tipo: 'tecnico',
    motivo: causa_provavel,
    bloqueado_ate: formatDateISO(untilDate)
  });

  memory.historico_execucoes.push({
    timestamp: now.toISOString(),
    metodo_id,
    agente,
    status: 'ERRO_TECNICO',
    tipo_erro: 'Tipo A — Técnico',
    causa_provavel,
    novo_metodo_tentado,
    crescimento_real: false,
    o_que_mudou_proximo_ciclo: oQueMudou
  });

  return saveLearningMemory(memory, memoryPath);
}

function recordPerformanceFailure({
  memoryPath = DEFAULT_MEMORY_PATH,
  metodo_id,
  agente = 'analista',
  motivo = 'Alcance/engajamento abaixo da média',
  nova_hipotese = 'Trocar gancho por curiosidade + economia real sem link no início',
  cooldownDays = 14,
  now = new Date()
}) {
  const memory = loadLearningMemory(memoryPath);
  const untilDate = new Date(now.getTime() + cooldownDays * 86400000);

  memory.metodos_validados = memory.metodos_validados.filter((v) => v.metodo_id !== metodo_id);
  memory.metodos_em_quarentena = memory.metodos_em_quarentena.filter((q) => q.metodo_id !== metodo_id);
  memory.metodos_em_quarentena.push({
    metodo_id,
    agente,
    status: 'SATURADO_OU_FRACO',
    tipo: 'performance',
    motivo,
    nova_hipotese,
    bloqueado_ate: formatDateISO(untilDate)
  });

  memory.historico_execucoes.push({
    timestamp: now.toISOString(),
    metodo_id,
    agente,
    status: 'SATURADO_OU_FRACO',
    tipo_erro: 'Tipo B — Performance',
    causa_provavel: motivo,
    nova_hipotese,
    crescimento_real: false,
    o_que_mudou_proximo_ciclo: `Padrão ${metodo_id} bloqueado até ${formatDateISO(untilDate)}. Nova hipótese: ${nova_hipotese}`
  });

  return saveLearningMemory(memory, memoryPath);
}

function buildLearningMemorySummary(memoryPath = DEFAULT_MEMORY_PATH) {
  const mem = loadLearningMemory(memoryPath);
  const rate = isInstagramRateLimited(memoryPath);
  const lastRun = mem.historico_execucoes[mem.historico_execucoes.length - 1] || null;
  const nextSel = selectNextInstagramMethod({ memoryPath });

  const lines = [
    `🧠 *MEMÓRIA ORGÂNICA INSTAGRAM — PREÇOSMART*`,
    ``,
    `⛔ *Em quarentena (${mem.metodos_em_quarentena.length}):*`,
    ...(mem.metodos_em_quarentena.length
      ? mem.metodos_em_quarentena.map((q) => `• \`${q.metodo_id}\` (${q.tipo}) até ${q.bloqueado_ate || 'revisão'} — ${q.motivo}`)
      : ['• Nenhum']),
    ``,
    `✅ *Padrões validados (${mem.metodos_validados.length}):*`,
    ...(mem.metodos_validados.length
      ? mem.metodos_validados.map((v) => `• \`${v.metodo_id}\` — ${v.o_que_funcionou}`)
      : ['• Nenhum']),
    ``,
    `📊 *Execuções registradas:* ${mem.historico_execucoes.length}${rate.paused ? ` • ⏸️ Pausado por rate-limit até ${rate.until}` : ''}`,
    lastRun ? `🕒 *Último ciclo:* \`${lastRun.metodo_id}\` (${lastRun.status}) → ${lastRun.o_que_mudou_proximo_ciclo}` : `🕒 *Último ciclo:* aguardando 1ª publicação`,
    `🚀 *Próximo método selecionado:* \`${nextSel.metodo_id}\` (${nextSel.modo} • variação \`${nextSel.variacao_controlada}\`)`
  ];
  return lines.join('\n');
}

module.exports = {
  DEFAULT_MEMORY_PATH,
  METHOD_CATALOG,
  loadLearningMemory,
  saveLearningMemory,
  isMethodQuarantined,
  isInstagramRateLimited,
  selectNextInstagramMethod,
  sanitizePublicStoreName,
  buildOrganicCaptionWithMethod,
  recordExecutionSuccess,
  recordTechnicalFailure,
  recordPerformanceFailure,
  buildLearningMemorySummary
};
