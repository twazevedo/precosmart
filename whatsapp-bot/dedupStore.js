/**
 * @file dedupStore.js — Controle Unificado e Persistente de Duplicidade PreçoSmart
 * @description Centraliza a deduplicação entre TODOS os canais de origem (AWIN, Nike,
 * Shopee, Magalu, TikTok, Pechinchou, Garimpeiros, RSS e espelhamento de grupos).
 * Persiste atomicamente em disco (e opcionalmente MongoDB via db.js), sobrevivendo a reinícios.
 * IMPORTANTE: só deve ser chamado via `recordSent()` APÓS confirmação real de entrega no WhatsApp.
 */
'use strict';

const path = require('path');
const { writeJsonAtomicSync, readJsonSafeSync } = require('./atomicFile');
const { loadSchedulesConfig } = require('./configLoader');

function normalizeKey(str, maxLen = 80) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, maxLen);
}

function buildTextFingerprint(rawText) {
  const clean = String(rawText || '')
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase()
    .slice(0, 70);
  return clean.length > 15 ? `txt:${clean}` : null;
}

class DedupStore {
  constructor(options = {}) {
    const cfg = loadSchedulesConfig().dedup || {};
    this.filePath = options.filePath || path.join(__dirname, 'dedupState.json');
    this.ttlMs = options.ttlMs || ((Number(process.env.DEDUP_TTL_HOURS) || cfg.ttlHours || 24) * 60 * 60 * 1000);
    this.maxEntries = options.maxEntries || cfg.maxEntries || 5000;
    this.entries = new Map(); // key -> timestamp
    this._dirty = false;
    this._load();
  }

  _load() {
    const saved = readJsonSafeSync(this.filePath, null);
    if (!saved || typeof saved !== 'object') return;
    const raw = saved.entries && typeof saved.entries === 'object' ? saved.entries : saved;
    const now = Date.now();
    for (const [k, ts] of Object.entries(raw)) {
      if (typeof ts === 'number' && (now - ts) <= this.ttlMs) {
        this.entries.set(k, ts);
      }
    }
  }

  _persist() {
    this.prune();
    try {
      const obj = {};
      for (const [k, ts] of this.entries.entries()) {
        obj[k] = ts;
      }
      writeJsonAtomicSync(this.filePath, { v: 1, updatedAt: new Date().toISOString(), entries: obj }, 0);
      this._dirty = false;
    } catch (err) {
      console.warn('[DEDUP] Falha ao persistir dedupState:', err.message);
    }
  }

  prune(now = Date.now()) {
    let removed = 0;
    for (const [k, ts] of this.entries.entries()) {
      if (now - ts > this.ttlMs) {
        this.entries.delete(k);
        removed++;
      }
    }
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      removed++;
    }
    return removed;
  }

  buildKeys({ canonicalIds = [], keyword = '', rawText = '', scope = '' } = {}) {
    const prefix = scope ? `grp:${String(scope).trim().toLowerCase()}:` : '';
    const keys = [];
    if (Array.isArray(canonicalIds)) {
      for (const id of canonicalIds) {
        if (id && String(id).trim()) keys.push(`${prefix}id:${String(id).trim().toLowerCase()}`);
      }
    }
    if (keyword && String(keyword).trim().length > 8) {
      const nk = normalizeKey(keyword, 80);
      if (nk.length > 6) keys.push(`${prefix}kw:${nk}`);
    }
    const fp = buildTextFingerprint(rawText);
    if (fp) keys.push(`${prefix}${fp}`);
    return [...new Set(keys)];
  }

  isDuplicate(descriptor, now = Date.now()) {
    const keys = this.buildKeys(descriptor);
    for (const k of keys) {
      const ts = this.entries.get(k);
      if (ts !== undefined) {
        if (now - ts <= this.ttlMs) return true;
        this.entries.delete(k);
      }
    }
    return false;
  }

  recordSent(descriptor, now = Date.now()) {
    const keys = this.buildKeys(descriptor);
    if (keys.length === 0) return false;
    for (const k of keys) {
      // Atualiza ordem LRU
      if (this.entries.has(k)) this.entries.delete(k);
      this.entries.set(k, now);
    }
    this._dirty = true;
    this._persist();
    return true;
  }

  clear() {
    this.entries.clear();
    this._persist();
  }

  get size() {
    return this.entries.size;
  }
}

const defaultDedupStore = new DedupStore();

module.exports = {
  DedupStore,
  defaultDedupStore,
  normalizeKey,
  buildTextFingerprint
};
