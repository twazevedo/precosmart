/**
 * @file imageEnhance.js — Melhoria automática de imagens e identidade visual das lojas na vitrine
 * - Desembrulha proxies `/_next/image?url=...` (evita HTTP 403 na KaBuM)
 * - Promove miniaturas pequenas da Amazon (`<= 450px`) para HD (`_AC_SL1000_`)
 * - Identifica ilustrações genéricas/placeholders (ex.: medicamento genérico Venâncio)
 * - Fornece selo de cor + monograma oficial para Lojas Parceiras e Cupons
 */

const GENERIC_PLACEHOLDER_RX =
  /\/medicamento(?:_[^/?]+)?\.jpe?g(?:\.jpe?g)?|placeholder|no[-_]?image|sem[-_]?foto|default[-_]?product/i;

export function isGenericPlaceholderImage(url) {
  return GENERIC_PLACEHOLDER_RX.test(String(url || ''));
}

export function enhanceVitrineImageUrl(rawUrl) {
  let s = String(rawUrl || '').trim();
  if (!s) return '';

  // 1. Desembrulha proxy /_next/image?url=... (ex.: KaBuM PS5) para a URL direta do CDN
  if (/\/_next\/image\?/i.test(s)) {
    try {
      const u = new URL(s);
      const inner = u.searchParams.get('url');
      if (inner && /^https?:\/\//i.test(inner)) {
        s = inner;
      }
    } catch {
      // mantém URL original se parsing falhar
    }
  }

  // 2. Força HTTPS e remove espaços crus
  s = s.replace(/^http:\/\//i, 'https://').replace(/\s+/g, '%20');

  // 3. Promove miniaturas Amazon (<= 500px) para HD (_AC_SL1000_)
  if (/media-amazon\.com\/images\/I\//i.test(s)) {
    s = s.replace(
      /\._+[^/]*_(?:S[XYLR]|U[XYLS])(\d{2,3})[^/]*_\.(jpe?g|png|webp)$/i,
      (match, _n, ext) => {
        const dims = (match.match(/(?:S[XYLR]|U[XYLS])(\d{2,4})/gi) || [])
          .map((d) => Number(d.replace(/[^\d]/g, '')))
          .filter((n) => n > 0);
        const maxDim = dims.length ? Math.max(...dims) : 0;
        return maxDim > 0 && maxDim < 600 ? `._AC_SL1000_.${ext}` : match;
      }
    );
  }

  // 4. Promove miniaturas Mercado Livre (-I.jpg / -V.jpg) e Terabyte (/produto/m/)
  if (/mlstatic\.com/i.test(s)) {
    s = s.replace(/-[IV]\.(jpe?g|webp)(\?.*)?$/i, '-O.$1$2');
  }
  s = s.replace('img.terabyteshop.com.br/produto/m/', 'img.terabyteshop.com.br/produto/g/');

  return s;
}

const BRAND_META_RULES = [
  { rx: /terabyte/i,       abbr: 'TB', bg: '#FF6B00', fg: '#FFFFFF' },
  { rx: /shopee/i,         abbr: 'SH', bg: '#EE4D2D', fg: '#FFFFFF' },
  { rx: /amazon/i,         abbr: 'AZ', bg: '#FF9900', fg: '#0B1220' },
  { rx: /mercado\s*livre/i,abbr: 'ML', bg: '#FFE600', fg: '#0B1220' },
  { rx: /magalu|magazine/i,abbr: 'MG', bg: '#0086FF', fg: '#FFFFFF' },
  { rx: /kabum/i,          abbr: 'KB', bg: '#FF6500', fg: '#FFFFFF' },
  { rx: /nike/i,           abbr: 'NK', bg: '#111827', fg: '#FFFFFF' },
  { rx: /botic[aá]rio/i,   abbr: 'BO', bg: '#047857', fg: '#FFFFFF' },
  { rx: /aliexpress/i,     abbr: 'AE', bg: '#E62E04', fg: '#FFFFFF' },
  { rx: /\blg\b/i,         abbr: 'LG', bg: '#A50034', fg: '#FFFFFF' },
  { rx: /stanley/i,        abbr: 'ST', bg: '#0F766E', fg: '#FFFFFF' },
  { rx: /puma/i,           abbr: 'PM', bg: '#18181B', fg: '#FFFFFF' },
  { rx: /adidas/i,         abbr: 'AD', bg: '#0F172A', fg: '#FFFFFF' },
  { rx: /mizuno/i,         abbr: 'MZ', bg: '#1D4ED8', fg: '#FFFFFF' },
  { rx: /c&a|\bcea\b/i,    abbr: 'C&A',bg: '#DB2777', fg: '#FFFFFF' },
  { rx: /decathlon/i,      abbr: 'DC', bg: '#0082C3', fg: '#FFFFFF' },
  { rx: /olympikus/i,      abbr: 'OL', bg: '#2563EB', fg: '#FFFFFF' },
  { rx: /lacoste/i,        abbr: 'LC', bg: '#15803D', fg: '#FFFFFF' },
  { rx: /lego/i,           abbr: 'LG', bg: '#DC2626', fg: '#FFFFFF' },
  { rx: /ven[aâ]ncio/i,    abbr: 'DV', bg: '#DC2626', fg: '#FFFFFF' },
  { rx: /giuliana/i,       abbr: 'GF', bg: '#BE185D', fg: '#FFFFFF' },
  { rx: /havaianas/i,      abbr: 'HV', bg: '#F97316', fg: '#FFFFFF' },
  { rx: /hope/i,           abbr: 'HP', bg: '#9D174D', fg: '#FFFFFF' },
  { rx: /clovis/i,         abbr: 'CL', bg: '#475569', fg: '#FFFFFF' },
  { rx: /ninja|shark/i,    abbr: 'SN', bg: '#0F172A', fg: '#F59E0B' },
  { rx: /under\s*armour/i, abbr: 'UA', bg: '#1E293B', fg: '#FFFFFF' },
  { rx: /fossil/i,         abbr: 'FS', bg: '#78350F', fg: '#FEF3C7' },
  { rx: /carrefour/i,      abbr: 'CF', bg: '#1D4ED8', fg: '#FFFFFF' },
  { rx: /netshoes/i,       abbr: 'NS', bg: '#6D28D9', fg: '#FFFFFF' },
];

export function getStoreBrandMeta(storeName) {
  const name = String(storeName || '').trim();
  for (const rule of BRAND_META_RULES) {
    if (rule.rx.test(name)) return { abbr: rule.abbr, bg: rule.bg, fg: rule.fg };
  }
  const letters = name
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean);
  const abbr =
    letters.length >= 2
      ? `${letters[0][0]}${letters[1][0]}`.toUpperCase()
      : (letters[0] || 'PS').slice(0, 2).toUpperCase();
  return { abbr, bg: '#334155', fg: '#FFFFFF' };
}
