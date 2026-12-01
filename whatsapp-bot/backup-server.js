#!/usr/bin/env node
/**
 * @file backup-server.js — Monitor de Alta Disponibilidade & Watchdog do Guardião
 * @description Roda em 127.0.0.1:10001 monitorando o Bot Principal (10000) e o Guardião (10100).
 *
 * Regras Anti-Split-Brain (Zero Conflito com guardian.js):
 *  1. Enquanto o `guardian.js` (porta 10100) estiver vivo, ele é o ÚNICO supervisor do `bot.js`.
 *     O backup-server permanece estritamente em STANDBY passivo (dashboard + backup de creds),
 *     NUNCA disputando spawn durante restarts normais do Guardião.
 *  2. Só assume FAILOVER se:
 *     - O servidor primário falhar heartbeats consecutivos E o PID primário estiver morto;
 *     - O Guardião (10100) também estiver fora do ar;
 *     - Nenhum processo vivo detiver `logs/session.lock`.
 *  3. Auto-failback ativado por padrão: se o Guardião/Primário retornar saudável, devolve o controle.
 *  4. Rotas de mutação protegidas contra CSRF cross-origin + autenticação `X-API-Key`.
 */
'use strict';

require('./envLoader');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const SessionLock = require('./sessionLock');
const { isValidApiKey, extractApiKey, securityHeaders } = require('./security');

const ROOT = __dirname;
const LOG_DIR = path.join(ROOT, 'logs');
const SESSION_DIR = path.join(ROOT, 'session');
const CREDS_FILE = path.join(SESSION_DIR, 'creds.json');
const CREDS_BACKUP = path.join(LOG_DIR, 'creds.failover-backup.json');

function isProcessAlive(pid) {
  if (!pid || typeof pid !== 'number' || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e && e.code === 'EPERM';
  }
}

// ── 1. Configurações e Funções Puras (Testáveis) ─────────────────────────────

function loadBackupConfig(env = process.env) {
  const num = (k, def) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v > 0 ? v : def;
  };
  return {
    primaryPort: num('PORT', 10000),
    backupPort: num('BACKUP_PORT', 10001),
    guardianPort: num('GUARDIAN_PORT', 10100),
    heartbeatIntervalMs: num('BACKUP_HEARTBEAT_MS', 5000),
    heartbeatTimeoutMs: num('BACKUP_TIMEOUT_MS', 4000),
    failoverThreshold: num('BACKUP_FAILOVER_THRESHOLD', 3),
    recoveryThreshold: num('BACKUP_RECOVERY_THRESHOLD', 4),
    maxDisconnectedSec: num('BACKUP_MAX_DISCONNECTED_SEC', 180),
    autoFailback: env.BACKUP_AUTO_FAILBACK !== 'false',
  };
}

/**
 * Avalia o estado do cluster e decide a ação a ser tomada.
 * @returns {{ nextRole: 'STANDBY'|'ACTIVE'|'PROMOTING', action: 'stay'|'promote'|'demote', reason?: string }}
 */
function evaluateClusterState({ role, primaryFails, primaryHealth, consecutiveSuccesses, manualOverride, guardianAlive = false }, cfg) {
  if (manualOverride === 'force-failover') {
    return { nextRole: 'ACTIVE', action: 'promote', reason: 'Comando manual de failover disparado' };
  }
  if (manualOverride === 'force-standby') {
    return { nextRole: 'STANDBY', action: 'demote', reason: 'Comando manual de retorno a standby disparado' };
  }

  if (role === 'STANDBY') {
    // Se o Guardião primário está ativo, ele já gerencia o bot — nunca promove concorrentemente
    if (guardianAlive) {
      return { nextRole: 'STANDBY', action: 'stay' };
    }

    if (primaryFails >= cfg.failoverThreshold) {
      return {
        nextRole: 'ACTIVE',
        action: 'promote',
        reason: `Servidor primário inativo (${primaryFails} falhas consecutivas de heartbeat)`,
      };
    }

    if (primaryHealth && !primaryHealth.connected && (primaryHealth.disconnectedForSec || 0) >= cfg.maxDisconnectedSec) {
      return {
        nextRole: 'ACTIVE',
        action: 'promote',
        reason: `WhatsApp no servidor primário desconectado há ${primaryHealth.disconnectedForSec}s (limite: ${cfg.maxDisconnectedSec}s)`,
      };
    }

    return { nextRole: 'STANDBY', action: 'stay' };
  }

  if (role === 'ACTIVE') {
    if (cfg.autoFailback && (guardianAlive || (consecutiveSuccesses >= cfg.recoveryThreshold && primaryHealth && primaryHealth.ok && primaryHealth.connected))) {
      return {
        nextRole: 'STANDBY',
        action: 'demote',
        reason: guardianAlive
          ? 'Guardião principal restabelecido — devolvendo controle para evitar duplicidade'
          : `Servidor primário restabelecido com sucesso (${consecutiveSuccesses} pings saudáveis)`,
      };
    }
    return { nextRole: 'ACTIVE', action: 'stay' };
  }

  return { nextRole: role, action: 'stay' };
}

// ── 2. Estado Global do Servidor de Backup ───────────────────────────────────

const clusterState = {
  role: 'STANDBY',
  startedAt: Date.now(),
  promotedAt: null,
  demotedAt: null,
  childBot: null,
  primaryFails: 0,
  consecutiveSuccesses: 0,
  lastHeartbeatAt: null,
  lastPrimaryHealth: null,
  lastKnownPrimaryPid: null,
  guardianAlive: false,
  lastPingMs: null,
  manualOverride: null,
  events: [],
};

function addEvent(type, detail) {
  const item = {
    timestamp: new Date().toISOString(),
    type,
    detail,
    role: clusterState.role,
  };
  clusterState.events.unshift(item);
  if (clusterState.events.length > 50) clusterState.events.pop();
  console.log(`[${item.timestamp}] [BACKUP-CLUSTER] [${type}] ${detail}`);
}

// ── 3. Motor de Heartbeat ────────────────────────────────────────────────────

function httpProbe(port, urlPath, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const req = http.get(
      { host: '127.0.0.1', port, path: urlPath, timeout: timeoutMs },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          const latency = Date.now() - t0;
          if (res.statusCode !== 200) return resolve({ ok: false, statusCode: res.statusCode, latency });
          try {
            return resolve({ ok: true, data: JSON.parse(body), latency });
          } catch (err) {
            return resolve({ ok: false, parseError: err.message, latency });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ ok: false, error: err.code || err.message, latency: Date.now() - t0 }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'TIMEOUT', latency: Date.now() - t0 }); });
  });
}

function syncCredentialsBackup() {
  try {
    if (fs.existsSync(CREDS_FILE)) {
      if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
      fs.copyFileSync(CREDS_FILE, CREDS_BACKUP);
    }
  } catch (_) {}
}

// ── 4. Ações de Failover (Com Guardas Triplas Anti-Split-Brain) ──────────────

function promoteToActive(reason, cfg) {
  if (clusterState.role === 'ACTIVE') return;

  // 🛡️ Guarda 0: Nunca assume enquanto guardian.js estiver ativo
  if (clusterState.guardianAlive) {
    addEvent('FAILOVER_BLOCKED', 'Failover bloqueado: guardian.js está ativo e gerenciando o bot principal.');
    clusterState.role = 'STANDBY';
    return;
  }

  // 🛡️ Guarda 1: Nunca assume se o PID primário ainda estiver vivo no SO
  const primaryPid = clusterState.lastKnownPrimaryPid || clusterState.lastPrimaryHealth?.pid;
  if (primaryPid && isProcessAlive(primaryPid)) {
    addEvent('FAILOVER_BLOCKED', `Failover bloqueado: Processo primário (PID ${primaryPid}) ainda está ativo no SO.`);
    clusterState.role = 'STANDBY';
    return;
  }

  // 🛡️ Guarda 2: Nunca assume se logs/session.lock ou session/session.lock pertencer a processo ativo
  for (const lockPath of [SessionLock.DEFAULT_LOCK_PATH, path.join(SESSION_DIR, 'session.lock')]) {
    const check = new SessionLock({ lockPath }).isLockedByOther();
    if (check.locked && check.pid !== process.pid) {
      addEvent('FAILOVER_BLOCKED', `Failover bloqueado: Trava de sessão retida pelo PID ativo ${check.pid}.`);
      clusterState.role = 'STANDBY';
      return;
    }
  }

  clusterState.role = 'ACTIVE';
  clusterState.promotedAt = Date.now();
  addEvent('FAILOVER_TRIGGERED', `🚨 BACKUP ASSUMIU A OPERAÇÃO! Motivo: ${reason}`);

  if (!clusterState.childBot) {
    addEvent('FAILOVER_SPAWN', 'Iniciando instância de contingência do bot...');
    try {
      const env = Object.assign({}, process.env, {
        PORT: String(cfg.primaryPort),
        BACKUP_MODE: 'true',
      });
      clusterState.childBot = spawn(process.execPath, ['bot.js'], {
        cwd: ROOT,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      clusterState.childBot.stdout.on('data', (d) => {
        const str = d.toString().trim();
        if (str) console.log(`[BACKUP-BOT:OUT] ${str.slice(0, 150)}`);
      });

      clusterState.childBot.stderr.on('data', (d) => {
        const str = d.toString().trim();
        if (str) console.error(`[BACKUP-BOT:ERR] ${str.slice(0, 150)}`);
      });

      clusterState.childBot.on('exit', (code, signal) => {
        addEvent('BOT_EXIT', `Instância de contingência finalizada com código ${code} / sinal ${signal}`);
        clusterState.childBot = null;
        if (clusterState.role === 'ACTIVE') {
          clusterState.role = 'STANDBY';
        }
      });
    } catch (err) {
      addEvent('FAILOVER_ERROR', `Erro ao iniciar contingência: ${err.message}`);
      clusterState.role = 'STANDBY';
    }
  }
}

function demoteToStandby(reason) {
  if (clusterState.role === 'STANDBY') return;
  clusterState.role = 'STANDBY';
  clusterState.demotedAt = Date.now();
  addEvent('FAILBACK_STANDBY', `Retornando para modo STANDBY. Motivo: ${reason}`);

  if (clusterState.childBot) {
    addEvent('BOT_STOPPING', 'Encerrando instância de contingência para ceder ao primário...');
    const child = clusterState.childBot;
    clusterState.childBot = null;
    try {
      child.kill('SIGINT');
      setTimeout(() => {
        try { child.kill('SIGKILL'); } catch (_) {}
      }, 4000).unref();
    } catch (_) {}
  }
}

let heartbeatBusy = false;
async function heartbeatCycle(cfg) {
  if (heartbeatBusy) return;
  heartbeatBusy = true;
  try {
    clusterState.lastHeartbeatAt = Date.now();
    const [primaryRes, guardianRes] = await Promise.all([
      httpProbe(cfg.primaryPort, '/api/health', cfg.heartbeatTimeoutMs),
      httpProbe(cfg.guardianPort, '/', 2000),
    ]);

    clusterState.lastPingMs = primaryRes.latency;
    clusterState.guardianAlive = Boolean(guardianRes.ok && guardianRes.data && guardianRes.data.guardianPid);

    if (primaryRes.ok && primaryRes.data && primaryRes.data.ok) {
      clusterState.primaryFails = 0;
      clusterState.consecutiveSuccesses += 1;
      clusterState.lastPrimaryHealth = primaryRes.data;
      if (primaryRes.data.pid) clusterState.lastKnownPrimaryPid = primaryRes.data.pid;
      syncCredentialsBackup();
    } else {
      clusterState.primaryFails += 1;
      clusterState.consecutiveSuccesses = 0;
      clusterState.lastPrimaryHealth = null;
      if (!clusterState.guardianAlive) {
        addEvent('HEARTBEAT_FAIL', `Primário sem resposta (${clusterState.primaryFails}/${cfg.failoverThreshold}): ${primaryRes.error || primaryRes.statusCode || 'erro'}`);
      }
    }

    const decision = evaluateClusterState(
      {
        role: clusterState.role,
        primaryFails: clusterState.primaryFails,
        primaryHealth: clusterState.lastPrimaryHealth,
        consecutiveSuccesses: clusterState.consecutiveSuccesses,
        manualOverride: clusterState.manualOverride,
        guardianAlive: clusterState.guardianAlive,
      },
      cfg
    );

    clusterState.manualOverride = null;

    if (decision.action === 'promote') {
      promoteToActive(decision.reason, cfg);
    } else if (decision.action === 'demote') {
      demoteToStandby(decision.reason);
    }
  } finally {
    heartbeatBusy = false;
  }
}

// ── 5. Servidor HTTP Local (127.0.0.1:10001) com Proteção Anti-CSRF ──────────

function isAuthorizedMutation(req, cfg) {
  const origin = req.headers.origin;
  const allowedOrigins = new Set([`http://localhost:${cfg.backupPort}`, `http://127.0.0.1:${cfg.backupPort}`]);
  if (origin && !allowedOrigins.has(origin)) {
    return { ok: false, code: 403, error: 'Origem cross-origin bloqueada (anti-CSRF).' };
  }
  const key = extractApiKey(req);
  const hasConfiguredKeys = Boolean(process.env.API_SECRET_KEY || process.env.APP_MASTER_KEY);
  if (hasConfiguredKeys && !isValidApiKey(key)) {
    return { ok: false, code: 401, error: 'Cabeçalho X-API-Key obrigatório para comandos administrativos.' };
  }
  return { ok: true };
}

function renderDashboardHtml(cfg) {
  const isStandby = clusterState.role === 'STANDBY';
  const roleColor = isStandby ? '#f59e0b' : '#10b981';
  const roleText = isStandby ? 'STANDBY (WATCHDOG PASSIVO)' : 'ATIVO (CONTINGÊNCIA)';
  const primaryOnline = !!(clusterState.lastPrimaryHealth && clusterState.lastPrimaryHealth.ok);
  const primaryBadgeColor = primaryOnline ? '#10b981' : '#ef4444';
  const primaryBadgeText = primaryOnline ? 'ONLINE E SAUDÁVEL' : 'OFFLINE / RECONECTANDO';

  const escapeHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const eventsHtml = clusterState.events
    .slice(0, 12)
    .map(
      (e) => `
    <div style="padding: 8px 12px; margin-bottom: 6px; background: rgba(255,255,255,0.03); border-left: 3px solid ${
      e.type.includes('FAIL') ? '#ef4444' : e.type.includes('SPAWN') || e.type.includes('TRIGGERED') ? '#10b981' : '#3b82f6'
    }; font-family: monospace; font-size: 12px; border-radius: 4px;">
      <span style="color: #94a3b8;">[${escapeHtml(e.timestamp.slice(11, 19))}]</span>
      <b style="color: #f1f5f9;">[${escapeHtml(e.type)}]</b>
      <span style="color: #cbd5e1;">${escapeHtml(e.detail)}</span>
    </div>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>PreçoSmart — Monitor de Alta Disponibilidade</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0f172a; color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 24px; }
    .container { max-width: 1000px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #1e293b; padding-bottom: 16px; margin-bottom: 24px; }
    .header h1 { font-size: 20px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 24px; }
    .card { background: #1e293b; border-radius: 12px; padding: 20px; border: 1px solid #334155; }
    .card h2 { font-size: 15px; color: #94a3b8; text-transform: uppercase; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; }
    .status-badge { font-size: 11px; font-weight: bold; padding: 4px 10px; border-radius: 20px; }
    .metric { margin: 10px 0; display: flex; justify-content: space-between; font-size: 14px; border-bottom: 1px solid rgba(255,255,255,0.05); padding-bottom: 6px; }
    .metric span { color: #94a3b8; }
    .events-panel { background: #1e293b; border-radius: 12px; padding: 20px; border: 1px solid #334155; }
    .events-panel h3 { font-size: 15px; margin-bottom: 12px; color: #cbd5e1; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🛡️ PreçoSmart — Monitor de Alta Disponibilidade</h1>
      <span style="font-size: 13px; color: #94a3b8;">Guardião (${cfg.guardianPort}): ${clusterState.guardianAlive ? '🟢 Ativo' : '🔴 Offline'}</span>
    </div>
    <div class="grid">
      <div class="card">
        <h2>
          <span>Bot Principal (${cfg.primaryPort})</span>
          <span class="status-badge" style="background: ${primaryBadgeColor}22; color: ${primaryBadgeColor}; border: 1px solid ${primaryBadgeColor};">${primaryBadgeText}</span>
        </h2>
        <div class="metric"><span>PID:</span> <b>${clusterState.lastPrimaryHealth?.pid || '—'}</b></div>
        <div class="metric"><span>WhatsApp:</span> <b>${clusterState.lastPrimaryHealth?.connected ? '✅ Conectado' : '❌ Desconectado'}</b></div>
        <div class="metric"><span>Piloto Automático:</span> <b>${clusterState.lastPrimaryHealth?.autopilot ? '✅ Ativo' : 'Pausado'}</b></div>
        <div class="metric"><span>Fila Persistente:</span> <b>${clusterState.lastPrimaryHealth?.queueLength ?? 0}</b></div>
        <div class="metric"><span>Memória RSS:</span> <b>${clusterState.lastPrimaryHealth?.rssMb ?? '—'} MB</b></div>
        <div class="metric"><span>Latência:</span> <b>${clusterState.lastPingMs != null ? clusterState.lastPingMs + ' ms' : '—'}</b></div>
      </div>
      <div class="card">
        <h2>
          <span>Watchdog Backup (${cfg.backupPort})</span>
          <span class="status-badge" style="background: ${roleColor}22; color: ${roleColor}; border: 1px solid ${roleColor};">${roleText}</span>
        </h2>
        <div class="metric"><span>Papel:</span> <b style="color:${roleColor};">${clusterState.role}</b></div>
        <div class="metric"><span>Guardião Ativo:</span> <b>${clusterState.guardianAlive ? '✅ Sim (Supervisor Único)' : '⚠️ Não'}</b></div>
        <div class="metric"><span>Auto-Failback:</span> <b>${cfg.autoFailback ? '✅ Ativado' : 'Desativado'}</b></div>
        <div class="metric"><span>Backup Sessão:</span> <b>${fs.existsSync(CREDS_BACKUP) ? '✅ Sincronizado' : 'Pendente'}</b></div>
        <div class="metric"><span>Uptime:</span> <b>${Math.floor((Date.now() - clusterState.startedAt) / 1000)}s</b></div>
      </div>
    </div>
    <div class="events-panel">
      <h3>Histórico de Eventos</h3>
      <div>${eventsHtml || '<p style="color:#64748b;font-size:13px;">Nenhum evento registrado.</p>'}</div>
    </div>
  </div>
  <script>setTimeout(() => window.location.reload(), 5000);</script>
</body>
</html>`;
}

function startBackupServer(cfg = loadBackupConfig()) {
  addEvent('SERVER_START', `Iniciando Watchdog de Alta Disponibilidade em 127.0.0.1:${cfg.backupPort}...`);
  addEvent('STANDBY_READY', `Monitorando Bot (${cfg.primaryPort}) e Guardião (${cfg.guardianPort}) a cada ${cfg.heartbeatIntervalMs / 1000}s`);

  const heartbeatTimer = setInterval(() => heartbeatCycle(cfg), cfg.heartbeatIntervalMs);
  heartbeatCycle(cfg);

  const server = http.createServer((req, res) => {
    securityHeaders(req, res, () => {});
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderDashboardHtml(cfg));
    }

    if (req.method === 'GET' && (url.pathname === '/api/cluster-status' || url.pathname === '/api/status')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        role: clusterState.role,
        guardianAlive: clusterState.guardianAlive,
        backupPid: process.pid,
        contingencyBotPid: clusterState.childBot ? clusterState.childBot.pid : null,
        primary: {
          port: cfg.primaryPort,
          online: !!(clusterState.lastPrimaryHealth && clusterState.lastPrimaryHealth.ok),
          fails: clusterState.primaryFails,
          threshold: cfg.failoverThreshold,
          health: clusterState.lastPrimaryHealth,
          lastPingMs: clusterState.lastPingMs,
        },
        cluster: {
          uptimeSec: Math.floor((Date.now() - clusterState.startedAt) / 1000),
          events: clusterState.events.slice(0, 10),
        },
      }, null, 2));
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, role: clusterState.role, guardianAlive: clusterState.guardianAlive, pid: process.pid }));
    }

    if (req.method === 'POST' && url.pathname === '/api/force-failover') {
      const auth = isAuthorizedMutation(req, cfg);
      if (!auth.ok) {
        res.writeHead(auth.code, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: auth.error }));
      }
      clusterState.manualOverride = 'force-failover';
      promoteToActive('Comando manual autenticado via API', cfg);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, role: clusterState.role, message: 'Comando de failover processado.' }));
    }

    if (req.method === 'POST' && url.pathname === '/api/standby') {
      const auth = isAuthorizedMutation(req, cfg);
      if (!auth.ok) {
        res.writeHead(auth.code, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: auth.error }));
      }
      clusterState.manualOverride = 'force-standby';
      demoteToStandby('Comando manual autenticado via API');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, role: clusterState.role, message: 'Servidor de backup retornado para modo STANDBY.' }));
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(cfg.backupPort, '127.0.0.1', () => {
    addEvent('LISTEN_OK', `✅ Watchdog acessível em http://127.0.0.1:${cfg.backupPort}`);
  });

  const shutdown = () => {
    clearInterval(heartbeatTimer);
    if (clusterState.childBot) {
      try { clusterState.childBot.kill('SIGTERM'); } catch (_) {}
    }
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return { server, heartbeatTimer, state: clusterState };
}

if (require.main === module) {
  startBackupServer();
}

module.exports = {
  loadBackupConfig,
  evaluateClusterState,
  startBackupServer,
};
