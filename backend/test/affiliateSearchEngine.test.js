import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractUrlFromInput,
  needsShortlinkExpansion,
  convertToOwnAffiliateLink,
  buildAffiliateStoreSearches,
  AFFILIATE_IDS,
} from '../../frontend/src/utils/affiliateSearchEngine.js';

test('substitui link de afiliado concorrente em todas as 7 redes + lojas AWIN', () => {
  // 1. Amazon com tag concorrente
  const amz = convertToOwnAffiliateLink('https://www.amazon.com.br/dp/B0D1234567?tag=concorrente-20&ref=nosim&utm_source=rival');
  assert.equal(amz.supported, true);
  assert.equal(amz.competitorReplaced, true);
  assert.match(amz.affiliateUrl, new RegExp(`tag=${AFFILIATE_IDS.amazon}`));
  assert.doesNotMatch(amz.affiliateUrl, /concorrente|rival/i);

  // 2. Mercado Livre com matt_word/matt_tool concorrente
  const ml = convertToOwnAffiliateLink('https://produto.mercadolivre.com.br/MLB-12345-mouse?matt_word=rival999&matt_tool=999999');
  assert.equal(ml.supported, true);
  assert.equal(ml.competitorReplaced, true);
  assert.match(ml.affiliateUrl, new RegExp(`matt_word=${AFFILIATE_IDS.ml}`));
  assert.match(ml.affiliateUrl, new RegExp(`matt_tool=${AFFILIATE_IDS.mlTool}`));
  assert.doesNotMatch(ml.affiliateUrl, /rival999|999999/);

  // 3. TerabyteShop com parceiro concorrente
  const tera = convertToOwnAffiliateLink('https://www.terabyteshop.com.br/produto/25000/rtx-4060?p=999999&tag=rival&pl=555');
  assert.equal(tera.supported, true);
  assert.equal(tera.competitorReplaced, true);
  assert.equal(tera.communityGroup.id, 'hardware_gamer');
  assert.match(tera.affiliateUrl, new RegExp(`p=${AFFILIATE_IDS.terabyte}`));
  assert.match(tera.affiliateUrl, new RegExp(`tag=${AFFILIATE_IDS.terabyteTag}`));
  assert.doesNotMatch(tera.affiliateUrl, /999999|rival|pl=555/);

  // 4. Shopee an_redir com affiliate_id concorrente
  const shp = convertToOwnAffiliateLink('https://s.shopee.com.br/an_redir?origin_link=https%3A%2F%2Fshopee.com.br%2Fproduto-i.1.2%3Futm_source%3Drival&affiliate_id=7777777&sub_id=concorrente');
  assert.equal(shp.supported, true);
  assert.equal(shp.competitorReplaced, true);
  assert.equal(shp.communityGroup.id, 'shopee_cupons');
  assert.match(shp.affiliateUrl, new RegExp(`affiliate_id=${AFFILIATE_IDS.shopee}`));
  assert.doesNotMatch(shp.affiliateUrl, /7777777|concorrente|rival/);

  // 5. AWIN com awinaffid concorrente
  const awin = convertToOwnAffiliateLink('https://www.awin1.com/cread.php?awinmid=17652&awinaffid=111111&clickref=rival&ued=https%3A%2F%2Fwww.nike.com.br%2Ftenis%3Futm_source%3Doutro');
  assert.equal(awin.supported, true);
  assert.equal(awin.competitorReplaced, true);
  assert.equal(awin.store, 'Nike Brasil');
  assert.equal(awin.communityGroup.id, 'moda_calcados');
  assert.match(awin.affiliateUrl, new RegExp(`awinaffid=${AFFILIATE_IDS.awin}`));
  assert.doesNotMatch(awin.affiliateUrl, /111111|rival|outro/);

  // 6. Magazine Você com loja de divulgador concorrente
  const magalu = convertToOwnAffiliateLink('https://www.magazinevoce.com.br/magazineconcorrente/air-fryer/p/12345/?utm_source=rival');
  assert.equal(magalu.supported, true);
  assert.equal(magalu.competitorReplaced, true);
  assert.match(magalu.affiliateUrl, new RegExp(`/${AFFILIATE_IDS.magaluSlug}/`));
  assert.doesNotMatch(magalu.affiliateUrl, /magazineconcorrente|rival/);

  // 7. O Boticário com consultor concorrente
  const bot = convertToOwnAffiliateLink('https://minhaloja.boticario.com.br/redirect/99988877/?origin=boticario');
  assert.equal(bot.supported, true);
  assert.equal(bot.competitorReplaced, true);
  assert.equal(bot.communityGroup.id, 'beleza_cuidados');
  assert.match(bot.affiliateUrl, new RegExp(`/redirect/${AFFILIATE_IDS.boticario}/`));
  assert.doesNotMatch(bot.affiliateUrl, /99988877/);

  // 8. Link direto KaBuM com UTM de concorrente -> vira AWIN oficial PreçoSmart
  const kabum = convertToOwnAffiliateLink('https://www.kabum.com.br/produto/12345/ssd-nvme?utm_source=concorrente');
  assert.equal(kabum.supported, true);
  assert.equal(kabum.competitorReplaced, true);
  assert.equal(kabum.store, 'KaBuM! Brasil');
  assert.equal(kabum.communityGroup.id, 'hardware_gamer');
  assert.match(kabum.affiliateUrl, new RegExp(`awinmid=17729&awinaffid=${AFFILIATE_IDS.awin}`));
  assert.doesNotMatch(kabum.affiliateUrl, /concorrente/);
});

test('extrai URL colada no meio de mensagem e detecta encurtadores', () => {
  const url = extractUrlFromInput('Olha essa promo: https://amzn.to/3AbCdEf corre!');
  assert.equal(url, 'https://amzn.to/3AbCdEf');
  assert.equal(needsShortlinkExpansion(url), true);
  assert.equal(needsShortlinkExpansion('https://www.amazon.com.br/dp/B0D1234567'), false);
});

test('pesquisa por nome gera buscas com afiliado em todas as lojas + comunidade da categoria', () => {
  const hw = buildAffiliateStoreSearches('RTX 4060');
  assert.equal(hw.communityGroup.id, 'hardware_gamer');
  assert.equal(hw.searches[0].id, 'terabyte');
  assert.match(hw.searches[0].url, new RegExp(`p=${AFFILIATE_IDS.terabyte}`));
  for (const s of hw.searches) {
    assert.match(s.url, /(precosmartapp-20|azs5603820|18361251220|2043261|3077915|magazineprecosmartvip)/);
  }

  const moda = buildAffiliateStoreSearches('Tênis Nike Air');
  assert.equal(moda.communityGroup.id, 'moda_calcados');
  assert.equal(moda.searches[0].id, 'nike');
});
