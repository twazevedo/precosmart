/**
 * @file offerValidator.js — Portão de Qualidade Pré-Envio (Schema Validation) PreçoSmart
 * @description Valida obrigatoriamente todas as ofertas antes do disparo no grupo VIP:
 * - Impede artefatos quebrados (undefined, NaN, R$ 0,00, [object Object], BRL bruto)
 * - Bloqueia links de grupos/canais concorrentes
 * - Bloqueia produtos estrangeiros ou incompatíveis com o padrão brasileiro (QWERTZ, EU plug, alemão/chinês)
 * - Valida coerência de preço (desconto real: preço atual > 0 e < preço original quando ambos presentes)
 * - Confirma que todo link direto de marketplace contém o código oficial de afiliado do PreçoSmart
 */
'use strict';

const { AFFILIATE } = require('./catalog');
const { isCompetitorUrl } = require('./mirror');
const { isForeignOrIncompatibleProduct } = require('./textSanitizer');

const BROKEN_ARTIFACT_PATTERNS = [
  { regex: /\[object Object\]/, reason: 'broken_object_string' },
  { regex: /R\$\s*NaN\b|\bNaN%/, reason: 'broken_nan_value' },
  { regex: /R\$\s*0[.,]00\b/, reason: 'invalid_price_zero' },
  { regex: /\bBRL\s*\d+[.,]\d{2}\b/, reason: 'unformatted_brl_currency' },
  { regex: /(?:^|\s|\*)undefined(?:\s|\*|$)/, reason: 'broken_undefined_value' }
];

function parseBrNumber(str) {
  if (!str) return NaN;
  const cleaned = String(str).replace(/[^0-9.,]/g, '').trim();
  if (!cleaned) return NaN;
  if (cleaned.includes(',')) {
    return parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    return parseFloat(cleaned.replace(/\./g, ''));
  }
  return parseFloat(cleaned);
}

function verifyAffiliateUrl(rawUrl, env = process.env) {
  const clean = String(rawUrl || '').replace(/[.,;:!?*_~)\]}>]+$/, '');
  let parsed;
  try {
    parsed = new URL(clean);
  } catch (_) {
    return { ok: true };
  }

  const host = parsed.hostname.toLowerCase();
  const fullLow = clean.toLowerCase();

  // Próprio site oficial da Vitrine PreçoSmart sempre permitido
  const ownSite = String(env.PUBLIC_SITE_URL || env.SITE_URL || env.VITRINE_URL || '').trim();
  if (ownSite) {
    try {
      const ownHost = new URL(ownSite).hostname.toLowerCase();
      if (host === ownHost || host.endsWith(`.${ownHost}`)) {
        return { ok: true };
      }
    } catch (_) {}
  }

  // Encurtadores oficiais ou já encurtados pelo próprio bot passam sem falso positivo
  if (
    host === 'is.gd' ||
    host === 'meli.la' ||
    host === 'amzn.to' ||
    host === 'vt.tiktok.com' ||
    host === 'vm.tiktok.com' ||
    host === 'tidd.ly' ||
    (host === 's.shopee.com.br' && !parsed.pathname.includes('an_redir'))
  ) {
    return { ok: true };
  }

  // Amazon
  if (host.includes('amazon.')) {
    const amzTag = (env.AFFILIATE_AMAZON || AFFILIATE.amazon || 'precosmartapp-20').toLowerCase();
    if (!fullLow.includes(`tag=${amzTag}`)) {
      return { ok: false, reason: 'missing_affiliate_tag:amazon' };
    }
    return { ok: true };
  }

  // Mercado Livre
  if (host.includes('mercadolivre.')) {
    const mlWord = (env.AFFILIATE_ML || AFFILIATE.ml || 'azs5603820').toLowerCase();
    const mlTool = (env.AFFILIATE_ML_TOOL || AFFILIATE.mlTool || '12773754').toLowerCase();
    const hasWord = (parsed.searchParams.get('matt_word') || '').toLowerCase() === mlWord;
    const hasTool = (parsed.searchParams.get('matt_tool') || '').toLowerCase() === mlTool;
    if (!hasWord || !hasTool) {
      return { ok: false, reason: 'missing_affiliate_tag:mercadolivre' };
    }
    return { ok: true };
  }

  // Shopee — bloqueia encurtadores externos não convertidos (br.shp.ee / shope.ee) e exige parâmetro oficial válido
  if (host.endsWith('shp.ee') || host.endsWith('shope.ee')) {
    return { ok: false, reason: 'unconverted_shopee_shortlink' };
  }
  if (host.includes('shopee.')) {
    const shpId = String(env.AFFILIATE_SHOPEE || AFFILIATE.shopee || '18361251220');
    if (host === 's.shopee.com.br' && parsed.pathname.includes('an_redir')) {
      if (parsed.searchParams.get('affiliate_id') !== shpId) {
        return { ok: false, reason: 'missing_affiliate_tag:shopee' };
      }
      return { ok: true };
    }
    const mmp = parsed.searchParams.get('mmp_pid') || '';
    const utm = parsed.searchParams.get('utm_source') || '';
    if (mmp !== `an_${shpId}` && utm !== `an_${shpId}`) {
      return { ok: false, reason: 'missing_affiliate_tag:shopee' };
    }
    return { ok: true };
  }

  // AWIN
  if (host.includes('awin1.com')) {
    const awinId = String(env.AFFILIATE_AWIN || AFFILIATE.awin || '3077915');
    const affParam = parsed.searchParams.get('awinaffid') || parsed.searchParams.get('id') || '';
    if (affParam !== awinId) {
      return { ok: false, reason: 'missing_affiliate_tag:awin' };
    }
    return { ok: true };
  }

  // Magazine Luiza / Magazine Você
  if (host.includes('magazinevoce.com.br')) {
    const magAff = (env.AFFILIATE_MAGALU || AFFILIATE.magalu || 'precosmartvip').toLowerCase();
    const expectedSlug = 'magazine' + magAff.replace(/^magazine/, '');
    if (!parsed.pathname.toLowerCase().includes(`/${expectedSlug}`)) {
      return { ok: false, reason: 'missing_affiliate_tag:magalu' };
    }
    return { ok: true };
  }

  // Grupo Boticário
  if (
    host.startsWith('minhaloja.') &&
    (host.includes('boticario') || host.includes('eudora') || host.includes('quemdisseberenice') || host.includes('ouiparis'))
  ) {
    const botId = String(env.AFFILIATE_BOTICARIO || AFFILIATE.boticario || '27065696');
    if (!parsed.pathname.includes(`/redirect/${botId}`)) {
      return { ok: false, reason: 'missing_affiliate_tag:boticario' };
    }
    return { ok: true };
  }

  // TerabyteShop (exige exatamente o código de parceiro oficial ?p=2043261 / &p=2043261)
  if (host.includes('terabyteshop.')) {
    const teraId = String(env.AFFILIATE_TERABYTE || AFFILIATE.terabyte || '2043261').trim();
    if ((parsed.searchParams.get('p') || '').trim() !== teraId) {
      return { ok: false, reason: 'missing_affiliate_tag:terabyte' };
    }
    return { ok: true };
  }

  // Pichau (bloqueia se ainda não aprovado ou sem código oficial quando AFFILIATE_PICHAU estiver configurado)
  if (host.includes('pichau.com.br')) {
    const pichauCode = String(env.AFFILIATE_PICHAU || AFFILIATE.pichau || '').trim();
    if (!pichauCode || (parsed.searchParams.get('utm_source') || '').trim() !== pichauCode) {
      return { ok: false, reason: 'missing_affiliate_tag:pichau' };
    }
    return { ok: true };
  }

  return { ok: true };
}

/**
 * Valida uma oferta completa antes de ser entregue ao grupo VIP do WhatsApp.
 * @param {object} item Item da fila de disparo ({ text, caption, title, url, source, skipQualityGate })
 * @param {object} [env]
 * @returns {{ valid: boolean, reason: string|null, warnings: string[] }}
 */
function validateOfferBeforeDispatch(item, env = process.env) {
  const warnings = [];
  if (!item || typeof item !== 'object') {
    return { valid: false, reason: 'invalid_item', warnings };
  }

  const rawText = String(item.text || item.caption || '').trim();
  if (!rawText || rawText.length < 15) {
    return { valid: false, reason: 'empty_or_too_short_text', warnings };
  }

  // 1. Nunca permite links de grupos/canais concorrentes (permite o próprio convite VIP apenas quando explicitamente autorizado)
  let textForCompetitorCheck = rawText;
  if (item.allowOwnInvite) {
    const ownCode = String(env.WA_GROUP_INVITE_CODE || 'Lo3ONNfAXVh5cEe2Pg6gM7').trim();
    if (ownCode) {
      textForCompetitorCheck = rawText.replace(new RegExp(`(?:https?://)?chat\\.whatsapp\\.com/${ownCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\s]*`, 'gi'), '');
    }
  }
  if (isCompetitorUrl(textForCompetitorCheck)) {
    return { valid: false, reason: 'competitor_url', warnings };
  }

  // 2. Bloqueia artefatos quebrados de template/formatação (R$ 0,00, NaN, undefined, BRL bruto)
  for (const check of BROKEN_ARTIFACT_PATTERNS) {
    if (check.regex.test(rawText)) {
      return { valid: false, reason: check.reason, warnings };
    }
  }

  // Mensagens explicitamente manuais/resumos informativos passam sem checagem de produto único
  if (item.skipQualityGate || item.source === 'MANUAL' || item.source === 'MANUAL_CUSTOM') {
    return { valid: true, reason: null, warnings };
  }

  // 3. Bloqueia produtos estrangeiros ou incompatíveis com o padrão BR (QWERTZ, EU plug, alemão, etc.)
  const textToInspect = `${item.title || ''} ${rawText}`;
  if (isForeignOrIncompatibleProduct(textToInspect)) {
    return { valid: false, reason: 'foreign_or_incompatible_product', warnings };
  }

  // 4. Coerência de preço (suporta "De: ~R$ X~", "De ~R$ X~ → *POR R$ Y*" e "Por apenas: R$ Y")
  const oldMatch = rawText.match(/De:?\s*~?\s*R\$\s*([\d.,]+)\s*~?/i);
  const curMatch = rawText.match(/(?:POR\s+APENAS|POR)\s*:?\s*\*?\s*R\$\s*([\d.,]+)/i);
  if (curMatch) {
    const curPrice = parseBrNumber(curMatch[1]);
    if (!Number.isFinite(curPrice) || curPrice <= 0) {
      return { valid: false, reason: 'invalid_price_zero', warnings };
    }
    if (oldMatch) {
      const oldPrice = parseBrNumber(oldMatch[1]);
      if (Number.isFinite(oldPrice) && oldPrice > 0 && curPrice >= oldPrice) {
        return { valid: false, reason: 'fake_discount_price_gte_original', warnings };
      }
    }
  }

  // 5. Garantia de atribuição de afiliado nos links diretos de marketplaces
  const urlsInText = rawText.match(/https?:\/\/[^\s<>]+/g) || [];
  const urlsToCheck = [...new Set([...urlsInText, item.url].filter(Boolean))];
  for (const u of urlsToCheck) {
    const res = verifyAffiliateUrl(u, env);
    if (!res.ok) {
      return { valid: false, reason: res.reason, warnings };
    }
  }

  return { valid: true, reason: null, warnings };
}

module.exports = {
  validateOfferBeforeDispatch,
  verifyAffiliateUrl,
  parseBrNumber
};
