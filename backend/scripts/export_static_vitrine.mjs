/**
 * @file export_static_vitrine.mjs — Exportador Estático Verificado para Cloudflare Pages (R$ 0)
 * @description Executa a auditoria oficial de links (7 redes), opcionalmente coleta promoções ao vivo
 * dos 30 agentes de marca (Cláusula 8.7 Terabyte preservada: zero scraping em terabyteshop.com.br)
 * e gera os JSONs públicos limpos em `frontend/public/data/`:
 *  - vitrine.json  (resumo oficial sem expor agentes internos)
 *  - catalog.json  (catálogo completo validado com ~11.300+ produtos únicos sem duplicatas)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVitrinePayload, queryVitrineProducts } from '../src/vitrineService.js';
import { runAllBrandAgents } from '../src/brandAgents.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../../frontend/public/data');

async function main() {
  const skipLive = process.argv.includes('--no-live') || process.env.SKIP_LIVE_SWEEP === 'true';
  if (!skipLive) {
    console.log('[EXPORT] Executando varredura rápida dos 30 agentes de marca (timeout 35s)...');
    try {
      await Promise.race([
        runAllBrandAgents({ force: true, concurrency: 2 }),
        new Promise((resolve) => setTimeout(resolve, 35000)),
      ]);
    } catch (err) {
      console.warn('[EXPORT] Aviso na varredura ao vivo (seguindo com catálogo oficial):', err.message);
    }
  }

  const payload = buildVitrinePayload({ forceReload: true });

  if (payload.linkAudit?.invalidDropped > 0) {
    throw new Error(
      `Auditoria falhou: ${payload.linkAudit.invalidDropped} link(s) inválido(s) detectado(s).`
    );
  }

  // Garantia absoluta: nunca expor agentes internos no JSON público
  delete payload.brandAgents;

  // Coleta 100% do catálogo paginando em blocos de 100 (respeitando o teto interno de queryVitrineProducts)
  const allCatalogItems = [];
  let storeCounts = [];
  let categoryCounts = [];
  let offset = 0;
  let hasMore = true;
  while (hasMore) {
    const page = queryVitrineProducts({
      offset,
      limit: 100,
      sort: 'featured',
    });
    if (offset === 0) {
      storeCounts = page.storeCounts || [];
      categoryCounts = page.categoryCounts || [];
    }
    const batch = Array.isArray(page.items) ? page.items : [];
    if (batch.length === 0) break;
    allCatalogItems.push(...batch);
    offset += batch.length;
    hasMore = Boolean(page.hasMore);
  }

  // Compacta os campos do catálogo completo para carregamento instantâneo via CDN (Brotli/Gzip)
  const compactItems = allCatalogItems.map((it) => ({
    id: it.id,
    store: it.store,
    network: it.network,
    category: it.category,
    communityCategoryId: it.communityCategoryId || null,
    communityShortName: it.communityShortName || null,
    communityInviteUrl: it.communityInviteUrl || null,
    title: it.title,
    price: it.price,
    priceNum: it.priceNum,
    oldPrice: it.oldPrice || null,
    discountPercent: it.discountPercent || 0,
    couponCode: it.couponCode || null,
    isLive: Boolean(it.isLive),
    publishedAt: it.publishedAt || null,
    imageUrl: it.imageUrl,
    affiliateUrl: it.affiliateUrl,
  }));

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'vitrine.json'), JSON.stringify(payload), 'utf8');
  fs.writeFileSync(
    path.join(OUT_DIR, 'catalog.json'),
    JSON.stringify({
      updatedAt: payload.updatedAt,
      total: compactItems.length,
      storeCounts,
      categoryCounts,
      items: compactItems,
    }),
    'utf8'
  );

  const vitKb = (fs.statSync(path.join(OUT_DIR, 'vitrine.json')).size / 1024).toFixed(1);
  const catMb = (fs.statSync(path.join(OUT_DIR, 'catalog.json')).size / (1024 * 1024)).toFixed(2);
  console.log(
    `[EXPORT OK] vitrine.json (${vitKb} KB) + catalog.json (${catMb} MB, ${compactItems.length} produtos únicos, ${payload.linkAudit.validLinks} links validados, invalidDropped=${payload.linkAudit.invalidDropped})`
  );
}

main().catch((err) => {
  console.error('[EXPORT ERROR]', err.message);
  process.exit(1);
});
