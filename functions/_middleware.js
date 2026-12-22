/**
 * Cloudflare Pages Edge Security Middleware (R$ 0 — Plano Free)
 * - Bloqueia sondas/scanners maliciosos (/.env, /.git, /wp-admin, *.php, *.sql, traversal)
 * - Permite apenas GET/HEAD (bloqueia tentativas de escrita POST/PUT/DELETE na vitrine estática)
 * - Bloqueia acessos de fora do Brasil (CF country !== 'BR'), preservando prévia de link do WhatsApp
 */

const SCANNER_RX =
  /(?:^\/\.|\/\.\.|%2e%2e|wp-admin|wp-login|wp-content|phpmyadmin|xmlrpc|cgi-bin|\.php$|\.asp$|\.aspx$|\.jsp$|\.sql$|\.bak$|\.env|\.git\/)/i;

const LINK_PREVIEW_BOT_RX = /WhatsApp|facebookexternalhit|Facebot/i;

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const path = url.pathname || '/';

  // 1. Bloqueio de scanners e arquivos sensíveis
  if (SCANNER_RX.test(path)) {
    return new Response('Not Found', { status: 404 });
  }

  // 2. Vitrine estática somente leitura (impede ataques via POST/PUT/DELETE)
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  // 3. Bloqueio geográfico na borda (padrão: somente Brasil 'BR')
  const allowedRaw = String(env?.SITE_ALLOWED_COUNTRIES || 'BR').trim().toUpperCase();
  const country = String(request.cf?.country || '').trim().toUpperCase();
  const userAgent = request.headers.get('user-agent') || '';
  const isSocialPreview =
    LINK_PREVIEW_BOT_RX.test(userAgent) && (path === '/' || path.startsWith('/images/'));

  if (allowedRaw !== '*' && country && !isSocialPreview) {
    const allowed = allowedRaw.split(/[,;\s]+/).filter(Boolean);
    if (allowed.length > 0 && !allowed.includes(country)) {
      return new Response('Acesso exclusivo para o Brasil.', {
        status: 403,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    }
  }

  const response = await next();
  const headers = new Headers(response.headers);
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
