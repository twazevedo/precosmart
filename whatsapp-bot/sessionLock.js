/**
 * @file sessionLock.js — Trava Exclusiva de Processo para Sessão Baileys (Anti-Split-Brain)
 * @description Garante que NUNCA existam duas instâncias do bot conectadas simultaneamente
 * à mesma sessão do WhatsApp, eliminando permanentemente conflitos de sessão (erro 440).
 *
 * O arquivo de lock fica por padrão em `logs/session.lock` (fora de `session/`),
 * garantindo que limpezas de credenciais em logout 401 ou /api/reset-session nunca apaguem a trava.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const DEFAULT_LOCK_PATH = path.join(__dirname, 'logs', 'session.lock');

class SessionLock {
  /**
   * @param {Object} options
   * @param {string} [options.lockPath] - Caminho do arquivo de lock
   * @param {number} [options.heartbeatMs] - Frequência de renovação do heartbeat (ms)
   * @param {number} [options.staleTimeoutMs] - Tempo sem heartbeat para considerar lock obsoleto (ms)
   */
  constructor(options = {}) {
    this.lockPath = options.lockPath || DEFAULT_LOCK_PATH;
    this.heartbeatMs = options.heartbeatMs || 5000;
    this.staleTimeoutMs = options.staleTimeoutMs || 30000;
    this.heartbeatTimer = null;
    this.isOwner = false;
    this._exitHandlersRegistered = false;
    this.processStartTime = Date.now() - Math.floor(process.uptime() * 1000);
  }

  isProcessAlive(pid) {
    if (!pid || typeof pid !== 'number' || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      if (err && err.code === 'EPERM') return true;
      return false;
    }
  }

  isBotProcess(pid) {
    if (!this.isProcessAlive(pid)) return false;
    if (process.platform === 'win32') {
      try {
        const out = execSync(`wmic process where ProcessId=${pid} get CommandLine 2>nul`, {
          encoding: 'utf8',
          timeout: 2000,
        });
        if (!out || !out.trim()) return true;
        return /bot\.js|node/i.test(out);
      } catch (e) {
        return true;
      }
    }
    return true;
  }

  readLock() {
    try {
      if (!fs.existsSync(this.lockPath)) return null;
      const raw = fs.readFileSync(this.lockPath, 'utf8');
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  /**
   * Verifica sem adquirir se outro processo vivo detém o lock.
   */
  isLockedByOther() {
    const existing = this.readLock();
    if (!existing || !existing.pid) return { locked: false };
    if (existing.pid === process.pid && existing.processStartTime === this.processStartTime) {
      return { locked: false, isSelf: true };
    }
    const alive = this.isProcessAlive(existing.pid) && this.isBotProcess(existing.pid);
    return alive ? { locked: true, pid: existing.pid, heartbeat: existing.heartbeat } : { locked: false, stale: true, pid: existing.pid };
  }

  acquire() {
    const lockDir = path.dirname(this.lockPath);
    if (!fs.existsSync(lockDir)) {
      fs.mkdirSync(lockDir, { recursive: true });
    }

    const payload = {
      pid: process.pid,
      processStartTime: this.processStartTime,
      hostname: os.hostname(),
      acquiredAt: Date.now(),
      heartbeat: Date.now(),
    };
    const content = JSON.stringify(payload, null, 2);

    // 1. Tentativa atômica com flag 'wx' (O_CREAT | O_EXCL)
    try {
      fs.writeFileSync(this.lockPath, content, { flag: 'wx' });
      this.isOwner = true;
      this.startHeartbeat();
      this.registerExitHandlers();
      return { success: true };
    } catch (err) {
      if (err.code !== 'EEXIST') {
        return { success: false, reason: `Erro de I/O ao criar lock: ${err.message}` };
      }
    }

    // 2. Lock existe: avalia validade
    const existing = this.readLock();
    if (!existing) {
      try {
        fs.unlinkSync(this.lockPath);
        fs.writeFileSync(this.lockPath, content, { flag: 'wx' });
        this.isOwner = true;
        this.startHeartbeat();
        this.registerExitHandlers();
        return { success: true, reclaimed: true, reason: 'Lock corrompido foi redefinido' };
      } catch (retryErr) {
        return { success: false, reason: 'Concorrência ao limpar lock corrompido' };
      }
    }

    if (existing.pid === process.pid && existing.processStartTime === this.processStartTime) {
      this.isOwner = true;
      this.startHeartbeat();
      return { success: true };
    }

    const alive = this.isProcessAlive(existing.pid);
    const validBot = alive && this.isBotProcess(existing.pid);
    const heartbeatAge = Date.now() - (existing.heartbeat || 0);
    // Em containers Docker/Pterodactyl, cada restart gera novo hostname e costuma reutilizar o mesmo PID (ex.: PID 48)
    const isContainerPidReuse =
      existing.pid === process.pid &&
      ((existing.hostname && existing.hostname !== os.hostname()) || heartbeatAge > this.staleTimeoutMs);

    if (!alive || !validBot || isContainerPidReuse) {
      try {
        fs.unlinkSync(this.lockPath);
        fs.writeFileSync(this.lockPath, content, { flag: 'wx' });
        this.isOwner = true;
        this.startHeartbeat();
        this.registerExitHandlers();
        return {
          success: true,
          reclaimed: true,
          reason: isContainerPidReuse
            ? `Lock obsoleto de container anterior recuperado (PID reutilizado ${existing.pid})`
            : `Lock obsoleto recuperado (PID anterior ${existing.pid} não existe mais)`,
        };
      } catch (reclaimErr) {
        return { success: false, reason: 'Falha concorrente na recuperação de lock obsoleto' };
      }
    }

    if (heartbeatAge > this.staleTimeoutMs) {
      return {
        success: false,
        conflictPid: existing.pid,
        reason: `Processo PID ${existing.pid} está vivo mas não emite heartbeat há ${Math.round(heartbeatAge / 1000)}s (tolerância: ${this.staleTimeoutMs / 1000}s)`,
      };
    }

    return {
      success: false,
      conflictPid: existing.pid,
      reason: `Sessão ativa e saudável no processo PID ${existing.pid} (heartbeat há ${Math.round(heartbeatAge / 1000)}s)`,
    };
  }

  startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (!this.isOwner) return;
      try {
        const current = this.readLock();
        if (current && current.pid === process.pid && current.processStartTime === this.processStartTime) {
          current.heartbeat = Date.now();
          const tmp = `${this.lockPath}.hb.${process.pid}`;
          fs.writeFileSync(tmp, JSON.stringify(current, null, 2));
          try { fs.renameSync(tmp, this.lockPath); } catch (_) {
            fs.copyFileSync(tmp, this.lockPath);
            try { fs.unlinkSync(tmp); } catch (__) {}
          }
        } else {
          this.isOwner = false;
          clearInterval(this.heartbeatTimer);
        }
      } catch (e) {}
    }, this.heartbeatMs);
    this.heartbeatTimer.unref();
  }

  release() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    try {
      const current = this.readLock();
      if (!current) {
        this.isOwner = false;
        return true;
      }

      if (current.pid === process.pid && current.processStartTime === this.processStartTime) {
        fs.unlinkSync(this.lockPath);
        this.isOwner = false;
        return true;
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  registerExitHandlers() {
    if (this._exitHandlersRegistered) return;
    this._exitHandlersRegistered = true;
    const cleanup = () => {
      this.release();
    };
    process.once('exit', cleanup);
    process.once('SIGINT', () => {
      cleanup();
      process.exit(0);
    });
    process.once('SIGTERM', () => {
      cleanup();
      process.exit(0);
    });
  }
}

SessionLock.DEFAULT_LOCK_PATH = DEFAULT_LOCK_PATH;

module.exports = SessionLock;
