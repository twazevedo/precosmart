/**
 * @file dealScore.js — Algoritmo do Termômetro de Ofertas & Histórico PreçoSmart
 */
'use strict';

const path = require('path');
const { readJsonSafeSync, writeJsonAtomic, writeJsonAtomicSync } = require('./atomicFile');

const HISTORY_FILE = path.join(__dirname, 'price_history.json');
const MAX_HISTORY_ENTRIES = 5000;
let history = readJsonSafeSync(HISTORY_FILE, {}) || {};
let saveTimeout = null;

function pruneHistoryIfNeeded() {
  const keys = Object.keys(history);
  if (keys.length <= MAX_HISTORY_ENTRIES) return;
  const sorted = keys.sort((a, b) => {
    const ta = Date.parse(history[a]?.lastSeen || 0) || 0;
    const tb = Date.parse(history[b]?.lastSeen || 0) || 0;
    return ta - tb;
  });
  const toRemove = sorted.length - MAX_HISTORY_ENTRIES;
  for (let i = 0; i < toRemove; i++) {
    delete history[sorted[i]];
  }
}

function loadHistory() {
  return history;
}

function saveHistory() {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(async () => {
    saveTimeout = null;
    try {
      pruneHistoryIfNeeded();
      await writeJsonAtomic(HISTORY_FILE, history, 2);
    } catch (err) {
      console.warn('[DEALSCORE] Falha ao persistir price_history.json:', err.message);
    }
  }, 1000);
  if (typeof saveTimeout.unref === 'function') saveTimeout.unref();
}

function saveHistorySync() {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  try {
    pruneHistoryIfNeeded();
    writeJsonAtomicSync(HISTORY_FILE, history, 2);
  } catch (e) {
    console.warn('[DEALSCORE] Falha ao salvar sincronamente price_history.json:', e.message);
  }
}

process.once('SIGTERM', saveHistorySync);
process.once('SIGINT', saveHistorySync);

function normalizeProductKey(keyOrTitle) {
  if (!keyOrTitle) return 'unknown';
  return keyOrTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .split(/\s+/)
    // Preserva palavras com mais de 2 letras OU tokens com números como 5G, 4K, S24, 15, etc.
    .filter(w => w.length > 2 || (w.length >= 2 && /\d/.test(w)))
    .slice(0, 7)
    .join('_');
}

function evaluateDeal(keyOrTitle, currentPrice, oldPrice = null) {
  if (!currentPrice || currentPrice <= 0) {
    return {
      score: 7.0,
      badge: '🏷️ *Termômetro PreçoSmart:* 7.0/10 — Oferta Verificada',
      discountPct: 0,
      isAllTimeLow: false
    };
  }

  const key = normalizeProductKey(keyOrTitle);
  const record = history[key] || {
    min: currentPrice,
    max: oldPrice && oldPrice > currentPrice ? oldPrice : currentPrice,
    avg: currentPrice,
    count: 0
  };

  const isAllTimeLow = currentPrice < record.min;
  const minPrice = Math.min(record.min, currentPrice);
  const maxPrice = Math.max(record.max, oldPrice || currentPrice);
  const newCount = record.count + 1;
  const newAvg = ((record.avg * record.count) + currentPrice) / newCount;

  history[key] = {
    min: minPrice,
    max: maxPrice,
    avg: Number(newAvg.toFixed(2)),
    count: newCount,
    lastSeen: new Date().toISOString()
  };
  saveHistory();

  let discountPct = 0;
  if (oldPrice && oldPrice > currentPrice) {
    discountPct = Math.round(((oldPrice - currentPrice) / oldPrice) * 100);
  } else if (newAvg > currentPrice) {
    discountPct = Math.round(((newAvg - currentPrice) / newAvg) * 100);
  }

  let score = 6.0;
  if (isAllTimeLow && newCount > 1) {
    score = 9.8;
  } else if (discountPct >= 40) {
    score = 9.7;
  } else if (discountPct >= 30) {
    score = 9.2;
  } else if (discountPct >= 20) {
    score = 8.5;
  } else if (discountPct >= 10) {
    score = 7.6;
  } else if (discountPct >= 5) {
    score = 6.8;
  }

  let rating = '';
  let badge = '';

  if (score >= 9.5) {
    rating = 'OFERTA HISTÓRICA 🔥';
    badge = '🌡️ *Termômetro PreçoSmart:* *' + score.toFixed(1) + '/10* — MENOR PREÇO HISTÓRICO! 🔥';
  } else if (score >= 8.5) {
    rating = 'OPORTUNIDADE DE OURO ⭐';
    badge = '🌡️ *Termômetro PreçoSmart:* *' + score.toFixed(1) + '/10* — DESCONTO EXCELENTE (' + discountPct + '% OFF) ⭐';
  } else if (score >= 7.5) {
    rating = 'BOM PREÇO 🏷️';
    badge = '🌡️ *Termômetro PreçoSmart:* *' + score.toFixed(1) + '/10* — Bom Desconto (' + discountPct + '% OFF) 🏷️';
  } else {
    rating = 'PREÇO JUSTO 💡';
    badge = '🌡️ *Termômetro PreçoSmart:* *' + score.toFixed(1) + '/10* — Oferta Recomendada 💡';
  }

  return {
    score,
    rating,
    discountPct,
    isAllTimeLow,
    minPrice,
    avgPrice: Number(newAvg.toFixed(2)),
    badge
  };
}

module.exports = {
  evaluateDeal,
  normalizeProductKey,
  loadHistory,
  saveHistorySync
};
