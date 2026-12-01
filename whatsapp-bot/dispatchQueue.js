/**
 * @file dispatchQueue.js — Fila Centralizada Anti-Ban, Persistente e com Jitter Aleatório
 * @description Unifica 100% dos disparos do WhatsApp (Piloto Automático, Crons, Pechinchou,
 * Espelhamento e API manual) em uma única fila com:
 *  - Delay aleatório (jitter) entre minDelayMs e maxDelayMs (elimina cadência robótica);
 *  - Limite máximo de mensagens por hora (anti-ban);
 *  - Persistência atômica em disco (não perde ofertas ao reiniciar o processo);
 *  - Preservação da fila ao pausar (nunca descarta ofertas pendentes no /api/pause);
 *  - Retentativa controlada com backoff em falhas transitórias;
 *  - Registro de sucesso/deduplicação SOMENTE após entrega real confirmada.
 */
'use strict';

const path = require('path');
const { writeJsonAtomicSync, readJsonSafeSync } = require('./atomicFile');

class DispatchQueue {
  /**
   * @param {Object} options
   * @param {string} [options.statePath] - Caminho do JSON persistente da fila
   * @param {() => Object} options.getConfig - Retorna { minDelayMs, maxDelayMs, maxMessagesPerHour, maxQueueDay, maxQueueNight, maxRetries }
   * @param {() => boolean} options.isConnected - Se o WhatsApp está conectado
   * @param {() => boolean} options.isPaused - Se o piloto automático está pausado
   * @param {() => boolean} options.isNightQuietHours - Se está na janela de silêncio noturno
   * @param {(item: Object) => Promise<{ delivered: number, skipped?: boolean, reason?: string }>} options.sendFn - Executor real do envio
   * @param {(type: string, msg: string) => void} [options.log]
   */
  constructor(options = {}) {
    this.statePath = options.statePath || path.join(__dirname, 'queueState.json');
    this.getConfig = options.getConfig || (() => ({
      minDelayMs: 75000,
      maxDelayMs: 145000,
      maxMessagesPerHour: 24,
      maxQueueDay: 30,
      maxQueueNight: 10,
      maxRetries: 3
    }));
    this.isConnected = options.isConnected || (() => true);
    this.isPaused = options.isPaused || (() => false);
    this.isNightQuietHours = options.isNightQuietHours || (() => false);
    this.sendFn = options.sendFn || (async () => ({ delivered: 0 }));
    this.onPermanentFailure = options.onPermanentFailure || null;
    this.log = options.log || ((type, msg) => console.log(`[${type}] ${msg}`));
    this.sleepFn = options.sleepFn || ((ms) => new Promise((r) => {
      const t = setTimeout(r, ms);
      if (typeof t.unref === 'function') t.unref();
    }));

    this.items = [];
    this.sentTimestamps = []; // timestamps das últimas entregas (janela deslizante de 1h)
    this.lastSentAt = 0;
    this.nextDelayMs = 0;
    this.workerRunning = false;
    this.stopped = false;
    this._load();
  }

  get length() {
    return this.items.length;
  }

  _load() {
    const saved = readJsonSafeSync(this.statePath, null);
    if (!saved || typeof saved !== 'object') return;
    if (Array.isArray(saved.items)) {
      this.items = saved.items.filter(Boolean);
    }
    const oneHourAgo = Date.now() - 3600000;
    if (Array.isArray(saved.sentTimestamps)) {
      this.sentTimestamps = saved.sentTimestamps.filter((ts) => typeof ts === 'number' && ts > oneHourAgo);
    }
    if (typeof saved.lastSentAt === 'number') {
      this.lastSentAt = saved.lastSentAt;
    }
  }

  _persist() {
    try {
      // Buffers binários não vão para JSON; itens mantêm imageUrl/text para re-download seguro pós-restart
      const serializable = this.items.map((item) => {
        const copy = { ...item };
        delete copy.buffer;
        return copy;
      });
      const oneHourAgo = Date.now() - 3600000;
      this.sentTimestamps = this.sentTimestamps.filter((ts) => ts > oneHourAgo);
      writeJsonAtomicSync(this.statePath, {
        v: 1,
        updatedAt: new Date().toISOString(),
        lastSentAt: this.lastSentAt,
        sentTimestamps: this.sentTimestamps,
        items: serializable
      }, 0);
    } catch (err) {
      this.log('WARN', `[QUEUE] Falha ao persistir fila: ${err.message}`);
    }
  }

  pickRandomDelayMs() {
    const cfg = this.getConfig();
    const min = Math.max(1000, Number(cfg.minDelayMs) || 75000);
    const max = Math.max(min, Number(cfg.maxDelayMs) || min);
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  getHourlySentCount(now = Date.now()) {
    const cutoff = now - 3600000;
    this.sentTimestamps = this.sentTimestamps.filter((ts) => ts > cutoff);
    return this.sentTimestamps.length;
  }

  getWaitUntilHourlySlotMs(now = Date.now()) {
    const cfg = this.getConfig();
    const limit = Math.max(1, Number(cfg.maxMessagesPerHour) || 24);
    if (this.getHourlySentCount(now) < limit) return 0;
    const oldest = this.sentTimestamps[0];
    return oldest ? Math.max(5000, (oldest + 3600000) - now + 1000) : 60000;
  }

  enqueue(rawItem, { priority = false, bypassLimit = false } = {}) {
    if (!rawItem) return { accepted: false, reason: 'item_vazio' };
    const cfg = this.getConfig();
    const maxLimit = this.isNightQuietHours() ? (cfg.maxQueueNight || 10) : (cfg.maxQueueDay || 30);

    if (!bypassLimit && !priority && this.items.length >= maxLimit) {
      this.log('SKIP', `Fila cheia (${this.items.length}/${maxLimit}), descartando item para evitar atrasos.`);
      return { accepted: false, reason: 'queue_full' };
    }

    const normalized = {
      id: rawItem.id || `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      type: rawItem.type || (rawItem.imageUrl || rawItem.buffer ? 'image' : 'text'),
      text: rawItem.text || rawItem.caption || rawItem.formattedText || '',
      caption: rawItem.caption || rawItem.text || rawItem.formattedText || '',
      title: rawItem.title || '',
      store: rawItem.store || '',
      url: rawItem.url || rawItem.affiliateUrl || '',
      imageUrl: rawItem.imageUrl || null,
      videoUrl: rawItem.videoUrl || null,
      buffer: rawItem.buffer || null,
      canonicalIds: Array.isArray(rawItem.canonicalIds) ? rawItem.canonicalIds : [],
      keyword: rawItem.keyword || rawItem.title || '',
      source: rawItem.source || 'generic',
      force: Boolean(rawItem.force),
      skipDedup: Boolean(rawItem.skipDedup),
      retries: Number(rawItem.retries || 0),
      _rotationMeta: rawItem._rotationMeta || null,
      enqueuedAt: rawItem.enqueuedAt || Date.now()
    };

    if (!normalized.text.trim()) {
      return { accepted: false, reason: 'empty_text' };
    }

    if (priority) {
      this.items.unshift(normalized);
    } else {
      this.items.push(normalized);
    }
    this._persist();
    this.trigger();
    return { accepted: true, position: priority ? 1 : this.items.length, id: normalized.id };
  }

  trigger() {
    if (!this.workerRunning && !this.stopped && this.items.length > 0) {
      this.runWorker().catch((err) => this.log('ERROR', `[QUEUE] Erro inesperado no worker: ${err.message}`));
    }
  }

  stop() {
    this.stopped = true;
    this._persist();
  }

  async runWorker() {
    if (this.workerRunning || this.stopped) return;
    this.workerRunning = true;
    try {
      while (!this.stopped && this.items.length > 0) {
        const nextItem = this.items[0];
        if (!nextItem) {
          this.items.shift();
          continue;
        }

        // Respeita pausa do piloto automático SEM limpar a fila (ofertas force podem furar pausa se explícito)
        if (this.isPaused() && !nextItem.force) {
          this.log('QUEUE', `Piloto automático pausado: preservando ${this.items.length} oferta(s) na fila.`);
          return;
        }

        // Respeita janela de silêncio noturno
        if (this.isNightQuietHours() && !nextItem.force) {
          this.log('NIGHT', `🌙 Modo Noturno ativo: preservando ${this.items.length} oferta(s) na fila até o próximo ciclo.`);
          await this.sleepFn(5 * 60 * 1000);
          continue;
        }

        // Verifica limite por hora (Anti-Ban)
        const hourlyWait = this.getWaitUntilHourlySlotMs();
        if (hourlyWait > 0) {
          this.log('QUEUE', `🛡️ Limite horário anti-ban atingido (${this.getHourlySentCount()}/h). Aguardando ${Math.ceil(hourlyWait / 1000)}s...`);
          await this.sleepFn(Math.min(hourlyWait, 60000));
          continue;
        }

        // Intervalo aleatório anti-ban (jitter) entre ofertas
        if (this.lastSentAt > 0) {
          if (!this.nextDelayMs) this.nextDelayMs = this.pickRandomDelayMs();
          const elapsed = Date.now() - this.lastSentAt;
          if (elapsed < this.nextDelayMs) {
            const waitMs = this.nextDelayMs - elapsed;
            this.log('QUEUE', `Anti-Flood (jitter): aguardando ${Math.ceil(waitMs / 1000)}s antes da próxima oferta (Fila: ${this.items.length})`);
            await this.sleepFn(waitMs);
            if (this.stopped) break;
            if (this.isPaused() && !this.items[0]?.force) return;
          }
        }

        // Aguarda reconexão sem perder a oferta
        if (!this.isConnected()) {
          this.log('QUEUE', `WhatsApp offline/reconectando. Preservando ${this.items.length} oferta(s) na fila...`);
          await this.sleepFn(5000);
          continue;
        }

        const item = this.items.shift();
        this._persist();
        if (!item) continue;

        try {
          const result = await this.sendFn(item);
          if (result && result.delivered > 0) {
            const now = Date.now();
            this.lastSentAt = now;
            this.sentTimestamps.push(now);
            this.nextDelayMs = this.pickRandomDelayMs();
            this._persist();
          } else if (result && result.skipped) {
            // Descartado intencionalmente (duplicado, link concorrente, etc.) — não re-enfileira
            this._persist();
          } else {
            // Falha real de entrega — re-enfileira até maxRetries
            const maxRetries = this.getConfig().maxRetries || 3;
            if ((item.retries || 0) < maxRetries) {
              item.retries = (item.retries || 0) + 1;
              this.items.unshift(item);
              this._persist();
              const retryWait = Math.min(30000, 5000 * item.retries);
              this.log('WARN', `[QUEUE] Falha no envio (${result?.reason || 'sem entrega'}). Retentativa ${item.retries}/${maxRetries} em ${retryWait / 1000}s...`);
              await this.sleepFn(retryWait);
            } else {
              this.log('ERROR', `[QUEUE] Oferta descartada após ${maxRetries} falhas de entrega: ${item.title || item.id}`);
              if (typeof this.onPermanentFailure === 'function') {
                Promise.resolve(this.onPermanentFailure(item)).catch(() => {});
              }
              this._persist();
            }
          }
        } catch (err) {
          const maxRetries = this.getConfig().maxRetries || 3;
          if ((item.retries || 0) < maxRetries) {
            item.retries = (item.retries || 0) + 1;
            this.items.unshift(item);
            this._persist();
            this.log('WARN', `[QUEUE] Exceção no envio (${err.message}). Retentativa ${item.retries}/${maxRetries}...`);
            await this.sleepFn(5000 * item.retries);
          } else {
            this.log('ERROR', `[QUEUE] Oferta descartada após exceções repetidas: ${err.message}`);
            if (typeof this.onPermanentFailure === 'function') {
              Promise.resolve(this.onPermanentFailure(item)).catch(() => {});
            }
            this._persist();
          }
        }
      }
    } finally {
      this.workerRunning = false;
    }
  }
}

module.exports = DispatchQueue;
