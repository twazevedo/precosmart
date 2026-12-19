/**
 * @file affiliateLinks.js — Motor Central de Links de Afiliados do PreçoSmart (Backend Web)
 * @description Responsável por:
 *  - Centralizar os códigos oficiais das 7 redes de afiliados via variáveis de ambiente
 *  - Decorar/normalizar qualquer URL para garantir atribuição correta (sem vazar comissão)
 *  - Validar rigorosamente cada link antes de exibi-lo na Vitrine Web Pública
 *  - Fornecer o diretório de lojas parceiras verificadas (sem uso indevido de logomarcas)
 */

const DEFAULT_AFFILIATE = {
  terabyte: '2043261',
  terabyteTag: 'precosterabyte',
  shopee: '18361251220',
  awin: '3077915',
  amazon: 'precosmartapp-20',
  ml: 'azs5603820',
  mlTool: '12773754',
  magalu: 'precosmartvip',
  boticario: '27065696',
};

/**
 * Lê as configurações oficiais de afiliados a partir de `env` com fallbacks seguros.
 * @param {NodeJS.ProcessEnv} [env=process.env]
 */
export function getAffiliateConfig(env = process.env) {
  return {
    terabyte: String(env.AFFILIATE_TERABYTE || DEFAULT_AFFILIATE.terabyte).trim(),
    terabyteTag: String(env.AFFILIATE_TERABYTE_TAG || DEFAULT_AFFILIATE.terabyteTag).trim(),
    shopee: String(env.AFFILIATE_SHOPEE || DEFAULT_AFFILIATE.shopee).trim(),
    awin: String(env.AFFILIATE_AWIN || DEFAULT_AFFILIATE.awin).trim(),
    amazon: String(env.AFFILIATE_AMAZON || DEFAULT_AFFILIATE.amazon).trim(),
    ml: String(env.AFFILIATE_ML || DEFAULT_AFFILIATE.ml).trim(),
    mlTool: String(env.AFFILIATE_ML_TOOL || DEFAULT_AFFILIATE.mlTool).trim(),
    magalu: String(env.AFFILIATE_MAGALU || DEFAULT_AFFILIATE.magalu).trim(),
    boticario: String(env.AFFILIATE_BOTICARIO || DEFAULT_AFFILIATE.boticario).trim(),
  };
}

function normalizeMagaluSlug(rawTag) {
  const clean = String(rawTag || DEFAULT_AFFILIATE.magalu).toLowerCase().trim();
  return clean.startsWith('magazine') ? clean : `magazine${clean}`;
}

function stripTrailingPunctuation(url) {
  return String(url || '').trim().replace(/[.,;:!?*_~)\]}>]+$/, '');
}

/**
 * Decora e normaliza uma URL de produto/categoria garantindo o código de afiliado
 * correto do PreçoSmart para cada uma das 7 redes suportadas.
 *
 * @param {string} rawUrl URL original ou já parametrizada
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @returns {string} URL decorada pronta para uso ou string vazia se inválida
 */
export function decorateAffiliateUrl(rawUrl, env = process.env) {
  const cleaned = stripTrailingPunctuation(rawUrl);
  if (!cleaned) return '';

  let urlObj;
  try {
    urlObj = new URL(cleaned);
  } catch {
    return '';
  }

  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    return '';
  }
  // Padroniza sempre para HTTPS em links externos da vitrine
  urlObj.protocol = 'https:';

  const cfg = getAffiliateConfig(env);
  const host = urlObj.hostname.toLowerCase();

  // 1. TerabyteShop — preserva &pl=<id> quando já pertence ao parceiro oficial;
  //    caso contrário remove parâmetros concorrentes e injeta p + tag (suporta Monte seu PC).
  if (host.includes('terabyteshop.com')) {
    if (!cfg.terabyte) return '';
    const currentP = (urlObj.searchParams.get('p') || '').trim();
    if (currentP === cfg.terabyte) {
      if (cfg.terabyteTag && !urlObj.searchParams.get('tag')) {
        urlObj.searchParams.set('tag', cfg.terabyteTag);
      }
      urlObj.hash = '';
      return urlObj.toString();
    }

    [
      'p',
      'tag',
      'pl',
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'gclid',
      'fbclid',
      'srsltid',
      'clickref',
      'ref',
    ].forEach((k) => urlObj.searchParams.delete(k));

    urlObj.searchParams.set('p', cfg.terabyte);
    if (cfg.terabyteTag) {
      urlObj.searchParams.set('tag', cfg.terabyteTag);
    }
    urlObj.hash = '';
    return urlObj.toString();
  }

  // 2. Shopee — preserva links curtos oficiais nativos s.shopee.com.br/<codigo>
  //    e an_redir válidos; envolve URLs comuns shopee.com.br em an_redir oficial.
  if (host === 's.shopee.com.br') {
    if (urlObj.pathname.includes('an_redir')) {
      const origin = urlObj.searchParams.get('origin_link');
      if (!origin) return '';
      urlObj.searchParams.set('affiliate_id', cfg.shopee);
      if (!urlObj.searchParams.get('sub_id')) {
        urlObj.searchParams.set('sub_id', 'precosmart_web');
      }
      return urlObj.toString();
    }
    // Shortlink nativo oficial gerado pela plataforma (ex.: https://s.shopee.com.br/W94myQhCx)
    if (/^\/[A-Za-z0-9]+$/.test(urlObj.pathname)) {
      return `https://s.shopee.com.br${urlObj.pathname}`;
    }
    return '';
  }

  // Encurtadores não convertidos de terceiros (br.shp.ee / shope.ee) não são aceitos diretamente
  if (host.endsWith('shp.ee') || host.endsWith('shope.ee')) {
    return '';
  }

  if (host.includes('shopee.com.br')) {
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'mmp_pid', 'gclid', 'fbclid'].forEach((k) =>
      urlObj.searchParams.delete(k)
    );
    urlObj.hash = '';
    const originClean = urlObj.toString();
    return `https://s.shopee.com.br/an_redir?origin_link=${encodeURIComponent(originClean)}&affiliate_id=${cfg.shopee}&sub_id=precosmart_web`;
  }

  // 3. AWIN — força sempre awinaffid oficial (e id se presente) + clickref=precosmart_web
  if (host.includes('awin1.com')) {
    if (!cfg.awin) return '';
    urlObj.searchParams.set('awinaffid', cfg.awin);
    if (urlObj.searchParams.has('id')) {
      urlObj.searchParams.set('id', cfg.awin);
    }
    urlObj.searchParams.set('clickref', 'precosmart_web');
    urlObj.hash = '';
    return urlObj.toString();
  }

  // 4. Amazon Brasil — limpa parâmetros de terceiros e aplica tag oficial
  if (host.includes('amazon.com.br')) {
    if (!cfg.amazon) return '';
    ['ascsubtag', 'linkCode', 'creative', 'camp', 'ref', 'ref_', 'tag'].forEach((k) =>
      urlObj.searchParams.delete(k)
    );
    urlObj.searchParams.set('tag', cfg.amazon);
    urlObj.hash = '';
    return urlObj.toString();
  }

  // 5. Mercado Livre — remove tracking anterior e aplica matt_word + matt_tool oficiais
  if (host.includes('mercadolivre.com.br')) {
    if (!cfg.ml || !cfg.mlTool) return '';
    ['ref', 'tracking_id', 'ua', 'matt_word', 'matt_tool'].forEach((k) =>
      urlObj.searchParams.delete(k)
    );
    urlObj.searchParams.set('matt_word', cfg.ml);
    urlObj.searchParams.set('matt_tool', cfg.mlTool);
    urlObj.hash = '';
    return urlObj.toString();
  }

  // 6. Magazine Luiza / Magazine Você — garante slug /magazineprecosmartvip/
  if (
    host.includes('magazinevoce.com.br') ||
    host.includes('magazineluiza.com.br') ||
    host.includes('influenciadormagalu.com.br')
  ) {
    const storeSlug = normalizeMagaluSlug(cfg.magalu);
    if (host.includes('magazinevoce.com.br') || host.includes('influenciadormagalu.com.br')) {
      const parts = urlObj.pathname.split('/').filter(Boolean);
      if (parts.length > 0) {
        parts[0] = storeSlug;
        return `https://www.magazinevoce.com.br/${parts.join('/')}${urlObj.search}`;
      }
      return `https://www.magazinevoce.com.br/${storeSlug}/`;
    }
    const cleanPath = urlObj.pathname.startsWith('/') ? urlObj.pathname : `/${urlObj.pathname}`;
    return `https://www.magazinevoce.com.br/${storeSlug}${cleanPath}`;
  }

  // 7. Grupo Boticário (O Boticário, Eudora, QDB, O.U.i Paris) — garante /redirect/<id>
  if (
    host.includes('boticario.com') ||
    host.includes('eudora.com') ||
    host.includes('quemdisseberenice.com') ||
    host.includes('ouiparis.com')
  ) {
    if (!cfg.boticario) return '';
    let brandHost = 'minhaloja.boticario.com.br';
    if (host.includes('eudora.com')) brandHost = 'minhaloja.eudora.com.br';
    else if (host.includes('quemdisseberenice.com')) brandHost = 'minhaloja.quemdisseberenice.com.br';
    else if (host.includes('ouiparis.com')) brandHost = 'minhaloja.ouiparis.com.br';

    if (host.startsWith('minhaloja.')) {
      const targetPath = urlObj.pathname.includes('/redirect/')
        ? urlObj.pathname.replace(/\/redirect\/[^/]+/, `/redirect/${cfg.boticario}`)
        : `/redirect/${cfg.boticario}/`;
      const out = new URL(`https://${brandHost}${targetPath}`);
      out.searchParams.set('origin', 'boticario');
      out.searchParams.set('utm_source', 'precosmart_web');
      out.searchParams.set('utm_medium', 'vitrine');
      return out.toString();
    }

    return `https://${brandHost}/redirect/${cfg.boticario}/?origin=boticario&utm_source=precosmart_web&utm_medium=vitrine`;
  }

  return cleaned;
}

/**
 * Valida estritamente se uma URL possui HTTPS válido e o código de afiliado oficial
 * do PreçoSmart para a respectiva rede.
 *
 * @param {string} rawUrl
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @returns {{ ok: boolean, network: string, reason: string|null }}
 */
export function validateAffiliateUrl(rawUrl, env = process.env) {
  const cleaned = stripTrailingPunctuation(rawUrl);
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, network: 'unknown', reason: 'invalid_url' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, network: 'unknown', reason: 'non_https_url' };
  }

  const cfg = getAffiliateConfig(env);
  const host = parsed.hostname.toLowerCase();

  // TerabyteShop
  if (host.includes('terabyteshop.com')) {
    const ok = (parsed.searchParams.get('p') || '').trim() === cfg.terabyte;
    return {
      ok,
      network: 'terabyte',
      reason: ok ? null : 'missing_affiliate_tag:terabyte',
    };
  }

  // Shopee — bloqueia shortlinks externos não convertidos (br.shp.ee / shope.ee)
  if (host.endsWith('shp.ee') || host.endsWith('shope.ee')) {
    return { ok: false, network: 'shopee', reason: 'unconverted_shopee_shortlink' };
  }
  if (host === 's.shopee.com.br') {
    if (parsed.pathname.includes('an_redir')) {
      const ok = (parsed.searchParams.get('affiliate_id') || '').trim() === cfg.shopee;
      return {
        ok,
        network: 'shopee',
        reason: ok ? null : 'missing_affiliate_tag:shopee',
      };
    }
    const ok = /^\/[A-Za-z0-9]+$/.test(parsed.pathname);
    return {
      ok,
      network: 'shopee',
      reason: ok ? null : 'invalid_shopee_shortlink',
    };
  }
  if (host.includes('shopee.com.br')) {
    return { ok: false, network: 'shopee', reason: 'unwrapped_shopee_url' };
  }

  // AWIN
  if (host.includes('awin1.com')) {
    const aff = (parsed.searchParams.get('awinaffid') || '').trim();
    const id = (parsed.searchParams.get('id') || '').trim();
    const ok = aff === cfg.awin || id === cfg.awin;
    return {
      ok,
      network: 'awin',
      reason: ok ? null : 'missing_affiliate_tag:awin',
    };
  }

  // Amazon
  if (host.includes('amazon.com.br')) {
    const ok = (parsed.searchParams.get('tag') || '').trim() === cfg.amazon;
    return {
      ok,
      network: 'amazon',
      reason: ok ? null : 'missing_affiliate_tag:amazon',
    };
  }

  // Mercado Livre
  if (host.includes('mercadolivre.com.br')) {
    const hasWord = (parsed.searchParams.get('matt_word') || '').trim() === cfg.ml;
    const hasTool = (parsed.searchParams.get('matt_tool') || '').trim() === cfg.mlTool;
    const ok = hasWord && hasTool;
    return {
      ok,
      network: 'mercadolivre',
      reason: ok ? null : 'missing_affiliate_tag:mercadolivre',
    };
  }

  // Magazine Luiza
  if (host.includes('magazinevoce.com.br')) {
    const expectedSlug = normalizeMagaluSlug(cfg.magalu);
    const ok = parsed.pathname.toLowerCase().includes(`/${expectedSlug}`);
    return {
      ok,
      network: 'magalu',
      reason: ok ? null : 'missing_affiliate_tag:magalu',
    };
  }
  if (host.includes('magazineluiza.com.br') || host.includes('influenciadormagalu.com.br')) {
    return { ok: false, network: 'magalu', reason: 'missing_affiliate_tag:magalu' };
  }

  // Grupo Boticário
  if (
    host.includes('boticario.com') ||
    host.includes('eudora.com') ||
    host.includes('quemdisseberenice.com') ||
    host.includes('ouiparis.com')
  ) {
    const ok =
      host.startsWith('minhaloja.') &&
      parsed.pathname.includes(`/redirect/${cfg.boticario}`);
    return {
      ok,
      network: 'boticario',
      reason: ok ? null : 'missing_affiliate_tag:boticario',
    };
  }

  return { ok: false, network: 'other', reason: 'unsupported_affiliate_network' };
}

/**
 * Diretório completo de lojas e marcas parceiras oficiais do grupo (tipografia limpa, sem uso de logos registradas).
 * Os 8 principais aparecem primeiro e os demais ficam disponíveis ao clicar em "+N marcas".
 * Todos os links passam por `decorateAffiliateUrl` para atribuição garantida.
 *
 * @param {NodeJS.ProcessEnv} [env=process.env]
 */
export function buildPartnerStoreDirectory(env = process.env) {
  const cfg = getAffiliateConfig(env);
  const awinHub = (mid, dest) =>
    `https://www.awin1.com/cread.php?awinmid=${mid}&awinaffid=${cfg.awin}&clickref=precosmart_web&ued=${encodeURIComponent(dest)}`;

  const rawStores = [
    // 8 principais em destaque
    {
      id: 'terabyte',
      name: 'TerabyteShop',
      subtitle: 'Hardware & PC Gamer',
      badge: 'Parceiro Oficial',
      accent: 'orange',
      network: 'terabyte',
      url: `https://www.terabyteshop.com.br/ofertas?p=${cfg.terabyte}&tag=${cfg.terabyteTag}`,
    },
    {
      id: 'shopee',
      name: 'Shopee Brasil',
      subtitle: '30 categorias com ofertas',
      badge: 'Frete Grátis no App',
      accent: 'rose',
      network: 'shopee',
      url: 'https://s.shopee.com.br/1qeSNQLcV5',
    },
    {
      id: 'amazon',
      name: 'Amazon Brasil',
      subtitle: 'Tech, casa e livros',
      badge: 'Associado Amazon',
      accent: 'amber',
      network: 'amazon',
      url: `https://www.amazon.com.br/gp/goldbox?tag=${cfg.amazon}`,
    },
    {
      id: 'mercadolivre',
      name: 'Mercado Livre',
      subtitle: 'Ofertas com envio Full',
      badge: 'Entrega Rápida',
      accent: 'yellow',
      network: 'mercadolivre',
      url: `https://www.mercadolivre.com.br/ofertas?matt_word=${cfg.ml}&matt_tool=${cfg.mlTool}`,
    },
    {
      id: 'magalu',
      name: 'Magazine Luiza',
      subtitle: 'Loja autorizada PreçoSmart',
      badge: 'Magazine Você',
      accent: 'sky',
      network: 'magalu',
      url: `https://www.magazinevoce.com.br/${normalizeMagaluSlug(cfg.magalu)}/`,
    },
    {
      id: 'kabum',
      name: 'KaBuM! Brasil',
      subtitle: 'Periféricos, PCs e games',
      badge: 'Via AWIN',
      accent: 'indigo',
      network: 'awin',
      url: awinHub(17729, 'https://www.kabum.com.br/promocao'),
    },
    {
      id: 'nike',
      name: 'Nike Brasil',
      subtitle: 'Tênis, treino e esportes',
      badge: 'Via AWIN',
      accent: 'slate',
      network: 'awin',
      url: awinHub(17652, 'https://www.nike.com.br/nav/ofertas'),
    },
    {
      id: 'boticario',
      name: 'O Boticário',
      subtitle: 'Perfumaria e presentes',
      badge: 'Consultor Autorizado',
      accent: 'emerald',
      network: 'boticario',
      url: `https://minhaloja.boticario.com.br/redirect/${cfg.boticario}/?origin=boticario&utm_source=precosmart_web&utm_medium=vitrine`,
    },

    // Demais marcas parceiras aprovadas do grupo
    { id: 'aliexpress', name: 'AliExpress', subtitle: 'Importados e gadgets', accent: 'rose', network: 'awin', url: awinHub(18879, 'https://pt.aliexpress.com/') },
    { id: 'lg', name: 'LG Brasil', subtitle: 'TVs, monitores e linha branca', accent: 'slate', network: 'awin', url: awinHub(33061, 'https://www.lg.com/br') },
    { id: 'stanley', name: 'Stanley Brasil', subtitle: 'Copos e garrafas térmicas', accent: 'amber', network: 'awin', url: awinHub(30599, 'https://www.stanley1913.com.br/') },
    { id: 'olympikus', name: 'Olympikus', subtitle: 'Corrida e esportes', accent: 'sky', network: 'awin', url: awinHub(17698, 'https://www.olympikus.com.br/') },
    { id: 'mizuno', name: 'Mizuno', subtitle: 'Tênis e performance', accent: 'indigo', network: 'awin', url: awinHub(51271, 'https://www.mizuno.com.br/') },
    { id: 'puma', name: 'Puma Brasil', subtitle: 'Moda e calçados esportivos', accent: 'slate', network: 'awin', url: awinHub(32675, 'https://br.puma.com/') },
    { id: 'underarmour', name: 'Under Armour', subtitle: 'Treino e corrida', accent: 'slate', network: 'awin', url: awinHub(18864, 'https://www.underarmour.com.br/') },
    { id: 'decathlon', name: 'Decathlon', subtitle: 'Esportes e aventura', accent: 'sky', network: 'awin', url: awinHub(19296, 'https://www.decathlon.com.br/') },
    { id: 'cea', name: 'C&A Brasil', subtitle: 'Moda e acessórios', accent: 'slate', network: 'awin', url: awinHub(17648, 'https://www.cea.com.br/') },
    { id: 'lacoste', name: 'Lacoste', subtitle: 'Moda e calçados', accent: 'emerald', network: 'awin', url: awinHub(112756, 'https://www.lacoste.com/br/') },
    { id: 'havaianas', name: 'Havaianas', subtitle: 'Chinelos e acessórios', accent: 'orange', network: 'awin', url: awinHub(119883, 'https://www.havaianas.com.br/') },
    { id: 'clovis', name: 'Clovis Calçados', subtitle: 'Calçados para família', accent: 'amber', network: 'awin', url: awinHub(107702, 'https://www.clovis.com.br/') },
    { id: 'hope', name: 'Hope Lingerie', subtitle: 'Moda íntima e praia', accent: 'rose', network: 'awin', url: awinHub(107039, 'https://www.hopelingerie.com.br/') },
    { id: 'lego', name: 'LEGO Brasil', subtitle: 'Colecionáveis e presentes', accent: 'yellow', network: 'awin', url: awinHub(30511, 'https://www.lego.com/pt-br') },
    { id: 'ninja', name: 'Shark-Ninja', subtitle: 'Eletroportáteis premium', accent: 'slate', network: 'awin', url: awinHub(106763, 'https://www.ninjabrasil.com.br/') },
    { id: 'fossil', name: 'Fossil Brasil', subtitle: 'Relógios e acessórios', accent: 'amber', network: 'awin', url: awinHub(28169, 'https://www.fossil.com.br/') },
    { id: 'giuliana', name: 'Giuliana Flores', subtitle: 'Flores e presentes', accent: 'rose', network: 'awin', url: awinHub(109198, 'https://www.giulianaflores.com.br/') },
    { id: 'venancio', name: 'Drogaria Venâncio', subtitle: 'Saúde e cuidados', accent: 'emerald', network: 'awin', url: awinHub(47165, 'https://www.drogariavenancio.com.br/') },
    { id: 'lauri', name: 'Lauri Esporte', subtitle: 'Running e artigos esportivos', accent: 'sky', network: 'awin', url: awinHub(118977, 'https://www.lauriesporte.com.br/') },
    {
      id: 'eudora',
      name: 'Eudora',
      subtitle: 'Beleza e perfumaria',
      accent: 'indigo',
      network: 'boticario',
      url: `https://minhaloja.eudora.com.br/redirect/${cfg.boticario}/?origin=boticario&utm_source=precosmart_web&utm_medium=vitrine`,
    },
    {
      id: 'qdb',
      name: 'Quem Disse, Berenice?',
      subtitle: 'Maquiagem e cuidados',
      accent: 'rose',
      network: 'boticario',
      url: `https://minhaloja.quemdisseberenice.com.br/redirect/${cfg.boticario}/?origin=boticario&utm_source=precosmart_web&utm_medium=vitrine`,
    },
    {
      id: 'ouiparis',
      name: 'O.U.i Paris',
      subtitle: 'Alta perfumaria',
      accent: 'slate',
      network: 'boticario',
      url: `https://minhaloja.ouiparis.com/redirect/${cfg.boticario}/?origin=boticario&utm_source=precosmart_web&utm_medium=vitrine`,
    },
  ];

  return rawStores.map((store) => {
    const decorated = decorateAffiliateUrl(store.url, env);
    return {
      ...store,
      url: decorated,
    };
  });
}
