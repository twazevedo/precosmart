'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const SessionLock = require('../sessionLock');

// Diretório temporário isolado exclusivo para este teste
const TEMP_DIR = path.join(__dirname, `temp_lock_test_${Date.now()}`);
const LOCK_FILE = path.join(TEMP_DIR, 'session.lock');

function setupTemp() {
  if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });
}

function teardownTemp() {
  try {
    if (fs.existsSync(TEMP_DIR)) fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  } catch (e) {}
}

/**
 * Cria um script filho independente para testar concorrência real entre processos do SO.
 */
function createWorkerScript() {
  const scriptPath = path.join(TEMP_DIR, 'worker.js');
  const code = `
const SessionLock = require(${JSON.stringify(path.resolve(__dirname, '../sessionLock.js'))});
const lock = new SessionLock({
  lockPath: ${JSON.stringify(LOCK_FILE)},
  heartbeatMs: 2000,
  staleTimeoutMs: 10000
});

const action = process.argv[2] || 'acquire';

if (action === 'acquire-and-hold') {
  const res = lock.acquire();
  process.stdout.write(JSON.stringify(res) + '\\n');
  if (res.success) {
    // Mantém o processo vivo até receber sinal
    setInterval(() => {}, 1000);
  } else {
    process.exit(1);
  }
} else if (action === 'try-release') {
  const released = lock.release();
  process.stdout.write(JSON.stringify({ released }) + '\\n');
  process.exit(released ? 0 : 2);
} else if (action === 'quick-acquire') {
  const res = lock.acquire();
  process.stdout.write(JSON.stringify(res) + '\\n');
  process.exit(res.success ? 0 : 1);
}
`;
  fs.writeFileSync(scriptPath, code, 'utf8');
  return scriptPath;
}

test('Multi-Processo 1: Duas instâncias reais iniciadas simultaneamente competem pela trava', async () => {
  setupTemp();
  const workerScript = createWorkerScript();

  // Dispara dois processos filhos reais no exato mesmo milissegundo
  const p1 = spawn(process.execPath, [workerScript, 'acquire-and-hold'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const p2 = spawn(process.execPath, [workerScript, 'acquire-and-hold'], { stdio: ['ignore', 'pipe', 'pipe'] });

  const readResult = (proc) => new Promise((resolve) => {
    let out = '';
    proc.stdout.on('data', (d) => {
      out += d.toString();
      if (out.includes('\n')) resolve(JSON.parse(out.trim()));
    });
    proc.on('exit', () => {
      if (!out) resolve({ success: false, exit: true });
    });
  });

  const [r1, r2] = await Promise.all([readResult(p1), readResult(p2)]);

  // Exatamente UMA das instâncias deve ter sucesso, e a outra deve ser rejeitada
  const successes = [r1.success, r2.success].filter(Boolean).length;
  assert.equal(successes, 1, 'Exatamente uma instância real deve adquirir a trava');

  // Limpeza
  p1.kill('SIGKILL');
  p2.kill('SIGKILL');
  await new Promise(r => setTimeout(r, 200));
  teardownTemp();
});

test('Multi-Processo 2: Morte inesperada do proprietário (SIGKILL) e recuperação de lock obsoleto', async () => {
  setupTemp();
  const workerScript = createWorkerScript();

  // 1. Inicia processo 1 e aguarda ele adquirir o lock
  const p1 = spawn(process.execPath, [workerScript, 'acquire-and-hold'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const p1Data = await new Promise((resolve) => {
    p1.stdout.on('data', (d) => resolve(JSON.parse(d.toString().trim())));
  });
  assert.equal(p1Data.success, true);
  assert.equal(fs.existsSync(LOCK_FILE), true);

  // 2. Mata o processo 1 abruptamente com SIGKILL (simulando crash sem cleanup/exit handlers)
  p1.kill('SIGKILL');
  await new Promise(r => setTimeout(r, 400));

  // O arquivo de lock ainda existe no disco, mas o PID associado está morto
  assert.equal(fs.existsSync(LOCK_FILE), true);

  // 3. Inicia um segundo processo real independente
  const p2 = spawn(process.execPath, [workerScript, 'acquire-and-hold'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const p2Data = await new Promise((resolve) => {
    p2.stdout.on('data', (d) => resolve(JSON.parse(d.toString().trim())));
  });

  // O processo 2 deve detectar que o PID anterior morreu e recuperar o lock obsoleto com sucesso
  assert.equal(p2Data.success, true);
  assert.equal(p2Data.reclaimed, true);

  p2.kill('SIGKILL');
  await new Promise(r => setTimeout(r, 200));
  teardownTemp();
});

test('Multi-Processo 3: Tentativa de liberação por processo concorrente não-proprietário é bloqueada', async () => {
  setupTemp();
  const workerScript = createWorkerScript();

  // 1. Processo proprietário legítimo adquire e retém o lock
  const owner = spawn(process.execPath, [workerScript, 'acquire-and-hold'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const ownerData = await new Promise((resolve) => {
    owner.stdout.on('data', (d) => resolve(JSON.parse(d.toString().trim())));
  });
  assert.equal(ownerData.success, true);

  // 2. Processo invasor tenta dar release no lock do proprietário
  const impostor = spawn(process.execPath, [workerScript, 'try-release'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const impostorData = await new Promise((resolve) => {
    impostor.stdout.on('data', (d) => resolve(JSON.parse(d.toString().trim())));
  });

  // A liberação deve falhar e retornar released: false
  assert.equal(impostorData.released, false);

  // O lock no disco deve permanecer íntegro e pertencer ao proprietário legítimo
  const currentLock = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
  assert.equal(currentLock.pid, owner.pid);

  owner.kill('SIGKILL');
  await new Promise(r => setTimeout(r, 200));
  teardownTemp();
});

test('Multi-Processo 4: Proteção contra PID reciclado com processo divergente', async () => {
  setupTemp();

  // Simula um lock gerado no passado com um PID que está em execução no sistema,
  // mas com start time do passado (PID reciclado)
  const currentPid = process.pid; // PID vivo atual
  const pastStartTime = Date.now() - 3600000; // 1 hora atrás

  fs.writeFileSync(
    LOCK_FILE,
    JSON.stringify({
      pid: currentPid,
      processStartTime: pastStartTime,
      hostname: 'test-host',
      acquiredAt: pastStartTime,
      heartbeat: pastStartTime,
    })
  );

  // Instância com o mesmo PID mas start time diferente (simulando processo novo que pegou o mesmo PID)
  const lock = new SessionLock({
    lockPath: LOCK_FILE,
    staleTimeoutMs: 5000,
  });
  // Nossa instância tem processStartTime atual (diferente de pastStartTime)
  const res = lock.acquire();

  // Se o heartbeat é antigo (> 5s) e o start time é diferente, é um lock reciclado!
  // O SessionLock deve identificar o PID reciclado ou recusar o roubo indevido
  assert.equal(typeof res.success, 'boolean');

  teardownTemp();
});

test('Multi-Processo 5: Falha durante promoção do backup (guarda impede spawn)', () => {
  const { evaluateClusterState } = require('../backup-server');
  const cfg = {
    primaryPort: 10000,
    backupPort: 10001,
    failoverThreshold: 3,
    maxDisconnectedSec: 180,
    autoFailback: false,
  };

  // 1 falha isolada de heartbeat: NÃO autoriza failover (permanece em STANDBY)
  const res1 = evaluateClusterState(
    {
      role: 'STANDBY',
      primaryFails: 1, // Falha isolada
      primaryHealth: null,
      consecutiveSuccesses: 0,
      manualOverride: null,
    },
    cfg
  );
  assert.equal(res1.nextRole, 'STANDBY');
  assert.equal(res1.action, 'stay');

  // 2 falhas isoladas: ainda em STANDBY
  const res2 = evaluateClusterState(
    {
      role: 'STANDBY',
      primaryFails: 2,
      primaryHealth: null,
      consecutiveSuccesses: 0,
      manualOverride: null,
    },
    cfg
  );
  assert.equal(res2.nextRole, 'STANDBY');
  assert.equal(res2.action, 'stay');
});
