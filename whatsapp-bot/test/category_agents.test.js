/**
 * @file category_agents.test.js — Testes dos Agentes por Categoria, Anti-Conflito, Fila Justa, Site Link & Segurança
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  CategoryAgentCoordinator,
  classifyOfferCategory,
  appendSiteVitrineFooter
} = require('../categoryAgents');
const { DedupStore } = require('../dedupStore');
const DispatchQueue = require('../dispatchQueue');
const { validateOfferBeforeDispatch } = require('../offerValidator');
const { requireApiAuth, resetAuthFailureTracker } = require('../security');

function makeTmpDir(prefix = 'ps-cat-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('1. classifyOfferCategory separa exatamente as 5 categorias sem conflito nem vazamento', () => {
  assert.equal(classifyOfferCategory({ store: 'TerabyteShop', title: 'Placa de Vídeo RTX 4060 8GB' }), 'hardware_gamer');
  assert.equal(classifyOfferCategory({ store: 'KaBuM! Brasil', title: 'SSD Kingston NV2 1TB NVMe' }), 'hardware_gamer');
  assert.equal(classifyOfferCategory({ store: 'Nike Brasil', title: 'Tênis Nike Revolution 7 Masculino' }), 'moda_calcados');
  assert.equal(classifyOfferCategory({ store: 'Mizuno Brasil', title: 'Camiseta Run Tech Masculina' }), 'moda_calcados');
  assert.equal(classifyOfferCategory({ store: 'Stanley Brasil', title: 'Copo Térmico 473ml' }), 'casa_eletro');
  assert.equal(classifyOfferCategory({ store: 'Amazon Brasil', title: 'Air Fryer Fritadeira Elétrica Mondial 4L' }), 'casa_eletro');
  assert.equal(classifyOfferCategory({ store: 'O Boticário', title: 'Malbec Desodorante Colônia 100ml' }), 'beleza_cuidados');
  assert.equal(classifyOfferCategory({ store: 'Drogaria Venâncio', title: 'Protetor Solar FPS 70 La Roche-Posay' }), 'beleza_cuidados');
  assert.equal(classifyOfferCategory({ store: 'Shopee Oficial', title: 'Mini Processador Elétrico USB', url: 'https://s.shopee.com.br/abc' }), 'shopee_cupons');
  assert.equal(classifyOfferCategory({ type: 'poll', title: 'Enquete do dia' }), null);
  assert.equal(classifyOfferCategory({ source: 'WELCOME', title: 'Boas-vindas' }), null);
});

test('2. CategoryAgentCoordinator protege 100% dos grupos próprios contra eco/espelhamento e aplica rate-limit por grupo', () => {
  const dir = makeTmpDir();
  const coord = new CategoryAgentCoordinator({
    statePath: path.join(dir, 'cat_state.json'),
    env: { ENABLE_COMMUNITY_CATEGORY_AGENTS: 'true' }
  });

  const owned = coord.getAllOwnedGroupJids(['120363428098199018@g.us']);
  // Main VIP + 5 categorias + 2 hubs Comunidade VIP + 1 duplicado Shopee = 9 JIDs protegidos
  assert.equal(owned.has('120363428098199018@g.us'), true);
  assert.equal(owned.has('120363433419619741@g.us'), true); // Moda & calçados
  assert.equal(owned.has('120363433396352194@g.us'), true); // Hardware & PC Gamer
  assert.equal(owned.has('120363414923868957@g.us'), true); // Casa & Eletrodomésticos
  assert.equal(owned.has('120363432501985631@g.us'), true); // Beleza & Cuidados
  assert.equal(owned.has('120363416148418906@g.us'), true); // Achados Shopee & Cupons (ativo)
  assert.equal(owned.has('120363432901536310@g.us'), true); // Achados Shopee & Cupons (duplicado excluído)
  assert.equal(owned.has('120363432904424023@g.us'), true); // Comunidade VIP hub
  assert.equal(owned.has('120363415391696111@g.us'), true); // Comunidade VIP parent

  const now = Date.now();
  const route1 = coord.resolveDeliveryTargets(
    { store: 'TerabyteShop', title: 'RTX 4060 8GB' },
    ['120363428098199018@g.us'],
    now
  );
  assert.equal(route1.categoryId, 'hardware_gamer');
  assert.equal(route1.targets.length, 2);
  assert.equal(route1.targets[0].jid, '120363428098199018@g.us');
  assert.equal(route1.targets[1].jid, '120363433396352194@g.us');

  // Após entregar para Hardware, cooldown bloqueia Hardware por 240s, mas NÃO bloqueia Moda!
  coord.recordGroupDelivery('120363433396352194@g.us', 'RTX 4060', now);
  const route2Hw = coord.resolveDeliveryTargets(
    { store: 'KaBuM! Brasil', title: 'SSD NVMe 1TB' },
    ['120363428098199018@g.us'],
    now + 10000
  );
  assert.equal(route2Hw.targets.length, 1, 'Hardware em cooldown não deve enviar duplicado rápido');
  assert.equal(route2Hw.skippedTargets.some((s) => s.categoryId === 'hardware_gamer' && s.reason === 'group_cooldown'), true);

  const route2Moda = coord.resolveDeliveryTargets(
    { store: 'Nike Brasil', title: 'Tênis Nike Air Max' },
    ['120363428098199018@g.us'],
    now + 10000
  );
  assert.equal(route2Moda.targets.length, 2, 'Moda & Calçados continua livre sem conflito com Hardware');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('3. DedupStore por grupo isola deduplicação entre Grupo Principal e Grupo de Categoria', () => {
  const dir = makeTmpDir();
  const dedup = new DedupStore({ filePath: path.join(dir, 'dedup.json'), ttlMs: 60000 });
  const offer = { canonicalIds: ['terabyte_999'], keyword: 'rtx 4060 8gb', rawText: 'Oferta RTX 4060' };

  dedup.recordSent({ ...offer, scope: '120363428098199018@g.us' });
  assert.equal(dedup.isDuplicate({ ...offer, scope: '120363428098199018@g.us' }), true);
  assert.equal(dedup.isDuplicate({ ...offer, scope: '120363433396352194@g.us' }), false, 'Categoria não pode ser bloqueada por envio no grupo principal');

  dedup.recordSent({ ...offer, scope: '120363433396352194@g.us' });
  assert.equal(dedup.isDuplicate({ ...offer, scope: '120363433396352194@g.us' }), true, 'Segundo envio na mesma categoria deve ser bloqueado');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('4. DispatchQueue anti-sobrecarga: dedup em fila, teto por categoria e substituição por promoção mais forte', () => {
  const dir = makeTmpDir();
  const q = new DispatchQueue({
    statePath: path.join(dir, 'q.json'),
    maxPerCategory: 2,
    getConfig: () => ({ minDelayMs: 1000, maxDelayMs: 2000, maxMessagesPerHour: 24, maxQueueDay: 3, maxQueueNight: 2, maxRetries: 2 }),
    isConnected: () => false, // mantém itens na fila para inspecionar enfileiramento
    isPaused: () => true,
    isNightQuietHours: () => false,
    log: () => {}
  });

  // Dedup em fila: mesma URL não entra duas vezes
  const a1 = q.enqueue({ title: 'Tênis Nike A', url: 'https://www.awin1.com/cread.php?a=1', text: 'Oferta A', communityCategory: 'moda_calcados', discountPercent: 15 });
  const aDup = q.enqueue({ title: 'Tênis Nike A', url: 'https://www.awin1.com/cread.php?a=1', text: 'Oferta A', communityCategory: 'moda_calcados', discountPercent: 15 });
  assert.equal(a1.accepted, true);
  assert.equal(aDup.accepted, false);
  assert.equal(aDup.reason, 'already_in_queue');

  // Teto por categoria (maxPerCategory = 2): 3ª oferta fraca da mesma categoria é recusada, mas uma 55% OFF substitui a mais fraca!
  assert.equal(q.enqueue({ title: 'Tênis Nike B', url: 'https://www.awin1.com/cread.php?a=2', text: 'Oferta B', communityCategory: 'moda_calcados', discountPercent: 20 }).accepted, true);
  const weakModa = q.enqueue({ title: 'Meia Nike C', url: 'https://www.awin1.com/cread.php?a=3', text: 'Oferta C', communityCategory: 'moda_calcados', discountPercent: 10 });
  assert.equal(weakModa.accepted, false);
  assert.equal(weakModa.reason, 'category_queue_cap');

  const hotModa = q.enqueue({ title: 'Tênis Nike Super OFF', url: 'https://www.awin1.com/cread.php?a=4', text: 'Oferta Super', communityCategory: 'moda_calcados', discountPercent: 55 });
  assert.equal(hotModa.accepted, true, 'Promoção forte (55% OFF) deve substituir item mais fraco da mesma categoria');
  assert.equal(q.length, 2);

  // Fila global cheia (maxQueueDay = 3): promo relâmpago de hardware (60% OFF) substitui item fraco sem se perder!
  assert.equal(q.enqueue({ title: 'Copo Stanley', url: 'https://www.awin1.com/cread.php?a=5', text: 'Oferta Casa', communityCategory: 'casa_eletro', discountPercent: 12 }).accepted, true);
  assert.equal(q.length, 3);
  const hotHw = q.enqueue({ title: 'RTX 4060 Relâmpago', url: 'https://www.terabyteshop.com.br/produto/1?p=2043261', text: 'Oferta HW', communityCategory: 'hardware_gamer', discountPercent: 60 });
  assert.equal(hotHw.accepted, true, 'Promoção forte não pode ser perdida quando fila está cheia');
  assert.equal(q.length, 3);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('5. appendSiteVitrineFooter adiciona link oficial do site sem duplicar e passa 100% no offerValidator', () => {
  const env = {
    PUBLIC_SITE_URL: 'https://precosmart-frontend.onrender.com',
    AFFILIATE_AMAZON: 'precosmartapp-20'
  };
  const base = '🔥 *OFERTA!* \n\n🛒 *Kindle 11ª Geração*\n🔥 *POR R$ 399,00*\n\n🔗 https://www.amazon.com.br/dp/B09SWTXTNV?tag=precosmartapp-20';
  const withSite = appendSiteVitrineFooter(base, env);
  assert.ok(withSite.includes('https://precosmart-frontend.onrender.com'));
  // Não duplica se rodar duas vezes
  assert.equal(appendSiteVitrineFooter(withSite, env), withSite);

  const check = validateOfferBeforeDispatch({ text: withSite, title: 'Kindle 11ª Geração' }, env);
  assert.equal(check.valid, true, `Oferta com rodapé do site deve ser aprovada, erro: ${check.reason}`);
});

test('6. security.js: bloqueio geográfico por país (BR) e bloqueio anti-força-bruta (429 após 10 falhas)', () => {
  const prevCountries = process.env.ADMIN_ALLOWED_COUNTRIES;
  const prevKey = process.env.API_SECRET_KEY;
  process.env.ADMIN_ALLOWED_COUNTRIES = 'BR';
  process.env.API_SECRET_KEY = 'chave_super_segura_2026';
  resetAuthFailureTracker();

  const mkRes = () => {
    const r = { code: null, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; } };
    return r;
  };

  try {
    // Acesso de outro país (RU) bloqueado com 403 mesmo com chave correta
    const resForeign = mkRes();
    let foreignNext = false;
    requireApiAuth(
      { ip: '198.51.100.10', headers: { 'cf-ipcountry': 'RU', 'x-api-key': 'chave_super_segura_2026' }, url: '/api/groups' },
      resForeign,
      () => { foreignNext = true; }
    );
    assert.equal(foreignNext, false);
    assert.equal(resForeign.code, 403);

    // Acesso do Brasil com chave correta passa
    const resBr = mkRes();
    let brNext = false;
    requireApiAuth(
      { ip: '198.51.100.11', headers: { 'cf-ipcountry': 'BR', 'x-api-key': 'chave_super_segura_2026' }, url: '/api/groups' },
      resBr,
      () => { brNext = true; }
    );
    assert.equal(brNext, true);

    // Força bruta: 10 falhas seguidas travam o IP com 429
    for (let i = 0; i < 10; i++) {
      const r = mkRes();
      requireApiAuth({ ip: '198.51.100.99', headers: { 'cf-ipcountry': 'BR', 'x-api-key': 'errada' }, url: '/api/groups' }, r, () => {});
      assert.equal(r.code, 401);
    }
    const lockedRes = mkRes();
    requireApiAuth({ ip: '198.51.100.99', headers: { 'cf-ipcountry': 'BR', 'x-api-key': 'chave_super_segura_2026' }, url: '/api/groups' }, lockedRes, () => {});
    assert.equal(lockedRes.code, 429, 'IP atacante deve ficar bloqueado com 429 após 10 falhas');
  } finally {
    resetAuthFailureTracker();
    if (prevCountries === undefined) delete process.env.ADMIN_ALLOWED_COUNTRIES;
    else process.env.ADMIN_ALLOWED_COUNTRIES = prevCountries;
    if (prevKey === undefined) delete process.env.API_SECRET_KEY;
    else process.env.API_SECRET_KEY = prevKey;
  }
});
