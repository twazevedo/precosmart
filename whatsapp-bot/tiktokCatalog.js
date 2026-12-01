'use strict';

const path = require('path');
const { readJsonSafeSync, writeJsonAtomicSync } = require('./atomicFile');

const CATALOG_PATH = path.join(__dirname, 'tiktokCatalog.json');
const ROTATION_STATE_PATH = path.join(__dirname, 'tiktokRotationState.json');

function loadTikTokCatalog() {
  const data = readJsonSafeSync(CATALOG_PATH, null);
  if (Array.isArray(data)) return data;
  if (data === null) {
    try { writeJsonAtomicSync(CATALOG_PATH, [], 2); } catch (_) {}
  }
  return [];
}

function saveTikTokCatalog(catalog) {
  try {
    writeJsonAtomicSync(CATALOG_PATH, catalog, 2);
    return true;
  } catch (err) {
    console.error('[TikTokCatalog] Erro ao salvar catálogo:', err.message);
    return false;
  }
}

function getAllTikTokProducts() {
  return loadTikTokCatalog();
}

function addTikTokProduct(item) {
  const catalog = loadTikTokCatalog();
  const id = item.id || `tt-${Date.now()}`;
  const newProduct = {
    id,
    title: item.title ? item.title.trim() : 'Produto TikTok Shop',
    price: item.price ? item.price.toString().trim() : '',
    oldPrice: item.oldPrice ? item.oldPrice.toString().trim() : '',
    coupon: item.coupon ? item.coupon.trim() : '',
    affiliateUrl: item.affiliateUrl ? item.affiliateUrl.trim() : '',
    imageUrl: item.imageUrl ? item.imageUrl.trim() : '',
    active: item.active !== false,
    createdAt: new Date().toISOString()
  };
  catalog.push(newProduct);
  saveTikTokCatalog(catalog);
  return newProduct;
}

function removeTikTokProduct(id) {
  let catalog = loadTikTokCatalog();
  const initialLen = catalog.length;
  catalog = catalog.filter((p) => p.id !== id);
  if (catalog.length !== initialLen) {
    saveTikTokCatalog(catalog);
    return true;
  }
  return false;
}

let currentIndex = null;
function loadCursor() {
  if (currentIndex !== null) return currentIndex;
  const st = readJsonSafeSync(ROTATION_STATE_PATH, { index: 0 });
  currentIndex = Number.isInteger(st?.index) && st.index >= 0 ? st.index : 0;
  return currentIndex;
}

function saveCursor(idx) {
  currentIndex = idx;
  try {
    writeJsonAtomicSync(ROTATION_STATE_PATH, { index: idx, updatedAt: new Date().toISOString() }, 0);
  } catch (_) {}
}

function getNextTikTokProduct() {
  const catalog = loadTikTokCatalog().filter((p) => p.active !== false);
  if (catalog.length === 0) return null;
  let idx = loadCursor();
  if (idx >= catalog.length) idx = 0;
  const product = catalog[idx];
  saveCursor((idx + 1) % catalog.length);
  return product;
}

module.exports = {
  loadTikTokCatalog,
  saveTikTokCatalog,
  getAllTikTokProducts,
  addTikTokProduct,
  removeTikTokProduct,
  getNextTikTokProduct
};
