/**
 * @file categoryAgents.js — Agentes Coordenados por Categoria da Comunidade PreçoSmart
 * @description Gerencia 1 agente dedicado para cada grupo de categoria da Comunidade VIP no WhatsApp:
 *  - agente-moda-calcados    (Moda & Calçados)
 *  - agente-hardware-gamer   (Hardware & PC Gamer)
 *  - agente-casa-eletro      (Casa & Eletrodomésticos)
 *  - agente-beleza-cuidados  (Beleza & Cuidados)
 *  - agente-shopee-cupons    (Achados Shopee & Cupons)
 *
 * Garantias anti-conflito e anti-ban:
 *  1. Classificação determinística em no máximo 1 categoria principal (zero envio cruzado errado).
 *  2. Lista unificada de JIDs próprios (main VIP + 5 categorias + hubs da Comunidade + duplicados)
 *     para BLOQUEAR 100% de loops de espelhamento no bot.js.
 *  3. Rate limit independente por grupo (teto por hora + cooldown mínimo por grupo) sob um teto
 *     global único, garantindo que os agentes nunca disputem o socket nem sobrecarreguem o WhatsApp.
 *  4. Rodapé automático opcional com o link oficial da Vitrine Web (`PUBLIC_SITE_URL`) sem alterar
 *     nem mascarar os links oficiais de afiliado dos produtos.
 */
'use strict';

const path = require('path');
const { readJsonSafeSync, writeJsonAtomicSync } = require('./atomicFile');

const CONFIG_PATH = path.join(__dirname, 'config', 'communityGroups.json');
const STATE_PATH = path.join(__dirname, 'categoryAgentsState.json');

const DEFAULT_CONFIG = {
  version: 1,
  enabled: true,
  mainVipJid: '120363428098199018@g.us',
  communityHubJids: [],
  duplicateExcludedJids: [],
  limits: {
    globalMaxMessagesPerHour: 24,
    mainVipMaxPerHour: 12,
    mainVipMinDelaySeconds: 110,
    defaultCategoryMaxPerHour: 6,
    defaultCategoryMinDelaySeconds: 240,
    interGroupDelayMs: 4500,
    maxPendingPerCategory: 4
  },
  categoryAgents: []
};

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadCommunityConfig(env = process.env, customConfigPath = CONFIG_PATH) {
  const raw = readJsonSafeSync(customConfigPath, DEFAULT_CONFIG) || DEFAULT_CONFIG;
  const envEnabled = String(env.ENABLE_COMMUNITY_CATEGORY_AGENTS ?? '').trim().toLowerCase();
  const enabled = envEnabled === 'false' || envEnabled === '0'
    ? false
    : (envEnabled === 'true' || envEnabled === '1' ? true : raw.enabled !== false);

  const limits = {
    ...DEFAULT_CONFIG.limits,
    ...(raw.limits || {})
  };

  const categoryAgents = (Array.isArray(raw.categoryAgents) ? raw.categoryAgents : []).map((ag) => {
    const envOverrideJid = ag.envJidKey ? String(env[ag.envJidKey] || '').trim() : '';
    const jid = envOverrideJid || String(ag.jid || '').trim();
    return {
      ...ag,
      jid,
      enabled: enabled && ag.enabled !== false && Boolean(jid && jid.endsWith('@g.us')),
      maxPerHour: Number(ag.maxPerHour) || limits.defaultCategoryMaxPerHour,
      minDelaySeconds: Number(ag.minDelaySeconds) || limits.defaultCategoryMinDelaySeconds
    };
  });

  return {
    version: raw.version || 1,
    enabled,
    mainVipJid: String(env.WA_GROUP_JID || raw.mainVipJid || '').split(',')[0].trim(),
    communityHubJids: Array.isArray(raw.communityHubJids) ? raw.communityHubJids.filter(Boolean) : [],
    duplicateExcludedJids: Array.isArray(raw.duplicateExcludedJids) ? raw.duplicateExcludedJids.filter(Boolean) : [],
    limits,
    categoryAgents
  };
}

// Regras de classificação (avaliadas por especificidade: loja oficial dedicada -> palavras-chave -> Shopee/cupom)
const STORE_CATEGORY_MAP = [
  { rx: /\b(terabyte|terabyteshop|kabum|pichau)\b/i, categoryId: 'hardware_gamer' },
  { rx: /\b(nike|puma|mizuno|olympikus|under\s*armour|lacoste|c&a|cea|havaianas|hope|clovis|decathlon|lauri\s*esporte|fossil)\b/i, categoryId: 'moda_calcados' },
  { rx: /\b(boticario|o\s*boticario|eudora|quem\s*disse|berenice|o\.?u\.?i|oui\s*paris|venancio|drogaria\s*venancio|farmacia|drogasil|droga\s*raia)\b/i, categoryId: 'beleza_cuidados' },
  { rx: /\b(stanley|shark\s*ninja|ninja\s*brasil|giuliana\s*flores|lego|tramontina|electrolux|brastemp|consul|mondial|arno|philco|britania|oster)\b/i, categoryId: 'casa_eletro' }
];

const KEYWORD_RULES = [
  {
    categoryId: 'hardware_gamer',
    rx: /\b(rtx\s*\d+|gtx\s*\d+|rx\s*\d{3,4}|radeon|geforce|placa\s+de\s+video|placa[\s-]*mae|processador|ryzen|intel\s+core|i[3579]-\d|ssd\b|nvme|m\.2|memoria\s+ram|ddr[45]|fonte\s+\d{3,4}w|gabinete\s+gamer|water\s*cooler|air\s*cooler|monitor\s+gamer|monitor\s+\d{2}|teclado\s+mecanico|mouse\s+gamer|headset\s+gamer|cadeira\s+gamer|pc\s+gamer|notebook|macbook|ultrabook|playstation|ps5|xbox|nintendo\s+switch|dualsense|controle\s+gamer|gpu|cpu|smartphone|iphone|galaxy\s+[asmz]|redmi|poco|motorola|tablet|ipad|kindle|smartwatch|fone\s+bluetooth|airpods|roteador\s+wi-?fi|webcam|microfone\s+condensador|placa\s+de\s+captura)\b/i
  },
  {
    categoryId: 'beleza_cuidados',
    rx: /\b(perfume|eau\s+de\s+parfum|eau\s+de\s+toilette|colonia|deo\s+colonia|body\s+splash|hidratante|creme\s+facial|serum|protetor\s+solar|shampoo|condicionador|mascara\s+capilar|oleo\s+capilar|maquiagem|batom|gloss|base\s+liquida|rimel|corretivo|blush|paleta\s+de\s+sombras|skincare|vitamina\s+[a-z]|creatina|whey\s*protein|colageno|suplemento|desodorante|escova\s+secadora|secador\s+de\s+cabelo|chapinha|prancha\s+alisadora|modelador\s+de\s+cachos|barbeador|aparador\s+de\s+pelos|depilador|esmalte|sabonete\s+facial|agua\s+micelar|malbec|floratta|lily|egeo|zaad|natura|eudora|boticario)\b/i
  },
  {
    categoryId: 'moda_calcados',
    rx: /\b(tenis|sapato|sapatenis|chinelo|sandalia|rasteirinha|bota\b|coturno|chuteira|mocassim|tamanco|camiseta|camisa\s+polo|camisa\s+social|camisa\s+de\s+time|regata|jaqueta|moletom|blusa|casaco|corta[\s-]*vento|calca\s+jeans|calca\s+legging|calca\s+jogger|bermuda|short\b|vestido|saia\b|macacao|cueca|calcinha|sutia|lingerie|pijama|meia\s+esportiva|kit\s+meias|bone\b|mochila|bolsa\s+feminina|carteira\s+de\s+couro|cinto\s+de\s+couro|oculos\s+de\s+sol|relogio\s+masculino|relogio\s+feminino|roupa\s+infantil|moda\s+fitness)\b/i
  },
  {
    categoryId: 'casa_eletro',
    rx: /\b(air\s*fryer|airfryer|fritadeira|cafeteira|nespresso|dolce\s+gusto|liquidificador|batedeira|processador\s+de\s+alimentos|mixer|sanduicheira|torradeira|chaleira\s+eletrica|panela\s+eletrica|panela\s+de\s+pressao|jogo\s+de\s+panelas|frigideira|faqueiro|garrafa\s+termica|copo\s+termico|copo\s+stanley|aspirador|robo\s+aspirador|geladeira|refrigerador|freezer|fogao|cooktop|forno\s+eletrico|micro[\s-]*ondas|maquina\s+de\s+lavar|lava\s+e\s+seca|lava[\s-]*loucas|ar[\s-]*condicionado|ventilador|climatizador|umidificador|purificador\s+de\s+agua|ferro\s+de\s+passar|vaporizador|smart\s*tv|tv\s+\d{2}|soundbar|colchao|travesseiro|jogo\s+de\s+cama|lencol|edredom|cobertor|toalha\s+de\s+banho|escrivaninha|cadeira\s+de\s+escritorio|mesa\s+de\s+jantar|sofa|guarda[\s-]*roupa|estante|parafusadeira|furadeira|kit\s+ferramentas|lavadora\s+de\s+alta\s+pressao|churrasqueira|piscina|buque|flores|lego\b)\b/i
  }
];

/**
 * Classifica uma oferta em no máximo 1 categoria principal da Comunidade PreçoSmart.
 * @returns {string|null} 'moda_calcados' | 'hardware_gamer' | 'casa_eletro' | 'beleza_cuidados' | 'shopee_cupons' | null
 */
function classifyOfferCategory(item = {}) {
  if (!item || typeof item !== 'object') return null;

  // Se o chamador já informou categoria explícita válida
  const explicit = normalizeText(item.categoryAgentId || item.communityCategory || '');
  if (['moda_calcados', 'hardware_gamer', 'casa_eletro', 'beleza_cuidados', 'shopee_cupons'].includes(explicit)) {
    return explicit;
  }

  const source = normalizeText(item.source || '');
  const store = normalizeText(item.store || '');
  const title = normalizeText(item.title || '');
  const url = String(item.url || item.affiliateUrl || '').toLowerCase();
  const text = normalizeText(item.text || item.caption || '');

  // Mensagens administrativas / avisos / enquetes não vão para grupos de categoria
  if (
    item.type === 'poll' ||
    item.isAdminAnnouncement ||
    /welcome|invite|poll|owner_report|morning_summary/.test(source)
  ) {
    return null;
  }

  // 1. Boletins de cupons, categorias Shopee ou ofertas diretamente da Shopee -> Achados Shopee & Cupons
  const isShopee =
    /\bshopee\b/i.test(store) ||
    /shopee\.com\.br|s\.shopee\.com\.br/i.test(url) ||
    /shopee|voucher|cupom|natal:/.test(source);
  if (isShopee) {
    return 'shopee_cupons';
  }

  // 2. Marcas especialistas 100% dedicadas a uma categoria (evita qualquer ambiguidade)
  for (const rule of STORE_CATEGORY_MAP) {
    if (rule.rx.test(store) || rule.rx.test(source)) {
      return rule.categoryId;
    }
  }

  // 3. Análise semântica de título (peso maior) e depois texto completo
  const primaryText = title || text.slice(0, 220);
  for (const rule of KEYWORD_RULES) {
    if (rule.rx.test(primaryText)) {
      return rule.categoryId;
    }
  }

  // LG pode ser monitor/notebook (hardware) ou TV/geladeira/ar (casa)
  if (/\blg\b/i.test(store)) {
    if (/\b(monitor|notebook|gram|ultragear)\b/i.test(`${title} ${text}`)) return 'hardware_gamer';
    return 'casa_eletro';
  }

  // 4. Segunda passada no texto completo da oferta
  if (text && text !== primaryText) {
    for (const rule of KEYWORD_RULES) {
      if (rule.rx.test(text)) {
        return rule.categoryId;
      }
    }
  }

  // 5. Fallback para AliExpress / cupons fortes -> Achados Shopee & Cupons
  if (/\baliexpress\b/i.test(store) || /aliexpress\.com/i.test(url) || /cupom\s*:/i.test(text)) {
    return 'shopee_cupons';
  }

  return null;
}

/**
 * Adiciona o rodapé limpo da Vitrine Web oficial (`PUBLIC_SITE_URL`) sem alterar links de afiliado.
 */
function appendSiteVitrineFooter(text, env = process.env) {
  const raw = String(text || '').trim();
  if (!raw) return raw;
  const siteUrl = String(env.PUBLIC_SITE_URL || env.SITE_URL || env.VITRINE_URL || '').trim().replace(/\/+$/, '');
  if (!siteUrl || !/^https?:\/\//i.test(siteUrl)) return raw;
  // Evita duplicação caso o texto já contenha o domínio do site
  const hostMatch = siteUrl.replace(/^https?:\/\//i, '').toLowerCase();
  if (raw.toLowerCase().includes(hostMatch)) return raw;
  return `${raw}\n\n🌐 *Mais ofertas verificadas no site:* ${siteUrl}`;
}

class CategoryAgentCoordinator {
  constructor(options = {}) {
    this.configPath = options.configPath || CONFIG_PATH;
    this.statePath = options.statePath || STATE_PATH;
    this.env = options.env || process.env;
    this.groupStats = new Map(); // jid -> { sentTimestamps: number[], lastSentAt: number, totalSent: number, lastTitle: string }
    this._loadState();
  }

  getConfig() {
    return loadCommunityConfig(this.env, this.configPath);
  }

  _loadState() {
    const saved = readJsonSafeSync(this.statePath, null);
    if (!saved || typeof saved !== 'object' || !saved.groups) return;
    const cutoff = Date.now() - 3600000;
    for (const [jid, st] of Object.entries(saved.groups)) {
      if (!st || typeof st !== 'object') continue;
      this.groupStats.set(jid, {
        sentTimestamps: Array.isArray(st.sentTimestamps) ? st.sentTimestamps.filter((t) => typeof t === 'number' && t > cutoff) : [],
        lastSentAt: Number(st.lastSentAt) || 0,
        totalSent: Number(st.totalSent) || 0,
        lastTitle: String(st.lastTitle || '')
      });
    }
  }

  _persistState() {
    try {
      const cutoff = Date.now() - 3600000;
      const groups = {};
      for (const [jid, st] of this.groupStats.entries()) {
        st.sentTimestamps = (st.sentTimestamps || []).filter((t) => t > cutoff);
        groups[jid] = {
          sentTimestamps: st.sentTimestamps,
          lastSentAt: st.lastSentAt || 0,
          totalSent: st.totalSent || 0,
          lastTitle: st.lastTitle || ''
        };
      }
      writeJsonAtomicSync(this.statePath, {
        v: 1,
        updatedAt: new Date().toISOString(),
        groups
      }, 0);
    } catch (_) {
      // falha de disco não interrompe o envio
    }
  }

  _getGroupState(jid, now = Date.now()) {
    let st = this.groupStats.get(jid);
    if (!st) {
      st = { sentTimestamps: [], lastSentAt: 0, totalSent: 0, lastTitle: '' };
      this.groupStats.set(jid, st);
    }
    const cutoff = now - 3600000;
    st.sentTimestamps = st.sentTimestamps.filter((t) => t > cutoff);
    return st;
  }

  /**
   * Retorna TODOS os JIDs pertencentes ao PreçoSmart (principal, 5 categorias, hubs da comunidade e duplicado)
   * para excluir 100% deles do espelhamento (zero conflito / zero eco infinito).
   */
  getAllOwnedGroupJids(mainGroupJids = []) {
    const cfg = this.getConfig();
    const set = new Set();
    for (const j of mainGroupJids) if (j) set.add(String(j).trim());
    if (cfg.mainVipJid) set.add(cfg.mainVipJid);
    for (const j of cfg.communityHubJids) if (j) set.add(j);
    for (const j of cfg.duplicateExcludedJids) if (j) set.add(j);
    for (const ag of cfg.categoryAgents) if (ag.jid) set.add(ag.jid);
    return set;
  }

  getAgentByCategoryId(categoryId) {
    const cfg = this.getConfig();
    return cfg.categoryAgents.find((a) => a.id === categoryId) || null;
  }

  getAgentByJid(jid) {
    const cfg = this.getConfig();
    return cfg.categoryAgents.find((a) => a.jid === jid) || null;
  }

  canSendToGroup(jid, { maxPerHour, minDelaySeconds, force = false } = {}, now = Date.now()) {
    if (force) return { allowed: true, waitMs: 0, reason: 'forced' };
    const st = this._getGroupState(jid, now);
    const limit = Math.max(1, Number(maxPerHour) || 6);
    if (st.sentTimestamps.length >= limit) {
      const oldest = st.sentTimestamps[0];
      const waitMs = oldest ? Math.max(5000, oldest + 3600000 - now + 1000) : 60000;
      return { allowed: false, waitMs, reason: 'group_hourly_cap' };
    }
    const minDelayMs = Math.max(0, Number(minDelaySeconds) || 0) * 1000;
    if (st.lastSentAt > 0 && now - st.lastSentAt < minDelayMs) {
      return { allowed: false, waitMs: minDelayMs - (now - st.lastSentAt), reason: 'group_cooldown' };
    }
    return { allowed: true, waitMs: 0, reason: 'ok' };
  }

  /**
   * Resolve quais grupos devem receber uma oferta sem nunca gerar conflito ou flood.
   * - Se item.targetJids foi informado explicitamente, respeita exatamente esses JIDs.
   * - Caso contrário, envia ao Grupo Geral VIP + ao 1 Agente de Categoria correspondente (se habilitado e dentro do limite).
   */
  resolveDeliveryTargets(item, mainGroupJids = [], now = Date.now()) {
    const cfg = this.getConfig();
    const targets = [];
    const skippedTargets = [];
    const seen = new Set();

    // Modo explícito (ex.: envio direcionado para 1 categoria específica)
    if (Array.isArray(item?.targetJids) && item.targetJids.length > 0) {
      for (const jid of item.targetJids) {
        const clean = String(jid || '').trim();
        if (!clean.endsWith('@g.us') || seen.has(clean)) continue;
        seen.add(clean);
        const ag = this.getAgentByJid(clean);
        const check = this.canSendToGroup(clean, {
          maxPerHour: ag ? ag.maxPerHour : cfg.limits.mainVipMaxPerHour,
          minDelaySeconds: ag ? ag.minDelaySeconds : cfg.limits.mainVipMinDelaySeconds,
          force: Boolean(item.force)
        }, now);
        if (check.allowed) {
          targets.push({
            jid: clean,
            role: ag ? 'category' : 'main',
            categoryId: ag ? ag.id : 'main_vip',
            agentCode: ag ? ag.agentCode : 'agente-grupo-vip',
            label: ag ? ag.name : 'Grupo VIP Principal'
          });
        } else {
          skippedTargets.push({ jid: clean, reason: check.reason, waitMs: check.waitMs });
        }
      }
      return { categoryId: classifyOfferCategory(item), targets, skippedTargets };
    }

    // 1. Grupo VIP Principal
    const mainList = (Array.isArray(mainGroupJids) ? mainGroupJids : []).filter((j) => j && j.endsWith('@g.us'));
    for (const mainJid of mainList) {
      if (seen.has(mainJid)) continue;
      seen.add(mainJid);
      const check = this.canSendToGroup(mainJid, {
        maxPerHour: cfg.limits.mainVipMaxPerHour,
        minDelaySeconds: cfg.limits.mainVipMinDelaySeconds,
        force: Boolean(item?.force)
      }, now);
      if (check.allowed) {
        targets.push({
          jid: mainJid,
          role: 'main',
          categoryId: 'main_vip',
          agentCode: 'agente-grupo-vip',
          label: 'Grupo VIP Principal'
        });
      } else {
        skippedTargets.push({ jid: mainJid, reason: check.reason, waitMs: check.waitMs });
      }
    }

    // 2. Agente Dedicado da Categoria correspondente (máximo 1 categoria por oferta — zero conflito!)
    const categoryId = classifyOfferCategory(item);
    if (cfg.enabled && categoryId && !item?.mainGroupOnly) {
      const ag = this.getAgentByCategoryId(categoryId);
      if (ag && ag.enabled && ag.jid && !seen.has(ag.jid)) {
        seen.add(ag.jid);
        const check = this.canSendToGroup(ag.jid, {
          maxPerHour: ag.maxPerHour,
          minDelaySeconds: ag.minDelaySeconds,
          force: Boolean(item?.force)
        }, now);
        if (check.allowed) {
          targets.push({
            jid: ag.jid,
            role: 'category',
            categoryId: ag.id,
            agentCode: ag.agentCode,
            label: ag.name
          });
        } else {
          skippedTargets.push({ jid: ag.jid, categoryId: ag.id, reason: check.reason, waitMs: check.waitMs });
        }
      }
    }

    return { categoryId, targets, skippedTargets };
  }

  recordGroupDelivery(jid, title = '', now = Date.now()) {
    if (!jid) return;
    const st = this._getGroupState(jid, now);
    st.sentTimestamps.push(now);
    st.lastSentAt = now;
    st.totalSent = (st.totalSent || 0) + 1;
    if (title) st.lastTitle = String(title).slice(0, 90);
    this._persistState();
  }

  /**
   * Identifica qual agente de categoria está mais carente de ofertas (balanceamento justo sem sobrecarga).
   */
  getLeastServedCategoryAgent(now = Date.now()) {
    const cfg = this.getConfig();
    if (!cfg.enabled) return null;
    const candidates = cfg.categoryAgents
      .filter((ag) => ag.enabled && ag.jid)
      .map((ag) => {
        const st = this._getGroupState(ag.jid, now);
        const check = this.canSendToGroup(ag.jid, {
          maxPerHour: ag.maxPerHour,
          minDelaySeconds: ag.minDelaySeconds,
          force: false
        }, now);
        return { agent: ag, hourlyCount: st.sentTimestamps.length, lastSentAt: st.lastSentAt, allowed: check.allowed };
      })
      .filter((c) => c.allowed);

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      if (a.hourlyCount !== b.hourlyCount) return a.hourlyCount - b.hourlyCount;
      return a.lastSentAt - b.lastSentAt;
    });
    return candidates[0].agent;
  }

  getStatus(now = Date.now()) {
    const cfg = this.getConfig();
    const agents = cfg.categoryAgents.map((ag) => {
      const st = this._getGroupState(ag.jid, now);
      const check = this.canSendToGroup(ag.jid, {
        maxPerHour: ag.maxPerHour,
        minDelaySeconds: ag.minDelaySeconds
      }, now);
      return {
        id: ag.id,
        agentCode: ag.agentCode,
        name: ag.name,
        jid: ag.jid,
        enabled: ag.enabled,
        hourlySent: st.sentTimestamps.length,
        maxPerHour: ag.maxPerHour,
        minDelaySeconds: ag.minDelaySeconds,
        totalSent: st.totalSent,
        lastSentAt: st.lastSentAt ? new Date(st.lastSentAt).toISOString() : null,
        lastTitle: st.lastTitle || null,
        readyNow: check.allowed,
        cooldownWaitSec: Math.ceil((check.waitMs || 0) / 1000)
      };
    });

    const mainState = cfg.mainVipJid ? this._getGroupState(cfg.mainVipJid, now) : null;
    return {
      enabled: cfg.enabled,
      mainVipJid: cfg.mainVipJid,
      mainVipHourlySent: mainState ? mainState.sentTimestamps.length : 0,
      mainVipMaxPerHour: cfg.limits.mainVipMaxPerHour,
      globalMaxMessagesPerHour: cfg.limits.globalMaxMessagesPerHour,
      excludedFromMirrorCount: this.getAllOwnedGroupJids().size,
      totalCategoryAgents: agents.length,
      activeCategoryAgents: agents.filter((a) => a.enabled).length,
      agents
    };
  }
}

const defaultCategoryCoordinator = new CategoryAgentCoordinator();

module.exports = {
  CategoryAgentCoordinator,
  defaultCategoryCoordinator,
  loadCommunityConfig,
  classifyOfferCategory,
  appendSiteVitrineFooter
};
