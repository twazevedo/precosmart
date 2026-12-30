'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  FACEBOOK_GROWTH_AGENTS,
  buildFacebookNativeHashtags,
  auditFacebookPostCopy,
  runFacebookGrowthAgents,
  buildFacebookAgentsStatusReport
} = require('../facebookGrowthAgents');
const {
  SOCIAL_NETWORK_SQUADS,
  assertNetworkHasSpecializedAgents,
  getTotalSpecializedAgentsCount,
  buildAllSocialAgentsReport
} = require('../socialAgentsRegistry');

function makeTempState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-fb-agents-'));
  return path.join(dir, 'fb_state.json');
}

test('1. Esquadrão Facebook possui 5 agentes especializados e gera copy nativa com link clicável direto (zero "Link na Bio")', () => {
  assert.equal(FACEBOOK_GROWTH_AGENTS.length, 5);
  const statePath = makeTempState();

  const out = runFacebookGrowthAgents(
    {
      title: 'Fone de Ouvido Sem Fio JBL Wave Buds TWS Bluetooth',
      store: 'Mercado Livre (Ao Vivo)',
      price: 'R$ 239,00',
      oldPrice: 'R$ 349,00',
      discountPercent: 32,
      affiliateUrl: 'https://mercadolivre.com/sec/exemplo123'
    },
    { statePath, siteUrl: 'https://precosmart.pages.dev', niche: 'tech_gadgets' }
  );

  assert.equal(out.ok, true);
  assert.equal(out.agentsActive, 5);
  assert.match(out.caption, /https:\/\/mercadolivre\.com\/sec\/exemplo123/);
  assert.match(out.caption, /https:\/\/precosmart\.pages\.dev/);
  assert.doesNotMatch(out.caption, /link\s+(?:do\s+produto\s+|direto\s+)?na\s+bio/i);
  assert.doesNotMatch(out.caption, /\(Ao Vivo\)|\(API\)|na Mercado Livre/i);
  assert.match(out.caption, /#publi/);
  assert.match(out.caption, /#afiliado/);
  assert.ok(out.hashtags.length >= 3 && out.hashtags.length <= 5);
});

test('2. Regra anti-repetição dos agentes Facebook alterna método de gancho a cada post', () => {
  const statePath = makeTempState();
  const deal = {
    title: 'Tênis Nike SB Chron 2 Canvas Unissex',
    store: 'Nike Brasil',
    price: 'R$ 209,99',
    oldPrice: 'R$ 499,99',
    discountPercent: 58
  };

  const r1 = runFacebookGrowthAgents(deal, { statePath, siteUrl: 'https://precosmart.pages.dev' });
  const r2 = runFacebookGrowthAgents(deal, { statePath, siteUrl: 'https://precosmart.pages.dev' });
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.notEqual(r1.methodId, r2.methodId);

  const report = buildFacebookAgentsStatusReport(statePath);
  assert.match(report, /5 AGENTES ESPECIALIZADOS EM FACEBOOK/);
  assert.match(report, /Posts adaptados: \*2\*/);
});

test('3. Auditor QA Facebook bloqueia vazamento "Link na Bio", falta de link clicável e excesso de hashtags', () => {
  const bad = auditFacebookPostCopy(
    'Oferta imperdível na Mercado Livre (Ao Vivo)! Link na Bio para comprar! #a #b #c #d #e #f #g #h',
    ['#a', '#b', '#c', '#d', '#e', '#f', '#g', '#h']
  );
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.includes('vazamento_instagram_link_na_bio'));
  assert.ok(bad.issues.includes('vazamento_termo_tecnico'));
  assert.ok(bad.issues.includes('erro_preposicao_ml'));
  assert.ok(bad.issues.includes('falta_link_clicavel_direto_fb'));
  assert.ok(bad.issues.includes('falta_transparencia_afiliado'));
  assert.ok(bad.issues.some((x) => x.startsWith('contagem_hashtags_fb_fora_faixa_')));

  const tags = buildFacebookNativeHashtags({ title: 'Creatina Dark Lab 300g', store: 'Amazon' });
  assert.equal(tags.length, 5);
  assert.ok(tags.includes('#suplementos'));
});

test('4. Registro Central de Redes Sociais exige esquadrão especializado para toda rede ativa e rejeita rede sem agentes', () => {
  assert.equal(assertNetworkHasSpecializedAgents('whatsapp').ok, true);
  assert.equal(assertNetworkHasSpecializedAgents('instagram').ok, true);
  assert.equal(assertNetworkHasSpecializedAgents('facebook').ok, true);
  assert.equal(assertNetworkHasSpecializedAgents('video_reels').ok, true);

  const unconfigured = assertNetworkHasSpecializedAgents('tiktok');
  assert.equal(unconfigured.ok, false);
  assert.match(unconfigured.reason, /regra_violada_rede_sem_agentes_especializados:tiktok/);

  assert.ok(Object.keys(SOCIAL_NETWORK_SQUADS).length >= 4);
  assert.ok(getTotalSpecializedAgentsCount() >= 27);
  const summary = buildAllSocialAgentsReport();
  assert.match(summary, /Facebook \(Página Preços Smart\)/);
  assert.match(summary, /Instagram \(@precos\.smart\)/);
});
