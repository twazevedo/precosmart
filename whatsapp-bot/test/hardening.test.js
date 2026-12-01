/**
 * @file hardening.test.js — Suíte de Verificação dos 6 Pilares de Produção 24/7
 * Cobre: LRUCache, escrita atômica, DedupStore unificado, DispatchQueue anti-ban,
 * configLoader (modo noturno unificado), pechinchouCrawler (preço milhar + Magalu),
 * mirror (IDs canônicos Awin/KaBuM/pontuação + anti-SSRF), mongoAuth, db.js,
 * security.js (anti-CSRF loopback), autoGitSync (opt-in seguro), backup-server (anti-split-brain)
 * e validação de magic bytes de imagens no bot.js.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { LRUCache } = require('../lruCache');
const { writeJsonAtomicSync, writeJsonAtomic, readJsonSafeSync } = require('../atomicFile');
const { DedupStore } = require('../dedupStore');
const DispatchQueue = require('../dispatchQueue');
const { isNightModeEnabled, isWithinQuietHours, getAntiFloodConfig, getAwinMerchants, getPechinchouStoreSlugs } = require('../configLoader');
const { parsePriceBRL, convertMagaluLink } = require('../pechinchouCrawler');
const { extractCanonicalId, isSafePublicUrlAsync, isSafePublicUrl, replaceAffiliateTags } = require('../mirror');
const { parsePayload } = require('../mongoAuth');
const { createStore } = require('../db');
const { requireApiAuth, encryptSecret, resetMasterKeyCache } = require('../security');
const { runGitSync, ALLOWED_SYNC_PATHS } = require('../autoGitSync');
const { evaluateClusterState, loadBackupConfig } = require('../backup-server');
const { evaluateHealth, loadConfig: loadGuardianConfig } = require('../guardian');
const SessionLock = require('../sessionLock');
const { isValidImageBuffer, clampBatchCount } = require('../bot');

function makeTmpDir(prefix = 'ps-hardening-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('1. LRUCache: respeita maxSize (eviction LRU) e expiração por TTL', async () => {
  const cache = new LRUCache({ maxSize: 2, ttlMs: 80 });
  cache.set('a', 1);
  cache.set('b', 2);
  // Acessa 'a' para torná-la mais recente que 'b'
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3);

  assert.equal(cache.get('b'), undefined, 'Chave menos usada ("b") deve ser removida');
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.size, 2);

  await new Promise((r) => setTimeout(r, 110));
  assert.equal(cache.get('a'), undefined, 'Chave expirada por TTL deve retornar undefined');
});

test('2. atomicFile: gravação atômica síncrona e assíncrona sem deixar arquivos .tmp', async () => {
  const dir = makeTmpDir();
  const f1 = path.join(dir, 'sync.json');
  const f2 = path.join(dir, 'async.json');

  writeJsonAtomicSync(f1, { ok: true, n: 42 });
  await writeJsonAtomic(f2, { ok: true, list: [1, 2, 3] });

  assert.deepEqual(readJsonSafeSync(f1), { ok: true, n: 42 });
  assert.deepEqual(readJsonSafeSync(f2), { ok: true, list: [1, 2, 3] });

  const leftovers = fs.readdirSync(dir).filter((f) => f.includes('.tmp'));
  assert.equal(leftovers.length, 0, 'Não deve sobrar arquivo temporário após rename atômico');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('3. DedupStore: deduplicação unificada sobrevive a reinício e respeita TTL', () => {
  const dir = makeTmpDir();
  const stateFile = path.join(dir, 'dedup.json');

  const store1 = new DedupStore({ filePath: stateFile, ttlMs: 60000 });
  const offer = { canonicalIds: ['kabum:461746'], keyword: 'ssd kingston nv2 1tb', rawText: 'Oferta SSD Kingston 1TB por R$ 299' };

  assert.equal(store1.isDuplicate(offer), false);
  store1.recordSent(offer);
  assert.equal(store1.isDuplicate(offer), true);

  // Nova instância simulando reinício do processo Node.js
  const store2 = new DedupStore({ filePath: stateFile, ttlMs: 60000 });
  assert.equal(store2.isDuplicate({ canonicalIds: ['kabum:461746'] }), true, 'Deduplicação por ID deve sobreviver a reinício');
  assert.equal(store2.isDuplicate({ keyword: 'ssd kingston nv2 1tb' }), true, 'Deduplicação por keyword deve sobreviver a reinício');

  // Expiração por TTL no futuro
  assert.equal(store2.isDuplicate(offer, Date.now() + 120000), false, 'Após TTL expirar, deve permitir novo envio');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('4. DispatchQueue: jitter aleatório, limite horário, pausa sem perder fila e persistência', async () => {
  const dir = makeTmpDir();
  const queueFile = path.join(dir, 'queue.json');

  let paused = false;
  const deliveredIds = [];
  const sleeps = [];

  const q = new DispatchQueue({
    statePath: queueFile,
    getConfig: () => ({
      minDelayMs: 1000,
      maxDelayMs: 2500,
      maxMessagesPerHour: 2,
      maxQueueDay: 10,
      maxQueueNight: 5,
      maxRetries: 2
    }),
    isConnected: () => true,
    isPaused: () => paused,
    isNightQuietHours: () => false,
    sleepFn: async (ms) => { sleeps.push(ms); },
    sendFn: async (item) => {
      deliveredIds.push(item.id);
      return { delivered: 1 };
    },
    log: () => {}
  });

  // Valida jitter dentro dos limites
  for (let i = 0; i < 20; i++) {
    const d = q.pickRandomDelayMs();
    assert.ok(d >= 1000 && d <= 2500, `Delay ${d}ms deve ficar entre 1000ms e 2500ms`);
  }

  // Pausa ANTES de enfileirar: fila DEVE preservar os itens sem descartar!
  paused = true;
  q.enqueue({ id: 'o1', text: 'Oferta 1 https://www.kabum.com.br/produto/1' });
  q.enqueue({ id: 'o2', text: 'Oferta 2 https://www.kabum.com.br/produto/2' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(q.length, 2, 'Pausar NÃO pode limpar a fila');
  assert.equal(deliveredIds.length, 0);

  // Recarrega fila de disco simulando restart com 2 itens pendentes
  const qReloaded = new DispatchQueue({
    statePath: queueFile,
    getConfig: () => ({ minDelayMs: 1000, maxDelayMs: 2000, maxMessagesPerHour: 2, maxQueueDay: 10, maxQueueNight: 5, maxRetries: 2 }),
    isConnected: () => true,
    isPaused: () => false,
    isNightQuietHours: () => false,
    sleepFn: async (ms) => { sleeps.push(ms); },
    sendFn: async (item) => {
      deliveredIds.push(item.id);
      return { delivered: 1 };
    },
    log: () => {}
  });
  assert.equal(qReloaded.length, 2, 'Fila persistida deve sobreviver ao reinício');

  await qReloaded.runWorker();
  assert.deepEqual(deliveredIds, ['o1', 'o2']);
  assert.equal(qReloaded.getHourlySentCount(), 2);
  assert.ok(qReloaded.getWaitUntilHourlySlotMs() > 0, 'Ao atingir teto horário (2/h), deve retornar tempo de espera');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('5. configLoader: unifica NIGHT_MODE / ENABLE_NIGHT_MODE / DISABLE_NIGHT_MODE e janela que cruza meia-noite', () => {
  assert.equal(isNightModeEnabled({ ENABLE_NIGHT_MODE: 'true' }), true);
  assert.equal(isNightModeEnabled({ NIGHT_MODE: 'true' }), true);
  assert.equal(isNightModeEnabled({ DISABLE_NIGHT_MODE: 'true' }), false);
  assert.equal(isNightModeEnabled({ ENABLE_NIGHT_MODE: 'false' }), false);

  // 02:00 BRT = 05:00 UTC -> dentro de 23:30..07:30
  const date2amBrt = new Date('2026-06-15T05:00:00Z');
  assert.equal(isWithinQuietHours(date2amBrt, { ENABLE_NIGHT_MODE: 'true', TZ: 'America/Sao_Paulo' }), true);
  // 14:00 BRT = 17:00 UTC -> fora de 23:30..07:30
  const date2pmBrt = new Date('2026-06-15T17:00:00Z');
  assert.equal(isWithinQuietHours(date2pmBrt, { ENABLE_NIGHT_MODE: 'true', TZ: 'America/Sao_Paulo' }), false);

  assert.ok(getAwinMerchants().length >= 18, 'config/stores.json deve carregar todos os anunciantes AWIN');
  assert.ok(getPechinchouStoreSlugs().length >= 10, 'Slugs Pechinchou devem vir do config central');
  const af = getAntiFloodConfig({ ANTI_FLOOD_MIN_SECONDS: '80', ANTI_FLOOD_MAX_SECONDS: '150', MAX_MESSAGES_PER_HOUR: '20' });
  assert.equal(af.minDelayMs, 80000);
  assert.equal(af.maxDelayMs, 150000);
  assert.equal(af.maxMessagesPerHour, 20);
});

test('6. pechinchouCrawler: corrige preço com milhar (1.299,00) e slug Magalu oficial (magazineprecosmartvip)', () => {
  assert.equal(parsePriceBRL('1.299,00'), 1299);
  assert.equal(parsePriceBRL('R$ 3.499,90'), 3499.9);
  assert.equal(parsePriceBRL('299,90'), 299.9);
  assert.equal(parsePriceBRL('1299.90'), 1299.9);
  assert.ok(Number.isNaN(parsePriceBRL(null)), 'Entrada nula deve retornar NaN');

  const magaluConverted = convertMagaluLink('https://www.magazineluiza.com.br/smartphone-xyz/p/123456/te/');
  assert.ok(magaluConverted.includes('magazinevoce.com.br/magazineprecosmartvip/'), `Deve usar slug magazineprecosmartvip, obtido: ${magaluConverted}`);
});

test('7. mirror: extractCanonicalId cobre KaBuM, AliExpress, AWIN ued= e isSafePublicUrlAsync bloqueia loopback/privados', async () => {
  assert.equal(extractCanonicalId('https://www.kabum.com.br/produto/461746.'), 'kabum_461746');
  assert.equal(extractCanonicalId('https://pt.aliexpress.com/item/1005006789012345.html'), 'ali_1005006789012345');
  assert.equal(
    extractCanonicalId('https://www.awin1.com/cread.php?awinmid=17729&awinaffid=3077915&ued=https%3A%2F%2Fwww.kabum.com.br%2Fproduto%2F461746'),
    'kabum_461746'
  );

  // Links desconhecidos NÃO devem mais ser convertidos em busca enganosa da Amazon
  const unknown = await replaceAffiliateTags('https://example.org/noticia-qualquer');
  assert.equal(unknown, '', 'Domínio desconhecido deve retornar string vazia e nunca busca falsa na Amazon');

  // Anti-SSRF síncrono e assíncrono
  assert.equal(isSafePublicUrl('http://127.0.0.1:10000/api/reset-session'), false);
  assert.equal(await isSafePublicUrlAsync('http://127.0.0.1:10000/api/reset-session'), false);
  assert.equal(await isSafePublicUrlAsync('http://localhost:10100/stop'), false);
  assert.equal(await isSafePublicUrlAsync('http://169.254.169.254/latest/meta-data/'), false);
});

test('8. mongoAuth: parsePayload retorna null (nunca documento criptografado bruto) se decriptação falhar', () => {
  const prevKey = process.env.ENCRYPTION_KEY;
  process.env.ENCRYPTION_KEY = 'chave_A_valida_para_teste_123456';
  resetMasterKeyCache();

  const encrypted = encryptSecret(JSON.stringify({ registrationId: 999 }));
  const ok = parsePayload({ _id: 'creds', encryptedPayload: encrypted });
  assert.equal(ok.registrationId, 999);

  // Troca chave simulando ENCRYPTION_KEY divergente
  process.env.ENCRYPTION_KEY = 'chave_B_diferente_654321';
  resetMasterKeyCache();
  const failed = parsePayload({ _id: 'creds', encryptedPayload: encrypted });
  assert.equal(failed, null, 'Nunca deve retornar { _id, encryptedPayload } bruto quando decriptação falhar');

  if (prevKey === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = prevKey;
  resetMasterKeyCache();
});

test('9. db.js: createStore.get retorna defaultVal quando chave não existe (não retorna o objeto inteiro)', async () => {
  const storeName = `test_missing_key_${Date.now()}`;
  const store = createStore(storeName);
  await store.set('existente', { valor: 10 });

  const missing = await store.get('chave_inexistente', 'FALLBACK_PADRAO');
  assert.equal(missing, 'FALLBACK_PADRAO', 'Chave ausente deve retornar defaultVal, não o cache inteiro');

  const tempFile = path.join(__dirname, '..', `${storeName}.json`);
  try { fs.unlinkSync(tempFile); } catch (_) {}
});

test('10. security.js: bloqueia CSRF cross-origin em loopback e exige X-API-Key em rotas mutáveis/sensíveis', () => {
  process.env.API_SECRET_KEY = 'chave_segura_hardening_2026';
  const mkRes = () => {
    const r = { code: null, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; } };
    return r;
  };

  // 1) Cross-origin de site malicioso mirando 127.0.0.1 -> 403
  let next1 = false;
  const res1 = mkRes();
  requireApiAuth({ ip: '127.0.0.1', method: 'POST', originalUrl: '/api/reset-session', headers: { origin: 'https://evil.example' } }, res1, () => { next1 = true; });
  assert.equal(next1, false);
  assert.equal(res1.code, 403);

  // 2) POST mutável em loopback sem X-API-Key quando API_SECRET_KEY está configurada -> 401
  let next2 = false;
  const res2 = mkRes();
  requireApiAuth({ ip: '127.0.0.1', method: 'POST', originalUrl: '/api/reset-session', headers: {} }, res2, () => { next2 = true; });
  assert.equal(next2, false);
  assert.equal(res2.code, 401);

  // 3) POST em loopback COM X-API-Key válida -> autorizado!
  let next3 = false;
  const res3 = mkRes();
  requireApiAuth({ ip: '127.0.0.1', method: 'POST', originalUrl: '/api/reset-session', headers: { 'x-api-key': 'chave_segura_hardening_2026' } }, res3, () => { next3 = true; });
  assert.equal(next3, true);
});

test('11. autoGitSync: desativado por padrão e restrito à whitelist segura (nunca session/ nem backups/)', async () => {
  const prev = process.env.ENABLE_AUTO_GIT_SYNC;
  delete process.env.ENABLE_AUTO_GIT_SYNC;

  const res = await runGitSync();
  assert.equal(res.disabled, true, 'autoGitSync deve ficar desativado por padrão');
  assert.equal(res.committed, false);
  assert.ok(Array.isArray(ALLOWED_SYNC_PATHS));
  assert.ok(ALLOWED_SYNC_PATHS.every((p) => !p.includes('session') && !p.includes('backup') && !p.includes('.env')));

  if (prev !== undefined) process.env.ENABLE_AUTO_GIT_SYNC = prev;
});

test('12. Supervisores: SessionLock fora de session/, backup-server bloqueado com guardianAlive e guardian respeita rateLimited', () => {
  assert.ok(!SessionLock.DEFAULT_LOCK_PATH.includes(`${path.sep}session${path.sep}`), 'Lock padrão deve ficar fora da pasta session/');

  const bCfg = loadBackupConfig({});
  assert.equal(bCfg.autoFailback, true, 'autoFailback deve ser true por padrão');

  const decision = evaluateClusterState({
    role: 'STANDBY',
    primaryFails: 10,
    primaryHealth: null,
    consecutiveSuccesses: 0,
    manualOverride: null,
    guardianAlive: true
  }, bCfg);
  assert.equal(decision.action, 'stay', 'Backup NUNCA deve promover enquanto guardian.js estiver vivo');

  const gCfg = loadGuardianConfig({});
  const gDecision = evaluateHealth({
    sinceBootMs: 60 * 60000,
    httpFails: 0,
    health: { connected: true, connectedForSec: 3600, lastDispatchAgoSec: 1800, autopilot: true, nightMode: false, rateLimited: true, rssMb: 200 },
    disconnectedForMs: 0
  }, gCfg);
  assert.equal(gDecision.action, 'ok', 'Guardian não deve reiniciar bot saudável em espera intencional por rateLimited');
});

test('13. bot.js: validação de magic bytes de imagem bloqueia HTML disfarçado e clampBatchCount limita lotes', () => {
  const htmlBuf = Buffer.from('<!DOCTYPE html><html><body>Cloudflare Access Denied</body></html>');
  const jpegBuf = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(16)]);
  const pngBuf  = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(16)]);
  const webpBuf = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(16)]);

  assert.equal(isValidImageBuffer(htmlBuf), false, 'HTML da Cloudflare deve ser rejeitado como imagem');
  assert.equal(isValidImageBuffer(jpegBuf), true, 'JPEG válido deve ser aceito');
  assert.equal(isValidImageBuffer(pngBuf), true, 'PNG válido deve ser aceito');
  assert.equal(isValidImageBuffer(webpBuf), true, 'WebP válido deve ser aceito');

  assert.equal(clampBatchCount(999, 1), 10, 'Lotes acima do teto devem ser limitados por maxBatchCount');
  assert.equal(clampBatchCount(-5, 2), 2);
});
