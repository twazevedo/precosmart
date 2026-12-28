'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const engine = require('../instagramLearningEngine');

function makeTempMemoryPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-mem-'));
  return path.join(dir, 'learning_memory.json');
}

test('1. Regra Anti-Repetição bloqueia quarentena (legenda_link_direto_v1) e força método inédito', () => {
  const memPath = makeTempMemoryPath();
  const sel1 = engine.selectNextInstagramMethod({ memoryPath: memPath, now: new Date('2026-12-28T12:00:00Z') });
  assert.notEqual(sel1.metodo_id, 'legenda_link_direto_v1');
  assert.equal(sel1.modo, 'INEDITO');
  assert.ok(sel1.variacao_controlada);

  // Registra sucesso do 1º método e verifica que a 2ª rodada NÃO repete o mesmo método
  engine.recordExecutionSuccess({
    memoryPath: memPath,
    metodo_id: sel1.metodo_id,
    agente: sel1.agente,
    modo: sel1.modo,
    variacao_controlada: sel1.variacao_controlada,
    contexto: 'Nike Brasil'
  });

  const sel2 = engine.selectNextInstagramMethod({ memoryPath: memPath, now: new Date('2026-12-28T18:00:00Z') });
  assert.notEqual(sel2.metodo_id, sel1.metodo_id);
  assert.notEqual(sel2.metodo_id, 'legenda_link_direto_v1');
});

test('2. Tipo A (Erro Técnico) coloca método em quarentena e pausa em rate-limit', () => {
  const memPath = makeTempMemoryPath();
  const now = new Date('2026-12-28T12:00:00Z');
  engine.recordTechnicalFailure({
    memoryPath: memPath,
    metodo_id: 'curiosidade_economia_real_v1',
    causa_provavel: 'HTTP 429 Instagram rate limit',
    novo_metodo_tentado: 'pausa_rate_limit',
    isRateLimit: true,
    cooldownHours: 12,
    now
  });

  const mem = engine.loadLearningMemory(memPath);
  assert.equal(engine.isMethodQuarantined(mem, 'curiosidade_economia_real_v1', now.getTime()), true);
  const rl = engine.isInstagramRateLimited(memPath, now.getTime() + 60000);
  assert.equal(rl.paused, true);
  assert.match(mem.historico_execucoes[0].o_que_mudou_proximo_ciclo, /pausada/i);
});

test('3. Tipo B (Performance) marca SATURADO_OU_FRACO, remove dos validados e salva hipótese', () => {
  const memPath = makeTempMemoryPath();
  const now = new Date('2026-12-28T12:00:00Z');
  engine.recordPerformanceFailure({
    memoryPath: memPath,
    metodo_id: 'comparativo_de_por_carrossel_v2',
    motivo: 'Alcance caiu nos últimos 2 posts',
    nova_hipotese: 'Testar gancho de curiosidade com pergunta no final',
    now
  });

  const mem = engine.loadLearningMemory(memPath);
  assert.equal(mem.metodos_validados.some((v) => v.metodo_id === 'comparativo_de_por_carrossel_v2'), false);
  const q = mem.metodos_em_quarentena.find((m) => m.metodo_id === 'comparativo_de_por_carrossel_v2');
  assert.equal(q.status, 'SATURADO_OU_FRACO');
  assert.match(q.nova_hipotese, /curiosidade/i);
});

test('4. Build de legenda orgânica nunca coloca URL na 1ª linha, inclui economia real, link na bio e aviso explícito de afiliado', () => {
  for (const m of engine.METHOD_CATALOG) {
    const out = engine.buildOrganicCaptionWithMethod(
      { method: m, variacao_obj: m.variacoes[0] },
      {
        title: 'Tênis Nike Air Max Excee Masculino',
        store: 'Nike Brasil',
        price: 'R$ 349,90',
        oldPrice: 'R$ 599,90'
      }
    );
    const firstLine = out.caption.split('\n')[0];
    assert.doesNotMatch(firstLine, /https?:\/\//i);
    assert.match(out.caption, /250,00/);
    assert.match(out.caption, /LINK DO PRODUTO NA BIO/i);
    assert.match(out.caption, /afiliado oficial/i);
    assert.match(out.caption, /você não paga nada a mais/i);
    assert.equal(out.discountPercent, 42);
  }
});

test('5. Legenda pública nunca expõe termos técnicos como (API) nem gera erro "nesse Creatina"', () => {
  assert.equal(engine.sanitizePublicStoreName('Shopee Oficial (API)'), 'Shopee Oficial');
  assert.equal(engine.sanitizePublicStoreName('Mercado Livre (Scraper)'), 'Mercado Livre');
  for (const m of engine.METHOD_CATALOG) {
    const out = engine.buildOrganicCaptionWithMethod(
      { method: m, variacao_obj: m.variacoes[0] },
      {
        title: 'Creatina Monohidratada Pura 300g Dark Lab',
        store: 'Shopee Oficial (API)',
        price: 'R$ 39,90',
        oldPrice: 'R$ 75,28'
      }
    );
    assert.doesNotMatch(out.caption, /\bAPI\b|\(API\)/i);
    assert.doesNotMatch(out.caption, /nesse Creatina/i);
    assert.match(out.caption, /Shopee Oficial/);
  }
});
