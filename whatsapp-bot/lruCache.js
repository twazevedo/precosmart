/**
 * @file lruCache.js — Cache LRU com Limite de Tamanho e TTL (Anti-Memory-Leak)
 * @description Substitui Maps ilimitados (shortLinkCache, messageStore, groupMetadataCache,
 * mediaCache, ogImageCache) garantindo uso previsível de RAM em operação 24/7.
 */
'use strict';

class LRUCache {
  /**
   * @param {Object} [options]
   * @param {number} [options.maxSize=1000] - Número máximo de chaves em memória
   * @param {number} [options.ttlMs=0] - Expiração em ms (0 = sem expiração por tempo)
   */
  constructor({ maxSize = 1000, ttlMs = 0 } = {}) {
    this.maxSize = Math.max(1, Number(maxSize) || 1000);
    this.ttlMs = Math.max(0, Number(ttlMs) || 0);
    this._map = new Map();
  }

  get size() {
    return this._map.size;
  }

  _isExpired(entry, now = Date.now()) {
    return this.ttlMs > 0 && entry && (now - entry.ts > this.ttlMs);
  }

  has(key) {
    const entry = this._map.get(key);
    if (!entry) return false;
    if (this._isExpired(entry)) {
      this._map.delete(key);
      return false;
    }
    return true;
  }

  get(key) {
    const entry = this._map.get(key);
    if (!entry) return undefined;
    if (this._isExpired(entry)) {
      this._map.delete(key);
      return undefined;
    }
    // Atualiza ordem LRU
    this._map.delete(key);
    this._map.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    if (this._map.has(key)) {
      this._map.delete(key);
    } else if (this._map.size >= this.maxSize) {
      const oldestKey = this._map.keys().next().value;
      if (oldestKey !== undefined) this._map.delete(oldestKey);
    }
    this._map.set(key, { value, ts: Date.now() });
    return this;
  }

  delete(key) {
    return this._map.delete(key);
  }

  clear() {
    this._map.clear();
  }

  prune() {
    if (this.ttlMs <= 0) return 0;
    const now = Date.now();
    let removed = 0;
    for (const [k, entry] of this._map.entries()) {
      if (this._isExpired(entry, now)) {
        this._map.delete(k);
        removed++;
      }
    }
    return removed;
  }

  keys() {
    return this._map.keys();
  }
}

LRUCache.LRUCache = LRUCache;
module.exports = LRUCache;
