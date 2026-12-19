'use strict';

const axios = require('axios');
const dns = require('dns').promises;
const net = require('net');
const { AFFILIATE } = require('./catalog');
const { evaluateDeal } = require('./dealScore');
const { extractPriceFromText } = require('./alerts');
const { getAwinMerchants } = require('./configLoader');
const {
  isShopeeApiConfigured,
  isShopeeShortUrl,
  expandShopeeShortUrl,
  normalizeShopeeOriginUrl,
  generateShortLink: generateShopeeShortLink
} = require('./shopeeApi');
const { buildTerabyteAffiliateUrl } = require('./terabyteCatalog');
const LRUCache = require('./lruCache');

const urlRegex = /(https?:\/\/[^\s<>]+)/g;

function stripTrailingPunctuation(url) {
  return String(url || '').replace(/[.,;:!?*_~)\]}>]+$/, '');
}

function extractProductKeyword(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    const l = line.toLowerCase();
    if (l.includes('http') || l.includes('.com') || l.includes('cupom') || l.includes('por:') || l.includes('de:') || l.includes('alerta')) continue;

    const clean = line
      .replace(/[*_~`#\[\]]/g, '')
      .replace(/[🔥⚡📦🏷️🛒💙📱👀🚨😱👉🔗🛍️❄️😍💳]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (clean.length > 5 && !clean.toLowerCase().includes('compre aqui') && !clean.toLowerCase().includes('acesse aqui') && !clean.toLowerCase().includes('link da compra')) {
      return clean.substring(0, 60);
    }
  }
  return 'Oferta';
}

function isPrivateOrReservedIp(ip) {
  if (!ip) return true;
  const clean = String(ip).replace(/^::ffff:/i, '').toLowerCase();
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('fe80') || clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('ff')) return true;
    return false;
  }
  return true;
}

function isSafePublicUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase().trim().replace(/^\[|\]$/g, '');

    if (!h || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0' || h === '169.254.169.254') return false;
    if (h.endsWith('.local') || h.endsWith('.internal')) return false;

    if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(h)) return false;

    // Bloqueia representações inteiras/hexadecimais/octais de IP
    if (/^0x[0-9a-f]+$/i.test(h) || /^\d+$/.test(h)) return false;

    if (h.includes(':')) {
      if (isPrivateOrReservedIp(h)) return false;
    }

    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Validação anti-SSRF profunda: verifica sintaxe + resolução DNS real (impede DNS rebinding para IP privado).
 */
async function isSafePublicUrlAsync(url) {
  if (!isSafePublicUrl(url)) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) return !isPrivateOrReservedIp(host);
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) return false;
    return records.every((r) => !isPrivateOrReservedIp(r.address));
  } catch (_) {
    return false;
  }
}

/**
 * Expande links encurtados validando CADA salto de redirecionamento contra SSRF.
 */
async function expandUrl(url) {
  let current = stripTrailingPunctuation(url);
  if (!(await isSafePublicUrlAsync(current))) return current;

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
  };

  for (let hop = 0; hop < 6; hop++) {
    let location = null;
    try {
      const resHead = await axios.head(current, {
        headers,
        maxRedirects: 0,
        timeout: 5000,
        validateStatus: () => true
      });
      if (resHead.status >= 300 && resHead.status < 400 && resHead.headers?.location) {
        location = resHead.headers.location;
      } else if (resHead.status === 405 || resHead.status === 403) {
        const resGet = await axios.get(current, {
          headers,
          maxRedirects: 0,
          timeout: 5000,
          responseType: 'stream',
          validateStatus: () => true
        });
        if (resGet.data && typeof resGet.data.destroy === 'function') resGet.data.destroy();
        if (resGet.status >= 300 && resGet.status < 400 && resGet.headers?.location) {
          location = resGet.headers.location;
        }
      }
    } catch (_) {
      try {
        const resGet = await axios.get(current, {
          headers,
          maxRedirects: 0,
          timeout: 5000,
          responseType: 'stream',
          validateStatus: () => true
        });
        if (resGet.data && typeof resGet.data.destroy === 'function') resGet.data.destroy();
        if (resGet.status >= 300 && resGet.status < 400 && resGet.headers?.location) {
          location = resGet.headers.location;
        }
      } catch (__) {
        break;
      }
    }

    if (!location) break;
    let nextUrl;
    try {
      nextUrl = new URL(location, current).href;
    } catch (_) {
      break;
    }
    if (!(await isSafePublicUrlAsync(nextUrl))) break;
    current = nextUrl;
  }

  return current;
}

async function resolveMLSocialToDirect(socialUrl, keyword) {
  if (!(await isSafePublicUrlAsync(socialUrl))) return null;
  try {
    const res = await axios.get(socialUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      timeout: 6000
    });
    const html = String(res.data || '');
    const matches = html.match(/https:\/\/(?:www|produto)\.mercadolivre\.com\.br\/[^\s"']+/g) || [];
    const productLinks = matches.filter((u) => u.includes('/p/MLB') || u.includes('MLB-'));

    if (productLinks.length > 0) {
      const cleanKw = (keyword || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      let best = productLinks[0];
      for (const link of productLinks) {
        const cleanLink = link.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (cleanKw && cleanLink.includes(cleanKw.substring(0, 8))) {
          best = link;
          break;
        }
      }
      return best.split('&amp;')[0].split('?')[0].split('#')[0];
    }
  } catch (e) {}
  return null;
}

const COMPETITOR_URL_PATTERN = /(?:https?:\/\/)?(?:chat\.whatsapp\.com|whatsapp\.com\/(?:channel|invite)|wa\.me|wa\.link|api\.whatsapp\.com|(?:t|telegram)\.me|telegram\.dog|linktr\.ee|beacons\.ai|heylink\.me|instabio\.cc|linkbio\.co|campsite\.bio|bio\.site|allmylinks\.com|canaldewhatsapp\.com|gruposwhats\.app|zapgrupos\.com(?:\.br)?|meugrupo\.vip|grupos\.me|achadosgrupo[^\s]*)[^\s]*/gi;

function isCompetitorUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const low = url.toLowerCase();
  return (
    low.includes('chat.whatsapp.com') ||
    low.includes('whatsapp.com/channel') ||
    low.includes('whatsapp.com/invite') ||
    low.includes('wa.me') ||
    low.includes('wa.link') ||
    low.includes('api.whatsapp.com') ||
    low.includes('t.me') ||
    low.includes('telegram.me') ||
    low.includes('telegram.dog') ||
    low.includes('linktr.ee') ||
    low.includes('beacons.ai') ||
    low.includes('heylink.me') ||
    low.includes('instabio.cc') ||
    low.includes('linkbio.co') ||
    low.includes('campsite.bio') ||
    low.includes('bio.site') ||
    low.includes('allmylinks.com') ||
    low.includes('canaldewhatsapp.com') ||
    low.includes('gruposwhats.app') ||
    low.includes('zapgrupos.com') ||
    low.includes('meugrupo.vip') ||
    low.includes('grupos.me') ||
    low.includes('achadosgrupo')
  );
}

function isExternalNonStore(url) {
  if (!url || typeof url !== 'string') return false;
  const low = url.toLowerCase();
  return (
    isCompetitorUrl(low) ||
    low.includes('instagram.com') ||
    low.includes('threads.net') ||
    low.includes('facebook.com') ||
    low.includes('fb.me') ||
    low.includes('twitter.com') ||
    low.includes('x.com') ||
    low.includes('tiktok.com') ||
    low.includes('youtube.com') ||
    low.includes('youtu.be') ||
    low.includes('kwai.com') ||
    low.includes('linkedin.com') ||
    low.includes('globo.com') ||
    low.includes('uol.com.br') ||
    low.includes('r7.com')
  );
}

function isSupportedStore(lowLong) {
  const s = String(lowLong || '').toLowerCase();
  if (
    s.includes('amazon.') || s.includes('amzn.to') ||
    s.includes('mercadolivre.') || s.includes('meli.la') ||
    s.includes('shopee.') || s.includes('shope.ee') || s.includes('shp.ee') ||
    s.includes('magazinevoce.') || s.includes('magazineluiza.') || s.includes('influenciadormagalu.') || s.includes('maga.lu') ||
    s.includes('boticario.com') || s.includes('eudora.com') || s.includes('quemdisseberenice.com') || s.includes('ouiparis.com') ||
    s.includes('terabyteshop.com') ||
    (Boolean(process.env.AFFILIATE_PICHAU || AFFILIATE.pichau) && s.includes('pichau.com.br')) ||
    s.includes('casasbahia.') || s.includes('awin1.com') || s.includes('tidd.ly')
  ) {
    return true;
  }
  const merchants = getAwinMerchants();
  for (const m of merchants) {
    if (m.enabled === false) continue;
    const domains = m.domains || [];
    const excluded = m.excludeDomains || [];
    if (excluded.some((ex) => s.includes(ex))) continue;
    if (domains.some((d) => s.includes(d))) return true;
  }
  return false;
}

function cleanCompetitorArtifacts(text) {
  if (!text) return '';
  let cleaned = text.replace(COMPETITOR_URL_PATTERN, '');

  const lines = cleaned.split('\n');
  const filteredLines = [];

  for (const line of lines) {
    let l = line.trim();
    if (!l) continue;
    const lower = l.toLowerCase();

    const isCompetitorCall = (
      lower.includes('entre no grupo') || lower.includes('entre em nosso grupo') ||
      lower.includes('entre no canal') || lower.includes('entre em nosso canal') ||
      lower.includes('participe do grupo') || lower.includes('participe do canal') ||
      lower.includes('participe da comunidade') || lower.includes('entre na comunidade') ||
      lower.includes('nosso grupo') || lower.includes('nosso canal') || lower.includes('nossa comunidade') ||
      lower.includes('link do grupo') || lower.includes('link do canal') || lower.includes('link da comunidade') ||
      lower.includes('grupo vip') || lower.includes('canal vip') || lower.includes('comunidade vip') ||
      lower.includes('grupo no whatsapp') || lower.includes('canal no whatsapp') || lower.includes('canal whatsapp') ||
      lower.includes('grupo whatsapp') || lower.includes('canal do telegram') || lower.includes('grupo do telegram') ||
      lower.includes('receba ofertas') || lower.includes('receba no whatsapp') || lower.includes('mais ofertas no canal') ||
      lower.includes('mais ofertas no grupo') || lower.includes('convide amigos') || lower.includes('familiares para o grupo') ||
      lower.includes('siga no instagram') || lower.includes('siga nosso instagram') || lower.includes('siga nossa página') ||
      lower.includes('pechinchou') || lower.includes('pelando') || lower.includes('promobit') || lower.includes('achadosgrupo')
    );

    if (isCompetitorCall) {
      if (!l.includes('http://') && !l.includes('https://')) continue;
      l = l
        .replace(/(?:entre|acesse|participe|siga)(?:\s+em|\s+no|\s+na|\s+do|\s+da)?\s+(?:nosso|nossa|o|a)?\s*(?:grupo|canal|comunidade|chat|vip)[^|\n]*/gi, '')
        .replace(/(?:grupo|canal|comunidade)\s+(?:vip|exclusivo|secreto|whatsapp|telegram)[^|\n]*/gi, '')
        .trim();
    }

    if (!l.includes('http://') && !l.includes('https://')) {
      if (
        lower.includes('canal') || lower.includes('grupo') || lower.includes('comunidade') ||
        lower.includes('telegram') || lower.includes('whatsapp') || lower.includes('participe') ||
        lower.includes('convite') || lower.includes('entre no') || lower.includes('acesse o') ||
        lower.includes('achados') || lower.includes('receba')
      ) {
        continue;
      }
    }

    l = l.replace(/[|\s\-–:]*(?:grupo|canal|comunidade|vip|whatsapp|telegram)[|\s\-–:]*$/i, '').trim();
    l = l.replace(/[|\-–:]+\s*$/, '').trim();

    if (/^[👉🔗📲💬👥💡⚡💥*_\s]*(?:link|canal|grupo|comunidade|participe|acesse|whatsapp|telegram)?[:\-–\s]*$/i.test(l)) {
      continue;
    }

    if (l) filteredLines.push(l);
  }

  return filteredLines.join('\n');
}

function cleanResidualArtifacts(text) {
  if (!text) return '';
  return text
    .split('\n')
    .map(line => {
      let l = line.trim();
      l = l.replace(/[|\-–:]+\s*$/, '').trim();
      if (/^[👉🔗📲💬👥💡⚡💥*_\s]*(?:link|canal|grupo|comunidade|participe|acesse|whatsapp|telegram)?[:\-–\s]*$/i.test(l)) {
        return '';
      }
      return l;
    })
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

async function replaceAffiliateTags(longUrl, productKeyword, depth = 0) {
  if (!longUrl || depth > 3) return '';
  const cleanInputUrl = stripTrailingPunctuation(longUrl);
  if (!cleanInputUrl || isCompetitorUrl(cleanInputUrl)) return '';

  try {
    const urlObj = new URL(cleanInputUrl);
    const host = urlObj.hostname.toLowerCase();

    // 0. Desempacota links de redes intermediárias
    if (
      host.includes('linksynergy.com') ||
      host.includes('lomadee.com') ||
      host.includes('actionpay.net') ||
      host.includes('admitad.com') ||
      host.includes('afilio.com.br') ||
      host.includes('socialsoul.com.br')
    ) {
      const unpacked = urlObj.searchParams.get('murl') ||
                       urlObj.searchParams.get('url') ||
                       urlObj.searchParams.get('ulp');
      if (unpacked) {
        return replaceAffiliateTags(decodeURIComponent(unpacked), productKeyword, depth + 1);
      }
      return '';
    }

    // 0.1 tidd.ly: NUNCA repassar tidd.ly de terceiros intacto (vazava comissão para concorrentes!)
    if (host.includes('tidd.ly')) {
      const expanded = await expandUrl(cleanInputUrl);
      if (!expanded || expanded.includes('tidd.ly')) {
        return '';
      }
      return replaceAffiliateTags(expanded, productKeyword, depth + 1);
    }

    // 0.2 AWIN: força sempre o Publisher ID oficial do usuário (substitui qualquer concorrente)
    if (host.includes('awin1.com')) {
      const awinAffid = process.env.AFFILIATE_AWIN || AFFILIATE.awin || '3077915';
      if (urlObj.searchParams.has('id')) urlObj.searchParams.set('id', awinAffid);
      if (urlObj.searchParams.has('awinaffid')) urlObj.searchParams.set('awinaffid', awinAffid);
      if (!urlObj.searchParams.has('id') && !urlObj.searchParams.has('awinaffid')) {
        urlObj.searchParams.set('awinaffid', awinAffid);
      }
      urlObj.searchParams.set('clickref', 'precosmart');
      return urlObj.toString();
    }

    // 1. Amazon
    if (host.includes('amazon.')) {
      const amzTag = process.env.AFFILIATE_AMAZON || AFFILIATE.amazon;
      const asinMatch = cleanInputUrl.match(/(?:dp|gp\/product|\/d)\/([A-Z0-9]{10})/i) || cleanInputUrl.match(/\/([A-Z0-9]{10})(?:[/?#]|$)/i);
      if (asinMatch && asinMatch[1]) {
        return 'https://www.amazon.com.br/dp/' + asinMatch[1] + '?tag=' + amzTag;
      }
      urlObj.searchParams.set('tag', amzTag);
      ['ascsubtag', 'linkCode', 'creative', 'camp', 'ref'].forEach((p) => urlObj.searchParams.delete(p));
      return urlObj.toString();
    }

    // 2. Shopee (expande qualquer encurtador anti-vazamento -> link curto nativo Open API -> fallback an_redir oficial)
    if (host.includes('shopee.') || host.includes('shope.ee') || host.includes('shp.ee')) {
      const shpId = process.env.AFFILIATE_SHOPEE || AFFILIATE.shopee || '18361251220';
      let workingUrl = cleanInputUrl;

      // Expande encurtadores Shopee (br.shp.ee, shope.ee, s.shopee.com.br/XXXXX de terceiros) para nunca vazar comissão
      if (isShopeeShortUrl(workingUrl)) {
        const expandedShp = await expandShopeeShortUrl(workingUrl);
        workingUrl = isShopeeShortUrl(expandedShp) ? await expandUrl(expandedShp) : expandedShp;
        if (isShopeeShortUrl(workingUrl)) {
          return '';
        }
      }

      const normalizedOrigin = normalizeShopeeOriginUrl(workingUrl);
      if (!normalizedOrigin || !/shopee\.com\.br/i.test(normalizedOrigin)) {
        return '';
      }

      if (isShopeeApiConfigured()) {
        const nativeShort = await generateShopeeShortLink(normalizedOrigin, ['precosmart'], { skipExpand: true });
        if (nativeShort) return nativeShort;
      }

      return `https://s.shopee.com.br/an_redir?origin_link=${encodeURIComponent(normalizedOrigin)}&affiliate_id=${shpId}&sub_id=precosmart`;
    }

    // 3. Mercado Livre (etiqueta oficial = matt_word, ferramenta oficial = matt_tool numérico)
    if (host.includes('mercadolivre.')) {
      const mlWord = process.env.AFFILIATE_ML || AFFILIATE.ml || 'azs5603820';
      const mlTool = process.env.AFFILIATE_ML_TOOL || AFFILIATE.mlTool || '12773754';
      if (urlObj.pathname.includes('/social/')) {
        const isOwnSocial =
          urlObj.pathname.toLowerCase().includes(`/social/${mlWord.toLowerCase()}`) ||
          (urlObj.searchParams.get('matt_word') || '').toLowerCase() === mlWord.toLowerCase();
        if (isOwnSocial) {
          urlObj.searchParams.set('matt_word', mlWord);
          urlObj.searchParams.set('matt_tool', mlTool);
          return urlObj.toString();
        }
        const directML = await resolveMLSocialToDirect(cleanInputUrl, productKeyword);
        if (directML) {
          return `${directML}?matt_word=${mlWord}&matt_tool=${mlTool}`;
        }
        return '';
      }
      urlObj.searchParams.delete('ref');
      urlObj.searchParams.delete('tracking_id');
      urlObj.searchParams.delete('ua');
      urlObj.searchParams.set('matt_word', mlWord);
      urlObj.searchParams.set('matt_tool', mlTool);
      return urlObj.toString();
    }

    // 4. Magazine Luiza
    if (
      host.includes('magazinevoce.') ||
      host.includes('magazineluiza.') ||
      host.includes('influenciadormagalu.') ||
      host.includes('maga.lu')
    ) {
      const magaluAff = process.env.AFFILIATE_MAGALU || AFFILIATE.magalu || 'precosmartvip';
      const storeSlug = 'magazine' + magaluAff.toLowerCase().replace(/^magazine/, '');
      if (host.includes('magazinevoce.') || host.includes('influenciadormagalu.')) {
        const pathParts = urlObj.pathname.split('/').filter(Boolean);
        if (pathParts.length > 0) {
          pathParts[0] = storeSlug;
          return `https://www.magazinevoce.com.br/${pathParts.join('/')}`;
        }
      }
      return `https://www.magazinevoce.com.br/${storeSlug}${urlObj.pathname}`;
    }

    // 5. Grupo Boticário
    if (
      host.includes('boticario.com') ||
      host.includes('eudora.com') ||
      host.includes('quemdisseberenice.com') ||
      host.includes('ouiparis.com')
    ) {
      const botId = process.env.AFFILIATE_BOTICARIO || AFFILIATE.boticario || '27065696';
      let brandHost = 'minhaloja.boticario.com.br';
      if (host.includes('eudora.com')) brandHost = 'minhaloja.eudora.com.br';
      else if (host.includes('quemdisseberenice.com')) brandHost = 'minhaloja.quemdisseberenice.com.br';
      else if (host.includes('ouiparis.com')) brandHost = 'minhaloja.ouiparis.com.br';

      if (host.startsWith('minhaloja.')) {
        urlObj.pathname = urlObj.pathname.replace(/\/redirect\/[^/]+/, `/redirect/${botId}`);
        if (!urlObj.pathname.includes('/redirect/')) {
          urlObj.pathname = `/redirect/${botId}/`;
        }
        urlObj.searchParams.set('origin', 'boticario');
        urlObj.searchParams.set('utm_source', 'portal_bot');
        urlObj.searchParams.set('utm_medium', 'precosmart');
        return urlObj.toString();
      }
      return `https://${brandHost}/redirect/${botId}/?origin=boticario&utm_source=portal_bot&utm_medium=precosmart`;
    }

    // 5.5 TerabyteShop (Programa de Parceiros: ?p=2043261&tag=precosterabyte ou &p=... em Monte seu PC; reutiliza &pl= do catálogo)
    if (host.includes('terabyteshop.com')) {
      return buildTerabyteAffiliateUrl(cleanInputUrl);
    }

    // 5.6 Pichau Creator Network (pré-configurado: ativa automaticamente ao definir AFFILIATE_PICHAU no .env)
    if (host.includes('pichau.com.br')) {
      const pichauCode = String(process.env.AFFILIATE_PICHAU || AFFILIATE.pichau || '').trim();
      if (!pichauCode) return '';
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'ref'].forEach((k) => urlObj.searchParams.delete(k));
      urlObj.searchParams.set('utm_source', pichauCode);
      urlObj.searchParams.set('utm_medium', 'afiliado');
      urlObj.searchParams.set('utm_campaign', 'precosmart');
      urlObj.hash = '';
      return urlObj.toString();
    }

    // 6. Anunciantes AWIN gerenciados centralmente em config/stores.json
    const awinAffid = process.env.AFFILIATE_AWIN || AFFILIATE.awin || '3077915';
    const merchants = getAwinMerchants();
    for (const m of merchants) {
      if (m.enabled === false) continue;
      const excluded = m.excludeDomains || [];
      if (excluded.some((ex) => host.includes(ex))) continue;
      if ((m.domains || []).some((d) => host.includes(d))) {
        const isApproved = m.approvedEnvVar
          ? process.env[m.approvedEnvVar] === 'true'
          : m.approved !== false;
        if (!isApproved) {
          // Marca ainda não aprovada: descarta em vez de redirecionar para produto falso em busca genérica
          return '';
        }
        let targetDest = `${urlObj.origin}${urlObj.pathname}`;
        if (m.preserveQuery) {
          const cleanSearch = new URLSearchParams(urlObj.search);
          ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'clickref'].forEach((k) => cleanSearch.delete(k));
          const qs = cleanSearch.toString() ? `?${cleanSearch.toString()}` : '';
          targetDest = `${urlObj.origin}${urlObj.pathname}${qs}`;
        }
        return `https://www.awin1.com/cread.php?awinmid=${m.mid}&awinaffid=${awinAffid}&clickref=BOT&ued=${encodeURIComponent(targetDest)}`;
      }
    }

    // Domínio não suportado: descarta com segurança em vez de falsificar link para busca na Amazon
    return '';
  } catch (e) {
    return '';
  }
}

function detectUrgencyBadge(text) {
  const l = text.toLowerCase();
  if (l.includes('alerta de cupom') || l.includes('menor preço histórico') || l.includes('oferta relâmpago')) {
    return '';
  }
  if (l.includes('cupom') || l.includes('voucher') || l.includes('código')) {
    return '🏷️ *ALERTA DE CUPOM ATIVO* 🏷️\n\n';
  }
  if (l.includes('menor preço') || l.includes('menor preco') || l.includes('menor valor') || l.includes('histórico') || l.includes('historico')) {
    return '📉 *MENOR PREÇO HISTÓRICO* 📉\n\n';
  }
  if (l.includes('bug') || l.includes('relâmpago') || l.includes('relampago') || l.includes('imperdível') || l.includes('imperdivel') || l.includes('corra')) {
    return '⚡ *OFERTA RELÂMPAGO / ESTOQUE LIMITADO* ⚡\n\n';
  }
  if (l.includes('frete grátis') || l.includes('frete gratis')) {
    return '🚚 *FRETE GRÁTIS DISPONÍVEL* 🚚\n\n';
  }
  return '';
}

async function processMessageText(text) {
  if (!text) return null;

  let sanitized = cleanCompetitorArtifacts(text);
  if (!sanitized) return null;

  const rawUrls = sanitized.match(urlRegex) || [];
  if (rawUrls.length === 0) return null;

  const productKeyword = extractProductKeyword(sanitized);
  let hasValidStoreUrl = false;
  let finalCleanText = sanitized;

  for (const rawUrl of rawUrls) {
    const url = stripTrailingPunctuation(rawUrl);
    if (!url || isCompetitorUrl(url)) {
      finalCleanText = finalCleanText.split(rawUrl).join('');
      continue;
    }

    let longUrl = url;
    const isDirectFinal = url.includes('amazon.com.br/dp/') ||
                          url.includes('produto.mercadolivre.com.br/MLB') ||
                          url.includes('mercadolivre.com.br/p/MLB') ||
                          url.includes('shopee.com.br/product/') ||
                          url.includes('terabyteshop.com.br/produto/');

    if (!isDirectFinal) {
      longUrl = await expandUrl(url);
    }

    if (isCompetitorUrl(longUrl)) {
      finalCleanText = finalCleanText.split(rawUrl).join('');
      continue;
    }

    const lowLong = longUrl.toLowerCase();
    const isStore = isSupportedStore(lowLong);

    if (isStore) {
      const afUrl = await replaceAffiliateTags(longUrl, productKeyword);
      if (afUrl) {
        hasValidStoreUrl = true;
        finalCleanText = finalCleanText.split(url).join(afUrl);
      } else {
        finalCleanText = finalCleanText.split(rawUrl).join('');
      }
    } else if (isExternalNonStore(lowLong)) {
      finalCleanText = finalCleanText.split(rawUrl).join('');
    } else {
      finalCleanText = finalCleanText.split(rawUrl).join('');
    }
  }

  if (!hasValidStoreUrl) return null;

  finalCleanText = cleanResidualArtifacts(finalCleanText);
  if (!finalCleanText || !finalCleanText.includes('http')) return null;

  const badge = detectUrgencyBadge(finalCleanText);
  const isMagalu = finalCleanText.includes('magazinevoce.com.br') || finalCleanText.includes('magazineluiza.com.br');
  const isBoticario = finalCleanText.includes('boticario.com') || finalCleanText.includes('eudora.com') || finalCleanText.includes('quemdisseberenice.com') || finalCleanText.includes('ouiparis.com');
  const isTerabyte = finalCleanText.includes('terabyteshop.com');
  const detectedPrice = extractPriceFromText(finalCleanText);
  let dealBadge = '';
  if (detectedPrice) {
    const evaluation = evaluateDeal(productKeyword, detectedPrice);
    if (evaluation && evaluation.badge) {
      dealBadge = '\n\n' + evaluation.badge;
    }
  }

  const magaluSlug = 'magazine' + (process.env.AFFILIATE_MAGALU || AFFILIATE.magalu || 'precosmartvip').toLowerCase().replace(/^magazine/, '');
  let footer = '\n\n🔥 *Oferta Exclusiva PreçoSmart* 🔥';
  if (isMagalu) {
    footer = `\n\n💙 *Divulgador Autorizado Magazine Luiza* 💙\n🔒 *Compra 100% Segura e Garantida pelo Magalu*\n🚚 *Entrega Rápida ou Retire Grátis na Loja*\n🎟️ *Vitrine de Cupons:* https://especiais.magazineluiza.com.br/magazinevoce/cupons/?showcase=${magaluSlug}`;
  } else if (isBoticario) {
    footer = '\n\n🌸 *Consultor Autorizado Grupo Boticário* 🌸\n🔒 *Produtos 100% Originais Direto da Marca*\n✨ *Compre Online e Receba em Casa*';
  } else if (isTerabyte) {
    footer = '\n\n🧡 *Parceiro TerabyteShop • PreçoSmart*';
  }

  return badge + finalCleanText.trim() + dealBadge + footer;
}

/**
 * Extrai identificador canônico de produto para TODAS as lojas (Amazon, ML, Shopee, Magalu e AWIN).
 */
function extractCanonicalId(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  // Desempacota links AWIN (ued=) e Shopee an_redir (origin_link=) antes de extrair ID do produto
  let url = stripTrailingPunctuation(rawUrl.trim());
  if (url.includes('awin1.com') && url.includes('ued=')) {
    const uedM = url.match(/[?&]ued=([^&]+)/);
    if (uedM) {
      try { url = decodeURIComponent(uedM[1]); } catch (_) {}
    }
  } else if (url.includes('s.shopee.com.br/an_redir') && url.includes('origin_link=')) {
    const origM = url.match(/[?&]origin_link=([^&]+)/);
    if (origM) {
      try { url = decodeURIComponent(origM[1]); } catch (_) {}
    }
  }

  // Amazon ASIN
  const amzMatch = url.match(/\/dp\/([A-Z0-9]{10})/i) || url.match(/\/gp\/product\/([A-Z0-9]{10})/i) || url.match(/\/([B0][A-Z0-9]{9})/i);
  if (amzMatch) return 'amz_' + amzMatch[1].toUpperCase();

  // Mercado Livre MLB
  const mlMatch = url.match(/(MLB-?\d{6,14})/i);
  if (mlMatch) return 'ml_' + mlMatch[1].replace('-', '').toUpperCase();

  // Shopee Item ID (/product/, /opaanlp/ e -i.shopId.itemId)
  const shpMatch = url.match(/\/(?:product|opaanlp)\/\d+\/(\d+)/i) || url.match(/i\.\d+\.(\d+)/i);
  if (shpMatch) return 'shp_' + shpMatch[1];

  // KaBuM! Produto ID
  const kabumMatch = url.match(/kabum\.com\.br\/produto\/(\d+)/i);
  if (kabumMatch) return 'kabum_' + kabumMatch[1];

  // TerabyteShop Produto ID
  const teraMatch = url.match(/terabyteshop\.com(?:\.br)?\/produto\/(\d+)/i);
  if (teraMatch) return 'tera_' + teraMatch[1];

  // Magalu SKU
  const magMatch = url.match(/magazin(?:eluiza|evoce)\.com\.br\/.*\/p\/([0-9a-z]+)/i) || url.match(/\/p\/([0-9a-z]+)(?:\/|$)/i);
  if (magMatch && (url.includes('magalu') || url.includes('magazin'))) return 'mag_' + magMatch[1].toLowerCase();

  // AliExpress item ID
  const aliMatch = url.match(/aliexpress\.com\/item\/(\d+)\.html/i);
  if (aliMatch) return 'ali_' + aliMatch[1];

  // Lojas AWIN genéricas (Nike, Stanley, Decathlon, Clovis, Mizuno, Olympikus, Lego, C&A, etc.)
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const merchants = getAwinMerchants();
    const matched = merchants.find((m) => (m.domains || []).some((d) => host.includes(d)));
    if (matched) {
      const slug = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase().replace(/[^a-z0-9/_-]/g, '');
      if (slug && slug.length >= 4) {
        return `awin_${matched.brandKey}_${slug.slice(-64)}`;
      }
    }
  } catch (_) {}

  return null;
}

function upgradeToHdImage(url) {
  if (!url || typeof url !== 'string') return null;

  if (/(320x50|300x50|320x100|468x60|728x90|120x600)/i.test(url)) return null;
  if (/(favicon|apple-touch-icon|logo[-_]?placeholder|brand-logo|site-logo)/i.test(url)) return null;

  let hd = url.trim();

  if (hd.includes('kabum.com.br')) {
    hd = hd.replace(/\/medium\//g, '/large/');
    hd = hd.replace(/_m\.(jpe?g|png|webp)/i, '_gg.$1');
    hd = hd.replace(/_p\.(jpe?g|png|webp)/i, '_gg.$1');
  }
  if (hd.includes('mlstatic.com') || hd.includes('mercadolivre.com')) {
    hd = hd.replace(/-[IV]\.(jpe?g|png|webp)/i, '-O.$1');
  }
  if (hd.includes('shopee.com') || hd.includes('susercontent.com')) {
    hd = hd.replace(/_tn\b/i, '');
  }
  if (hd.includes('magazineluiza.com.br') || hd.includes('magalu.com')) {
    hd = hd.replace(/\/\d+x\d+\//g, '/800x800/');
  }
  if (hd.includes('img.terabyteshop.com.br/produto/m/')) {
    hd = hd.replace('/produto/m/', '/produto/g/');
  }

  return hd;
}

const ogImageCache = new LRUCache({ maxSize: 500, ttlMs: 6 * 60 * 60 * 1000 });

function fetchOgImage(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return Promise.resolve(null);

  let cleanUrl = stripTrailingPunctuation(urlStr.trim());
  if (cleanUrl.includes('ued=')) {
    const m = cleanUrl.match(/[?&]ued=([^&]+)/);
    if (m) {
      try { cleanUrl = decodeURIComponent(m[1]); } catch (_) {}
    }
  } else if (cleanUrl.includes('awin1.com') && cleanUrl.includes('url=')) {
    const m = cleanUrl.match(/[?&]url=([^&]+)/);
    if (m) {
      try { cleanUrl = decodeURIComponent(m[1]); } catch (_) {}
    }
  }

  const cached = ogImageCache.get(cleanUrl);
  if (cached !== undefined) return Promise.resolve(cached);

  const https = require('https');
  const http = require('http');

  return new Promise((resolve) => {
    let currentUrl = cleanUrl;
    let redirects = 0;
    let isSettled = false;

    const globalTimer = setTimeout(() => finish(null), 10000);

    function finish(result) {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(globalTimer);
      const finalResult = upgradeToHdImage(result);
      if (finalResult) {
        ogImageCache.set(cleanUrl, finalResult);
        ogImageCache.set(urlStr, finalResult);
      }
      resolve(finalResult || null);
    }

    async function doReq(target) {
      if (isSettled || redirects > 6) return finish(null);
      let u;
      try {
        u = new URL(target, currentUrl);
        currentUrl = u.href;
      } catch (_) {
        return finish(null);
      }

      if (!(await isSafePublicUrlAsync(u.href))) {
        return finish(null);
      }

      const client = u.protocol === 'http:' ? http : https;
      const options = {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + u.search,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9'
        },
        timeout: 8000
      };

      const req = client.get(options, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          redirects++;
          const nextUrl = new URL(res.headers.location, u.href).href;
          req.destroy();
          return doReq(nextUrl);
        }
        if (res.statusCode !== 200) {
          req.destroy();
          return finish(null);
        }

        let html = '';
        res.on('data', chunk => {
          if (isSettled) return;
          html += chunk;

          if (html.includes('og:image') || html.includes('twitter:image') || html.includes('image_src') || html.includes('"image"')) {
            const m = html.match(/<meta[^>]*?property=["']og:image(?::secure_url)?["'][^>]*?content=["']([^"']+)["']/i) ||
                      html.match(/<meta[^>]*?content=["']([^"']+)["'][^>]*?property=["']og:image(?::secure_url)?["']/i) ||
                      html.match(/<meta[^>]*?name=["']twitter:image["'][^>]*?content=["']([^"']+)["']/i) ||
                      html.match(/<link[^>]*?rel=["']image_src["'][^>]*?href=["']([^"']+)["']/i) ||
                      html.match(/property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
                      html.match(/"image"\s*:\s*["'](https?:\/\/[^"']+)["']/i) ||
                      html.match(/"image"\s*:\s*\[\s*["'](https?:\/\/[^"']+)["']/i);
            if (m && m[1]) {
              req.destroy();
              return finish(m[1]);
            }
          }

          const refreshMatch = html.match(/<meta[^>]*?http-equiv=["']refresh["'][^>]*?content=["']\d+;\s*url=([^"'>]+)["']/i);
          if (refreshMatch && refreshMatch[1]) {
            redirects++;
            req.destroy();
            return doReq(refreshMatch[1]);
          }

          if (html.length > 350000) {
            req.destroy();
            return finish(null);
          }
        });

        res.on('end', () => {
          if (!isSettled) finish(null);
        });
      });

      req.on('error', () => finish(null));
      req.on('timeout', () => {
        req.destroy();
        finish(null);
      });
    }

    // FIX: usa cleanUrl (já desempacotada de ued=) em vez da URL Awin bruta
    doReq(cleanUrl);
  });
}

module.exports = {
  processMessageText,
  extractProductKeyword,
  extractCanonicalId,
  fetchOgImage,
  upgradeToHdImage,
  isSafePublicUrl,
  isSafePublicUrlAsync,
  replaceAffiliateTags,
  expandUrl,
  isCompetitorUrl,
  cleanCompetitorArtifacts,
  cleanResidualArtifacts,
  isSupportedStore,
  stripTrailingPunctuation
};
