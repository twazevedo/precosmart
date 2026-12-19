/**
 * @file shopeeCategories.js — 30 Links Oficiais de Categorias Shopee (3% Comissão, Sem Validade)
 * @description Gerencia os links de categoria da Shopee importados do painel de afiliados:
 *  - Resolve automaticamente a categoria correspondente por nome oficial ou palavras-chave do título
 *  - Gera linha de rodapé opcional para ofertas Shopee ("Ver mais em <Categoria>")
 *  - Gera vitrine pronta para WhatsApp (/shopee categorias e cron diário)
 */
'use strict';

const path = require('path');
const { readJsonSafeSync } = require('./atomicFile');

const CATEGORIES_PATH = path.join(__dirname, 'shopeeCategories.json');
let cache = null;

function normalizeText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function loadShopeeCategories(reload = false) {
  if (!reload && cache) return cache;
  const loaded = readJsonSafeSync(CATEGORIES_PATH, { categories: [] });
  cache = {
    commissionRate: loaded?.commissionRate || '3%',
    validFrom: loaded?.validFrom || '2026-08-26',
    validUntil: loaded?.validUntil || 'Sem limite',
    categories: Array.isArray(loaded?.categories) ? loaded.categories : []
  };
  return cache;
}

function getAllShopeeCategories() {
  return loadShopeeCategories().categories;
}

/**
 * Encontra a categoria Shopee oficial por chave (ex.: "Audio", "Home Appliances"),
 * rótulo PT-BR ou inferência via palavras-chave do título do produto.
 */
function findShopeeCategory({ category = '', title = '' } = {}) {
  const cats = getAllShopeeCategories();
  if (!cats.length) return null;

  const normCat = normalizeText(category);
  if (normCat) {
    // Match exato por key ou label
    const exact = cats.find((c) => normalizeText(c.key) === normCat || normalizeText(c.label) === normCat);
    if (exact) return exact;
    // Mapeamento comum do datafeed ("Home & Living" -> "Home & Construction")
    if (normCat.includes('home & living') || normCat.includes('casa')) {
      const home = cats.find((c) => c.key === 'Home & Construction');
      if (home) return home;
    }
    const partial = cats.find((c) => normCat.includes(normalizeText(c.key)) || normalizeText(c.label).includes(normCat));
    if (partial) return partial;
  }

  const normTitle = normalizeText(title);
  if (!normTitle) return null;

  let best = null;
  let bestScore = 0;
  for (const c of cats) {
    const kws = Array.isArray(c.keywords) ? c.keywords : [];
    let score = 0;
    for (const kw of kws) {
      const nkw = normalizeText(kw);
      if (nkw && normTitle.includes(nkw)) {
        score += nkw.includes(' ') ? 3 : 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/**
 * Retorna uma linha limpa de rodapé com o link oficial da categoria Shopee para aumentar conversão.
 */
function buildShopeeCategoryFooter({ category = '', title = '' } = {}) {
  const matched = findShopeeCategory({ category, title });
  if (!matched || !matched.url) return '';
  return `📂 *Mais ofertas em ${matched.label}:* ${matched.url}`;
}

/**
 * Monta mensagem pronta de Vitrine de Categorias Shopee (destaque ou completa).
 */
function buildShopeeCategoriesShowcaseMessage({ full = false } = {}) {
  const all = getAllShopeeCategories();
  const list = full ? all : all.filter((c) => c.featured);
  const lines = list.map((c) => `${c.emoji} *${c.label}:* ${c.url}`);

  return (
    `🛍️ *VITRINE OFICIAL DE DEPARTAMENTOS SHOPEE — PREÇOSMART!* 🔥\n\n` +
    `Quer garimpar descontos direto na sua categoria favorita com *Frete Grátis no App*? Escolha abaixo:\n\n` +
    `${lines.join('\n')}\n\n` +
    `💡 _Dica: salve essa mensagem para acessar as promoções atualizadas todos os dias!_`
  );
}

module.exports = {
  loadShopeeCategories,
  getAllShopeeCategories,
  findShopeeCategory,
  buildShopeeCategoryFooter,
  buildShopeeCategoriesShowcaseMessage
};
