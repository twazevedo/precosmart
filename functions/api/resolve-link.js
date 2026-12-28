/**
 * Cloudflare Pages Edge Function: /api/resolve-link?url=<encoded>
 * Desembrulha com segurança links encurtados de lojas parceiras/concorrentes
 * (ex.: amzn.to, mercadolivre.com/sec/..., s.shopee.com.br/..., br.shp.ee/..., tidd.ly/...)
 * seguindo apenas cabeçalhos HTTP Location (sem scraping de HTML, sem IPs privados e sem tocar em terabyteshop.com.br).
 */

const ALLOWED_SHORTENER_HOSTS = new Set([
  'amzn.to',
  'a.co',
  's.shopee.com.br',
  'shp.ee',
  'br.shp.ee',
  'shope.ee',
  'mercadolivre.com',
  'www.mercadolivre.com',
  'meli.la',
  'divulgador.magalu.com',
  'magalu.lu',
  'tidd.ly',
  'www.awin1.com',
  'awin1.com',
  'bit.ly',
  'tinyurl.com',
  'cutt.ly',
  'rb.gy',
  'is.gd',
  'linktr.ee',
]);

function isPrivateOrForbiddenHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h.includes('terabyteshop.com')) return true; // Cláusula 8.7: zero requisição automatizada na Terabyte
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)) return true; // bloqueia IPs literais (SSRF)
  if (h.includes(':')) return true; // bloqueia IPv6 literal
  return false;
}

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const raw = String(reqUrl.searchParams.get('url') || '').trim();
  if (!raw || raw.length > 2048) {
    return Response.json({ ok: false, error: 'missing_url' }, { status: 400 });
  }

  let current;
  try {
    current = new URL(raw);
  } catch {
    return Response.json({ ok: false, error: 'invalid_url' }, { status: 400 });
  }

  if (current.protocol !== 'https:' && current.protocol !== 'http:') {
    return Response.json({ ok: false, error: 'invalid_protocol' }, { status: 400 });
  }

  const initialHost = current.hostname.toLowerCase();
  if (isPrivateOrForbiddenHost(initialHost) || !ALLOWED_SHORTENER_HOSTS.has(initialHost)) {
    return Response.json({ ok: true, resolvedUrl: current.toString(), hops: 0 });
  }

  let resolvedUrl = current.toString();
  let hops = 0;

  try {
    for (let i = 0; i < 5; i++) {
      const parsed = new URL(resolvedUrl);
      if (isPrivateOrForbiddenHost(parsed.hostname)) break;

      const res = await fetch(resolvedUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
      });

      const loc = res.headers.get('location');
      if (loc && res.status >= 300 && res.status < 400) {
        const nextUrl = new URL(loc, resolvedUrl);
        if (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') break;
        if (isPrivateOrForbiddenHost(nextUrl.hostname)) {
          resolvedUrl = nextUrl.toString();
          hops++;
          break;
        }
        resolvedUrl = nextUrl.toString();
        hops++;
        continue;
      }
      break;
    }
  } catch {
    // Retorna a melhor URL alcançada até o momento
  }

  return Response.json(
    { ok: true, resolvedUrl, hops },
    {
      headers: {
        'cache-control': 'public, max-age=300',
      },
    }
  );
}
