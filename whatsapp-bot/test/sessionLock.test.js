'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const SessionLock = require('../sessionLock');

const TEST_LOCK = path.join(__dirname, 'fixtures', 'test-session.lock');

// Garante limpeza antes e depois
function cleanup() {
  try {
    if (fs.existsSync(TEST_LOCK)) fs.unlinkSync(TEST_LOCK);
  } catch (e) {}
}

test('1. Aquisição inicial da trava exclusiva obtém posse com sucesso', () => {
  cleanup();
  const lock = new SessionLock({ lockPath: TEST_LOCK });
  const res = lock.acquire();
  assert.equal(res.success, true);
  assert.equal(fs.existsSync(TEST_LOCK), true);

  const data = lock.readLock();
  assert.equal(data.pid, process.pid);
  assert.equal(typeof data.processStartTime, 'number');
  assert.equal(typeof data.heartbeat, 'number');

  lock.release();
  assert.equal(fs.existsSync(TEST_LOCK), false);
});

test('2. Segunda instância tentando abrir a mesma sessão é rejeitada (Anti-Split-Brain)', () => {
  cleanup();
  const lock1 = new SessionLock({ lockPath: TEST_LOCK });
  const res1 = lock1.acquire();
  assert.equal(res1.success, true);

  // Simula uma segunda instância em outro objeto
  const lock2 = new SessionLock({ lockPath: TEST_LOCK });
  // Muda temporariamente processStartTime da lock2 para simular outro processo
  lock2.processStartTime = lock1.processStartTime + 50000;
  lock2.isOwner = false;

  // Cria lock temporário simulando PID vivo concorrente
  const res2 = lock2.acquire();
  // Se o PID for o mesmo process.pid mas com start time diferente, o lock existente pertence ao lock1
  // Como process.pid está vivo, o lock2 não pode roubar o lock
  assert.equal(res2.success, false);
  assert.match(res2.reason, /Sessão ativa e saudável no processo/);

  lock1.release();
  cleanup();
});

test('3. Tentativa de liberação por processo não-proprietário é rejeitada', () => {
  cleanup();
  const ownerLock = new SessionLock({ lockPath: TEST_LOCK });
  ownerLock.acquire();

  // Outro processo tentando dar release
  const impostorLock = new SessionLock({ lockPath: TEST_LOCK });
  impostorLock.processStartTime = ownerLock.processStartTime + 99999;
  impostorLock.isOwner = false;

  const released = impostorLock.release();
  assert.equal(released, false);
  // O arquivo de lock deve continuar existindo e pertencendo ao proprietário legítimo
  assert.equal(fs.existsSync(TEST_LOCK), true);
  const data = ownerLock.readLock();
  assert.equal(data.processStartTime, ownerLock.processStartTime);

  ownerLock.release();
  assert.equal(fs.existsSync(TEST_LOCK), false);
  cleanup();
});

test('4. Recuperação controlada de lock obsoleto (processo anterior encerrou inesperadamente)', () => {
  cleanup();
  // Grava manualmente um lock com um PID comprovadamente inexistente no SO
  const deadPid = 99999998;
  const lockDir = path.dirname(TEST_LOCK);
  if (!fs.existsSync(lockDir)) fs.mkdirSync(lockDir, { recursive: true });

  fs.writeFileSync(
    TEST_LOCK,
    JSON.stringify({
      pid: deadPid,
      processStartTime: Date.now() - 60000,
      hostname: 'test-host',
      acquiredAt: Date.now() - 60000,
      heartbeat: Date.now() - 60000,
    })
  );

  const newInstance = new SessionLock({ lockPath: TEST_LOCK });
  const res = newInstance.acquire();

  assert.equal(res.success, true);
  assert.equal(res.reclaimed, true);
  assert.match(res.reason, /Lock obsoleto recuperado/);

  // Agora o lock deve conter o PID do processo atual
  const activeLock = newInstance.readLock();
  assert.equal(activeLock.pid, process.pid);

  newInstance.release();
  cleanup();
});

test('5. Lock corrompido é identificado e redefinido com segurança', () => {
  cleanup();
  const lockDir = path.dirname(TEST_LOCK);
  if (!fs.existsSync(lockDir)) fs.mkdirSync(lockDir, { recursive: true });

  // Grava JSON inválido
  fs.writeFileSync(TEST_LOCK, '{ broken json corrupted content ...');

  const lock = new SessionLock({ lockPath: TEST_LOCK });
  const res = lock.acquire();

  assert.equal(res.success, true);
  assert.equal(res.reclaimed, true);
  assert.equal(res.reason, 'Lock corrompido foi redefinido');

  lock.release();
  cleanup();
});
