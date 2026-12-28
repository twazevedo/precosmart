/**
 * @file affiliateSearchEngine.js — Motor de Busca com Afiliado & Substituição Anti-Concorrente
 * @description Garante que TODA pesquisa feita na Vitrine (por nome de produto OU por link colado,
 * mesmo quando o link já vem com código de afiliado de concorrente) sempre remova parâmetros de
 * terceiros e redirecione exclusivamente com o link oficial de afiliado do PreçoSmart.
 */

import { SITE_CONFIG } from '../config/siteConfig.js';

export const AFFILIATE_IDS = {
  terabyte: '2043261',
  terabyteTag: 'precosterabyte',
  shopee: '18361251220',
  awin: '3077915',
  amazon: 'precosmartapp-20',
  ml: 'azs5603820',
  mlTool: '12773754',
  magaluSlug: 'magazineprecosmartvip',
  boticario: '27065696',
};

const AWIN_MERCHANT_DOMAINS = [
  { hostRx: /(?:^|\.)kabum\.com\.br$/i, mid: 17729, store: 'KaBuM! Brasil', catId: 'hardware_gamer' },
  { hostRx: /(?:^|\.)nike\.com\.br$/i, mid: 17652, store: 'Nike Brasil', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)aliexpress\.com$/i, mid: 18879, store: 'AliExpress Brasil', catId: 'shopee_cupons' },
  { hostRx: /(?:^|\.)lg\.com$/i, mid: 33061, store: 'LG Brasil', catId: 'casa_eletro' },
  { hostRx: /(?:^|\.)stanley1913\.com\.br$/i, mid: 30599, store: 'Stanley Brasil', catId: 'casa_eletro' },
  { hostRx: /(?:^|\.)olympikus\.com\.br$/i, mid: 17698, store: 'Olympikus', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)mizuno\.com\.br$/i, mid: 51271, store: 'Mizuno Brasil', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)puma\.com$/i, mid: 32675, store: 'Puma Brasil', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)underarmour\.com\.br$/i, mid: 18864, store: 'Under Armour', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)decathlon\.com\.br$/i, mid: 19296, store: 'Decathlon', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)cea\.com\.br$/i, mid: 17648, store: 'C&A Brasil', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)lacoste\.com$/i, mid: 112756, store: 'Lacoste Brasil', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)havaianas\.com\.br$/i, mid: 119883, store: 'Havaianas Brasil', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)clovis\.com\.br$/i, mid: 107702, store: 'Clovis Calçados', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)hopelingerie\.com\.br$/i, mid: 107039, store: 'Hope Lingerie', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)lego\.com$/i, mid: 30511, store: 'LEGO Brasil', catId: 'casa_eletro' },
  { hostRx: /(?:^|\.)ninjabrasil\.com\.br$/i, mid: 106763, store: 'Shark-Ninja', catId: 'casa_eletro' },
  { hostRx: /(?:^|\.)fossil\.com\.br$/i, mid: 28169, store: 'Fossil Brasil', catId: 'moda_calcados' },
  { hostRx: /(?:^|\.)giulianaflores\.com\.br$/i, mid: 109198, store: 'Giuliana Flores', catId: 'casa_eletro' },
  { hostRx: /(?:^|\.)drogariavenancio\.com\.br$/i, mid: 47165, store: 'Drogaria Venâncio', catId: 'beleza_cuidados' },
  { hostRx: /(?:^|\.)lauriesporte\.com\.br$/i, mid: 118977, store: 'Lauri Esporte', catId: 'moda_calcados' },
];

const COMPETITOR_TRACKING_PARAMS = [
  'tag',
  'ascsubtag',
  'linkcode',
  'linkid',
  'creative',
  'creativeasin',
  'camp',
  'ref',
  'ref_',
  'awinaffid',
  'clickref',
  'clickref2',
  'clickref3',
  'awc',
  'zanpid',
  'epar',
  'p',
  'pl',
  'matt_word',
  'matt_tool',
  'tracking_id',
  'ua',
  'affiliate_id',
  'sub_id',
  'af_siteid',
  'mmp_pid',
  'sp_atk',
  'xptdk',
  'smtt',
  'partner_id',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'srsltid',
  'yclid',
  'msclkid',
  'aff_fcid',
  'aff_fsk',
  'aff_platform',
  'sk',
  'aff_trace_key',
  'terminal_id',
  'afSmartRedirect',
];

const SHORTENER_HOST_RX =
  /^(?:amzn\.to|a\.co|shp\.ee|br\.shp\.ee|shope\.ee|meli\.la|divulgador\.magalu\.com|magalu\.lu|tidd\.ly|bit\.ly|tinyurl\.com|cutt\.ly|rb\.gy|is\.gd)$/i;

function stripTrackingParams(urlObj) {
  const toDelete = [];
  for (const [k] of urlObj.searchParams.entries()) {
    const low = k.toLowerCase();
    if (
      COMPETITOR_TRACKING_PARAMS.includes(low) ||
      low.startsWith('utm_') ||
      low.startsWith('aff_') ||
      low.startsWith('clickref')
    ) {
      toDelete.push(k);
    }
  }
  toDelete.forEach((k) => urlObj.searchParams.delete(k));
  return toDelete.length > 0;
}

/**
 * Extrai uma URL colada (mesmo no meio de uma mensagem copiada de outro grupo)
 * ou um domínio digitado sem `https://` (ex.: `amazon.com.br/dp/...`).
 */
export function extractUrlFromInput(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return null;

  const fullMatch = text.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  if (fullMatch) {
    return fullMatch[0].replace(/[.,;:!?*_~)\]}>]+$/, '');
  }

  const bareDomain = text.match(
    /(?:^|\s)((?:www\.|s\.|br\.|pt\.|lista\.|produto\.|minhaloja\.)?(?:amazon\.com\.br|amzn\.to|mercadolivre\.com(?:\.br)?|meli\.la|shopee\.com\.br|shp\.ee|shope\.ee|terabyteshop\.com\.br|kabum\.com\.br|magazineluiza\.com\.br|magazinevoce\.com\.br|magalu\.lu|nike\.com\.br|puma\.com|mizuno\.com\.br|olympikus\.com\.br|stanley1913\.com\.br|cea\.com\.br|havaianas\.com\.br|lacoste\.com|lg\.com|aliexpress\.com|boticario\.com\.br|eudora\.com\.br|awin1\.com|tidd\.ly)\/[^\s]*)/i
  );
  if (bareDomain) {
    return `https://${bareDomain[1].replace(/[.,;:!?*_~)\]}>]+$/, '')}`;
  }

  return null;
}

export function needsShortlinkExpansion(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (SHORTENER_HOST_RX.test(host)) return true;
  if (host === 's.shopee.com.br' && !parsed.pathname.includes('an_redir')) return true;
  if (
    (host === 'mercadolivre.com' || host === 'www.mercadolivre.com') &&
    /^\/sec\//i.test(parsed.pathname)
  ) {
    return true;
  }
  return false;
}

export function getCommunityGroupById(id, groups = SITE_CONFIG.communityGroups) {
  const list = Array.isArray(groups) && groups.length ? groups : SITE_CONFIG.communityGroups;
  return list.find((g) => g.id === id) || list[0];
}

export function resolveCommunityGroupForText(text = '', groups = SITE_CONFIG.communityGroups) {
  const norm = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (/\b(rtx|gtx|rx\s*\d|radeon|geforce|placa|processador|ryzen|intel|ssd|nvme|ram|ddr|fonte|gabinete|cooler|monitor|teclado|mouse|headset|gamer|pc|notebook|macbook|ps5|playstation|xbox|nintendo|celular|smartphone|iphone|galaxy|redmi|poco|tablet|ipad|kindle|smartwatch|fone|roteador|webcam|terabyte|kabum)\b/.test(norm)) {
    return getCommunityGroupById('hardware_gamer', groups);
  }
  if (/\b(perfume|colonia|hidratante|creme|serum|protetor|shampoo|maquiagem|batom|skincare|vitamina|creatina|whey|suplemento|secador|chapinha|barbeador|boticario|eudora|venancio|beleza)\b/.test(norm)) {
    return getCommunityGroupById('beleza_cuidados', groups);
  }
  if (/\b(tenis|sapato|chinelo|sandalia|bota|chuteira|camiseta|camisa|jaqueta|moletom|blusa|casaco|calca|bermuda|short|vestido|saia|lingerie|meia|bone|mochila|bolsa|oculos|relogio|nike|puma|mizuno|olympikus|lacoste|havaianas|cea|c&a|clovis|decathlon|moda)\b/.test(norm)) {
    return getCommunityGroupById('moda_calcados', groups);
  }
  if (/\b(air\s*fryer|airfryer|fritadeira|cafeteira|liquidificador|panela|garrafa|copo|stanley|aspirador|geladeira|fogao|microondas|micro-ondas|lavar|ar\s*condicionado|ventilador|tv|smart\s*tv|soundbar|colchao|cama|ferramenta|parafusadeira|lego|casa|eletro|lg|ninja)\b/.test(norm)) {
    return getCommunityGroupById('casa_eletro', groups);
  }
  if (/\b(shopee|aliexpress|cupom|achadinho|importado)\b/.test(norm)) {
    return getCommunityGroupById('shopee_cupons', groups);
  }
  return getCommunityGroupById('shopee_cupons', groups);
}

/**
 * Converte QUALQUER link de produto/loja parceira removendo totalmente qualquer
 * identificador de afiliado concorrente e aplicando o código oficial do PreçoSmart.
 */
export function convertToOwnAffiliateLink(rawUrl, groups = SITE_CONFIG.communityGroups) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { supported: false, reason: 'invalid_url' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { supported: false, reason: 'invalid_protocol' };
  }
  parsed.protocol = 'https:';
  const host = parsed.hostname.toLowerCase();

  // 1. AWIN wrapper (inclusive link AWIN de concorrente com outro awinaffid!)
  if (host.includes('awin1.com')) {
    const oldAff = parsed.searchParams.get('awinaffid') || parsed.searchParams.get('id') || '';
    const competitorReplaced = Boolean(oldAff && oldAff !== AFFILIATE_IDS.awin);
    const mid = parsed.searchParams.get('awinmid') || '';
    const ued = parsed.searchParams.get('ued') || '';

    if (ued) {
      try {
        const dest = new URL(ued);
        dest.protocol = 'https:';
        stripTrackingParams(dest);
        dest.hash = '';
        parsed.searchParams.set('ued', dest.toString());
        const matchedMerchant = AWIN_MERCHANT_DOMAINS.find(
          (m) => String(m.mid) === String(mid) || m.hostRx.test(dest.hostname)
        );
        const catId = matchedMerchant?.catId || resolveCommunityGroupForText(dest.toString(), groups).id;
        parsed.searchParams.set('awinaffid', AFFILIATE_IDS.awin);
        if (parsed.searchParams.has('id')) parsed.searchParams.set('id', AFFILIATE_IDS.awin);
        parsed.searchParams.set('clickref', 'precosmart_web');
        parsed.hash = '';
        return {
          supported: true,
          store: matchedMerchant?.store || 'Loja Parceira AWIN',
          network: 'awin',
          affiliateUrl: parsed.toString(),
          competitorReplaced,
          communityGroup: getCommunityGroupById(catId, groups),
        };
      } catch {
        // segue fluxo padrão
      }
    }

    parsed.searchParams.set('awinaffid', AFFILIATE_IDS.awin);
    if (parsed.searchParams.has('id')) parsed.searchParams.set('id', AFFILIATE_IDS.awin);
    parsed.searchParams.set('clickref', 'precosmart_web');
    parsed.hash = '';
    return {
      supported: true,
      store: 'Loja Parceira AWIN',
      network: 'awin',
      affiliateUrl: parsed.toString(),
      competitorReplaced,
      communityGroup: getCommunityGroupById('moda_calcados', groups),
    };
  }

  // 2. Shopee an_redir (remove affiliate_id de concorrente e injeta o seu!)
  if (host === 's.shopee.com.br' && parsed.pathname.includes('an_redir')) {
    const oldAff = parsed.searchParams.get('affiliate_id') || '';
    const competitorReplaced = Boolean(oldAff && oldAff !== AFFILIATE_IDS.shopee);
    const origin = parsed.searchParams.get('origin_link');
    if (origin) {
      let cleanOrigin = origin;
      try {
        const oUrl = new URL(origin);
        oUrl.protocol = 'https:';
        stripTrackingParams(oUrl);
        oUrl.hash = '';
        cleanOrigin = oUrl.toString();
      } catch {
        // mantém origin original
      }
      return {
        supported: true,
        store: 'Shopee Brasil',
        network: 'shopee',
        affiliateUrl: `https://s.shopee.com.br/an_redir?origin_link=${encodeURIComponent(cleanOrigin)}&affiliate_id=${AFFILIATE_IDS.shopee}&sub_id=precosmart_web`,
        competitorReplaced,
        communityGroup: getCommunityGroupById('shopee_cupons', groups),
      };
    }
  }

  // 3. Shopee direta (shopee.com.br)
  if (host.includes('shopee.com.br') && host !== 's.shopee.com.br') {
    const hadCompetitor = stripTrackingParams(parsed);
    parsed.hash = '';
    const cleanOrigin = parsed.toString();
    return {
      supported: true,
      store: 'Shopee Brasil',
      network: 'shopee',
      affiliateUrl: `https://s.shopee.com.br/an_redir?origin_link=${encodeURIComponent(cleanOrigin)}&affiliate_id=${AFFILIATE_IDS.shopee}&sub_id=precosmart_web`,
      competitorReplaced: hadCompetitor,
      communityGroup: getCommunityGroupById('shopee_cupons', groups),
    };
  }

  // 4. Amazon Brasil (apaga tag de concorrente e aplica precosmartapp-20)
  if (host.includes('amazon.com.br')) {
    const oldTag = parsed.searchParams.get('tag') || '';
    const hadTracking = stripTrackingParams(parsed);
    const competitorReplaced = Boolean((oldTag && oldTag !== AFFILIATE_IDS.amazon) || hadTracking);
    // Limpa URL para /dp/ASIN quando possível (mais curta e limpa)
    const asinMatch = parsed.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i);
    if (asinMatch) {
      parsed = new URL(`https://www.amazon.com.br/dp/${asinMatch[1].toUpperCase()}`);
    }
    parsed.searchParams.set('tag', AFFILIATE_IDS.amazon);
    parsed.hash = '';
    return {
      supported: true,
      store: 'Amazon Brasil',
      network: 'amazon',
      affiliateUrl: parsed.toString(),
      competitorReplaced,
      communityGroup: resolveCommunityGroupForText(parsed.pathname, groups),
    };
  }

  // 5. Mercado Livre (apaga matt_word/matt_tool/tracking de concorrente e aplica os seus)
  if (host.includes('mercadolivre.com.br')) {
    const oldWord = parsed.searchParams.get('matt_word') || '';
    const hadTracking = stripTrackingParams(parsed);
    const competitorReplaced = Boolean((oldWord && oldWord !== AFFILIATE_IDS.ml) || hadTracking);
    parsed.searchParams.set('matt_word', AFFILIATE_IDS.ml);
    parsed.searchParams.set('matt_tool', AFFILIATE_IDS.mlTool);
    parsed.hash = '';
    return {
      supported: true,
      store: 'Mercado Livre',
      network: 'mercadolivre',
      affiliateUrl: parsed.toString(),
      competitorReplaced,
      communityGroup: resolveCommunityGroupForText(parsed.pathname, groups),
    };
  }

  // 6. TerabyteShop (apaga p/tag/pl de concorrente e aplica p=2043261&tag=precosterabyte)
  if (host.includes('terabyteshop.com')) {
    const oldP = parsed.searchParams.get('p') || '';
    const hadTracking = stripTrackingParams(parsed);
    const competitorReplaced = Boolean((oldP && oldP !== AFFILIATE_IDS.terabyte) || hadTracking);
    parsed.searchParams.set('p', AFFILIATE_IDS.terabyte);
    parsed.searchParams.set('tag', AFFILIATE_IDS.terabyteTag);
    parsed.hash = '';
    return {
      supported: true,
      store: 'TerabyteShop',
      network: 'terabyte',
      affiliateUrl: parsed.toString(),
      competitorReplaced,
      communityGroup: getCommunityGroupById('hardware_gamer', groups),
    };
  }

  // 7. Magazine Luiza / Magazine Você (substitui slug de loja concorrente por magazineprecosmartvip)
  if (
    host.includes('magazinevoce.com.br') ||
    host.includes('magazineluiza.com.br') ||
    host.includes('influenciadormagalu.com.br')
  ) {
    const hadTracking = stripTrackingParams(parsed);
    let competitorReplaced = hadTracking;
    let finalUrl;
    if (host.includes('magazinevoce.com.br') || host.includes('influenciadormagalu.com.br')) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length > 0) {
        if (parts[0].toLowerCase() !== AFFILIATE_IDS.magaluSlug) competitorReplaced = true;
        parts[0] = AFFILIATE_IDS.magaluSlug;
        finalUrl = `https://www.magazinevoce.com.br/${parts.join('/')}${parsed.search}`;
      } else {
        finalUrl = `https://www.magazinevoce.com.br/${AFFILIATE_IDS.magaluSlug}/`;
      }
    } else {
      const cleanPath = parsed.pathname.startsWith('/') ? parsed.pathname : `/${parsed.pathname}`;
      finalUrl = `https://www.magazinevoce.com.br/${AFFILIATE_IDS.magaluSlug}${cleanPath}`;
    }
    return {
      supported: true,
      store: 'Magazine Luiza',
      network: 'magalu',
      affiliateUrl: finalUrl,
      competitorReplaced,
      communityGroup: resolveCommunityGroupForText(parsed.pathname, groups),
    };
  }

  // 8. Grupo Boticário (substitui qualquer consultor/redirect concorrente pelo seu ID 27065696)
  if (
    host.includes('boticario.com') ||
    host.includes('eudora.com') ||
    host.includes('quemdisseberenice.com') ||
    host.includes('ouiparis.com')
  ) {
    let brandHost = 'minhaloja.boticario.com.br';
    let storeName = 'O Boticário';
    if (host.includes('eudora.com')) {
      brandHost = 'minhaloja.eudora.com.br';
      storeName = 'Eudora';
    } else if (host.includes('quemdisseberenice.com')) {
      brandHost = 'minhaloja.quemdisseberenice.com.br';
      storeName = 'Quem Disse, Berenice?';
    } else if (host.includes('ouiparis.com')) {
      brandHost = 'minhaloja.ouiparis.com.br';
      storeName = 'O.U.i Paris';
    }
    const competitorReplaced =
      host.startsWith('minhaloja.') && !parsed.pathname.includes(`/redirect/${AFFILIATE_IDS.boticario}`);
    const outUrl = `https://${brandHost}/redirect/${AFFILIATE_IDS.boticario}/?origin=boticario&utm_source=precosmart_web&utm_medium=vitrine`;
    return {
      supported: true,
      store: storeName,
      network: 'boticario',
      affiliateUrl: outUrl,
      competitorReplaced,
      communityGroup: getCommunityGroupById('beleza_cuidados', groups),
    };
  }

  // 9. Lojas diretas aprovadas na rede AWIN (limpa tracking concorrente e embrulha no seu awinaffid=3077915)
  const awinMatch = AWIN_MERCHANT_DOMAINS.find((m) => m.hostRx.test(host));
  if (awinMatch) {
    const hadTracking = stripTrackingParams(parsed);
    parsed.hash = '';
    const cleanDest = parsed.toString();
    const catId =
      awinMatch.store === 'LG Brasil' && /\b(monitor|notebook|gram|ultragear)\b/i.test(cleanDest)
        ? 'hardware_gamer'
        : awinMatch.catId;
    return {
      supported: true,
      store: awinMatch.store,
      network: 'awin',
      affiliateUrl: `https://www.awin1.com/cread.php?awinmid=${awinMatch.mid}&awinaffid=${AFFILIATE_IDS.awin}&clickref=precosmart_web&ued=${encodeURIComponent(cleanDest)}`,
      competitorReplaced: hadTracking,
      communityGroup: getCommunityGroupById(catId, groups),
    };
  }

  return { supported: false, reason: 'unsupported_store', originalUrl: parsed.toString() };
}

/**
 * Gera links de busca ao vivo nas principais lojas parceiras JÁ com o link/código de afiliado
 * do PreçoSmart embutido — ordenados conforme a categoria do produto digitado.
 */
export function buildAffiliateStoreSearches(rawQuery, groups = SITE_CONFIG.communityGroups) {
  const q = String(rawQuery || '').trim();
  if (!q) return { communityGroup: null, searches: [] };

  const encoded = encodeURIComponent(q);
  const slug = q
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || encoded;

  const awinWrap = (mid, dest) =>
    `https://www.awin1.com/cread.php?awinmid=${mid}&awinaffid=${AFFILIATE_IDS.awin}&clickref=precosmart_web&ued=${encodeURIComponent(dest)}`;

  const allStores = {
    amazon: {
      id: 'amazon',
      store: 'Amazon Brasil',
      network: 'amazon',
      url: `https://www.amazon.com.br/s?k=${encoded}&tag=${AFFILIATE_IDS.amazon}`,
    },
    mercadolivre: {
      id: 'mercadolivre',
      store: 'Mercado Livre',
      network: 'mercadolivre',
      url: `https://lista.mercadolivre.com.br/${slug}?matt_word=${AFFILIATE_IDS.ml}&matt_tool=${AFFILIATE_IDS.mlTool}`,
    },
    shopee: {
      id: 'shopee',
      store: 'Shopee Brasil',
      network: 'shopee',
      url: `https://s.shopee.com.br/an_redir?origin_link=${encodeURIComponent(`https://shopee.com.br/search?keyword=${encoded}`)}&affiliate_id=${AFFILIATE_IDS.shopee}&sub_id=precosmart_web`,
    },
    terabyte: {
      id: 'terabyte',
      store: 'TerabyteShop',
      network: 'terabyte',
      url: `https://www.terabyteshop.com.br/busca?str=${encoded}&p=${AFFILIATE_IDS.terabyte}&tag=${AFFILIATE_IDS.terabyteTag}`,
    },
    kabum: {
      id: 'kabum',
      store: 'KaBuM! Brasil',
      network: 'awin',
      url: awinWrap(17729, `https://www.kabum.com.br/busca/${slug}`),
    },
    magalu: {
      id: 'magalu',
      store: 'Magazine Luiza',
      network: 'magalu',
      url: `https://www.magazinevoce.com.br/${AFFILIATE_IDS.magaluSlug}/busca/${encoded}/`,
    },
    nike: {
      id: 'nike',
      store: 'Nike Brasil',
      network: 'awin',
      url: awinWrap(17652, `https://www.nike.com.br/busca?term=${encoded}`),
    },
    aliexpress: {
      id: 'aliexpress',
      store: 'AliExpress',
      network: 'awin',
      url: awinWrap(18879, `https://pt.aliexpress.com/w/wholesale-${slug}.html`),
    },
  };

  const communityGroup = resolveCommunityGroupForText(q, groups);
  const orderByCategory = {
    hardware_gamer: ['terabyte', 'kabum', 'amazon', 'mercadolivre', 'magalu', 'shopee', 'aliexpress'],
    moda_calcados: ['nike', 'amazon', 'mercadolivre', 'shopee', 'magalu', 'aliexpress'],
    casa_eletro: ['amazon', 'mercadolivre', 'magalu', 'shopee', 'kabum', 'aliexpress'],
    beleza_cuidados: ['amazon', 'mercadolivre', 'shopee', 'magalu'],
    shopee_cupons: ['shopee', 'aliexpress', 'amazon', 'mercadolivre', 'magalu', 'terabyte'],
  };

  const order = orderByCategory[communityGroup.id] || ['amazon', 'mercadolivre', 'shopee', 'magalu', 'terabyte', 'kabum'];
  return {
    communityGroup,
    searches: order.map((k) => allStores[k]).filter(Boolean),
  };
}
