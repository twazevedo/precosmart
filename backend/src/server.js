import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, initDB } from './db.js';
import { decorateAffiliateUrl } from './affiliateLinks.js';
import {
  clearVitrineCache,
  getVerifiedVitrinePayload,
  queryVitrineProducts,
  verifyAwinVitrineImages,
} from './vitrineService.js';
import {
  getBrandAgentsStatus,
  runAllBrandAgents,
  runSingleBrandAgent,
  startBrandAgentsFleet,
} from './brandAgents.js';
import {
  buildHelmetConfig,
  createAdminAuthMiddleware,
  createSiteGeoMiddleware,
  extraSecurityHeadersMiddleware,
  isSafeHttpUrl,
  scannerBlockerMiddleware,
} from './securityMiddleware.js';

initDB();

const app = express();
const PORT = process.env.PORT || 3001;

// 🛡️ Reverse Proxy Trust (Render.com / Cloudflare) e remoção de fingerprinting
app.set('trust proxy', 1);
app.disable('x-powered-by');

// 🛡️ Bloqueio imediato de sondas maliciosas (.env, .git, wp-admin, *.php, *.sql)
app.use(scannerBlockerMiddleware);

// 🛡️ Blindagem de Headers HTTP (CSP restritivo, Permissions-Policy, HSTS, X-Frame-Options)
app.use(helmet(buildHelmetConfig(process.env)));
app.use(extraSecurityHeadersMiddleware);
app.use(morgan('combined'));
app.use(compression());

// 🛡️ Bloqueio geográfico opcional para o site (ative SITE_ALLOWED_COUNTRIES=BR no Render/Cloudflare)
app.use(createSiteGeoMiddleware(process.env));

// 🛡️ Autenticação de Operações Administrativas (timing-safe + geo-guard + anti-força-bruta)
app.use('/api', createAdminAuthMiddleware(process.env));

// 🛡️ Rate Limiting Anti-DoS (com teto de memória contra flood de IPs falsos)
const requestCounts = new Map();
const MAX_TRACKED_RATE_IPS = 5000;
const rateCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, r] of requestCounts.entries()) {
    if (now > r.resetTime) requestCounts.delete(ip);
  }
}, 60 * 1000);
if (typeof rateCleanupTimer.unref === 'function') rateCleanupTimer.unref();

app.use((req, res, next) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxPerWindow = 120;

  if (requestCounts.size >= MAX_TRACKED_RATE_IPS && !requestCounts.has(ip)) {
    const oldestKey = requestCounts.keys().next().value;
    if (oldestKey) requestCounts.delete(oldestKey);
  }

  const record = requestCounts.get(ip) || { count: 0, resetTime: now + windowMs };
  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }
  record.count++;
  requestCounts.set(ip, record);

  if (record.count > maxPerWindow) {
    return res.status(429).json({ error: 'Limite de requisições excedido. Aguarde 1 minuto.' });
  }
  next();
});

const defaultCorsOrigins = [
  'https://precosmart.onrender.com',
  'https://precosmart-frontend.onrender.com',
  'https://precosmart-b8pg.onrender.com',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];
const envCorsOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
app.use(cors({ origin: [...new Set([...defaultCorsOrigins, ...envCorsOrigins])] }));
app.use(express.json({ limit: '1mb' }));

// 🛡️ Função Sanitizadora de Entradas do Usuário (Anti-XSS / Limite de Tamanho)
function cleanInput(str, max = 150) {
  if (typeof str !== 'string') return '';
  return str.trim().slice(0, max).replace(/[<>]/g, '');
}

// ==========================================
// PRODUTOS
// ==========================================
app.get('/api/products', (req, res) => {
  try {
    const { category, search, limit = 50, offset = 0 } = req.query;
    const safeLimit = Math.min(Math.max(1, parseInt(limit, 10) || 50), 100);
    const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
    let query = 'SELECT * FROM products WHERE 1=1';
    const params = [];

    if (category) {
      query += ' AND category = ?';
      params.push(cleanInput(category, 60));
    }
    if (search) {
      query += ' AND (name LIKE ? OR brand LIKE ? OR barcode LIKE ?)';
      const term = `%${cleanInput(search, 80)}%`;
      params.push(term, term, term);
    }

    query += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    params.push(safeLimit, safeOffset);
    const products = db.prepare(query).all(...params);
    res.json(products);
  } catch (error) {
    console.error('[DB ERROR /api/products GET]:', error.message);
    res.status(500).json({ error: 'Erro interno ao consultar produtos.' });
  }
});

app.post('/api/products', (req, res) => {
  try {
    const { name, category, brand, barcode, image_url } = req.body;
    const safeName = cleanInput(name, 120);
    const safeCategory = cleanInput(category, 60);

    if (!safeName || !safeCategory) {
      return res.status(400).json({ error: 'Nome e Categoria válidos são obrigatórios' });
    }

    const stmt = db.prepare(`
      INSERT INTO products (name, category, brand, barcode, image_url)
      VALUES (?, ?, ?, ?, ?)
    `);
    const result = stmt.run(
      safeName,
      safeCategory,
      cleanInput(brand, 60),
      cleanInput(barcode, 30),
      cleanInput(image_url, 300)
    );
    const newProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(newProduct);
  } catch (error) {
    console.error('[DB ERROR /api/products POST]:', error.message);
    res.status(500).json({ error: 'Erro interno ao cadastrar produto.' });
  }
});

app.delete('/api/products/:id', (req, res) => {
  try {
    const { id } = req.params;
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    res.status(204).send();
  } catch (error) {
    console.error('[DB ERROR /api/products DELETE]:', error.message);
    res.status(500).json({ error: 'Erro interno ao remover produto.' });
  }
});

// ==========================================
// LOJAS
// ==========================================
app.get('/api/stores', (req, res) => {
  try {
    const stores = db.prepare('SELECT * FROM stores ORDER BY name ASC').all();
    res.json(stores);
  } catch (error) {
    console.error('[DB ERROR /api/stores GET]:', error.message);
    res.status(500).json({ error: 'Erro interno ao consultar lojas.' });
  }
});

app.post('/api/stores', (req, res) => {
  try {
    const { name, type, website, color } = req.body;
    const safeName = cleanInput(name, 80);
    if (!safeName) {
      return res.status(400).json({ error: 'Nome da loja é obrigatório' });
    }
    const safeType = type === 'physical' ? 'physical' : 'online';
    const safeWebsite = website && isSafeHttpUrl(website) ? cleanInput(website, 240) : '';
    const safeColor = typeof color === 'string' && /^#[0-9a-f]{3,8}$/i.test(color.trim()) ? color.trim() : '#3B82F6';

    const stmt = db.prepare(`
      INSERT INTO stores (name, type, website, color)
      VALUES (?, ?, ?, ?)
    `);
    const result = stmt.run(safeName, safeType, safeWebsite, safeColor);
    const newStore = db.prepare('SELECT * FROM stores WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(newStore);
  } catch (error) {
    console.error('[DB ERROR /api/stores POST]:', error.message);
    res.status(500).json({ error: 'Erro interno ao cadastrar loja.' });
  }
});

app.delete('/api/stores/:id', (req, res) => {
  try {
    const { id } = req.params;
    db.prepare('DELETE FROM stores WHERE id = ?').run(id);
    res.status(204).send();
  } catch (error) {
    console.error('[DB ERROR /api/stores DELETE]:', error.message);
    res.status(500).json({ error: 'Erro interno ao remover loja.' });
  }
});

// decorateAffiliateUrl agora centralizado em ./affiliateLinks.js (suporta as 7 redes)

// ==========================================
// COTAÇÕES / PREÇOS
// ==========================================
app.get('/api/quotes', (req, res) => {
  try {
    const { productId, limit = 50 } = req.query;
    const safeLimit = Math.min(Math.max(1, parseInt(limit, 10) || 50), 100);
    let query = `
      SELECT q.*, p.name as product_name, s.name as store_name, s.color as store_color, s.type as store_type
      FROM price_quotes q
      JOIN products p ON q.product_id = p.id
      JOIN stores s ON q.store_id = s.id
    `;
    const params = [];
    if (productId) {
      query += ' WHERE q.product_id = ?';
      params.push(productId);
    }
    query += ' ORDER BY q.quoted_at DESC, q.id DESC LIMIT ?';
    params.push(safeLimit);

    const quotes = db.prepare(query).all(...params).map((q) => ({ ...q, url: decorateAffiliateUrl(q.url) }));
    res.json(quotes);
  } catch (error) {
    console.error('[DB ERROR /api/quotes GET]:', error.message);
    res.status(500).json({ error: 'Erro interno ao consultar cotações.' });
  }
});

app.post('/api/quotes', (req, res) => {
  try {
    const { product_id, store_id, price, url, in_stock } = req.body;
    if (!product_id || !store_id || price === undefined) {
      return res.status(400).json({ error: 'Produto, Loja e Preço são obrigatórios' });
    }

    const numPrice = parseFloat(price);
    if (isNaN(numPrice) || numPrice <= 0) {
      return res.status(400).json({ error: 'Preço inválido' });
    }
    const safeUrl = url && isSafeHttpUrl(url) ? cleanInput(url, 400) : '';

    const stmt = db.prepare(`
      INSERT INTO price_quotes (product_id, store_id, price, url, in_stock, quoted_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `);
    const result = stmt.run(product_id, store_id, numPrice, safeUrl, in_stock !== undefined ? (in_stock ? 1 : 0) : 1);
    
    const newQuote = db.prepare(`
      SELECT q.*, p.name as product_name, s.name as store_name, s.color as store_color
      FROM price_quotes q
      JOIN products p ON q.product_id = p.id
      JOIN stores s ON q.store_id = s.id
      WHERE q.id = ?
    `).get(result.lastInsertRowid);

    res.status(201).json(newQuote);
  } catch (error) {
    console.error('[DB ERROR /api/quotes POST]:', error.message);
    res.status(500).json({ error: 'Erro interno ao registrar cotação.' });
  }
});

// ==========================================
// COMPARAÇÃO GERAL DE PREÇOS
// ==========================================
app.get('/api/comparison', (req, res) => {
  try {
    const products = db.prepare('SELECT * FROM products ORDER BY name ASC').all();
    const stores = db.prepare('SELECT * FROM stores ORDER BY name ASC').all();

    // Buscar a cotação mais recente de cada produto para cada loja
    const latestQuotes = db.prepare(`
      SELECT q.*, s.name as store_name, s.color as store_color, s.type as store_type
      FROM price_quotes q
      JOIN stores s ON q.store_id = s.id
      WHERE q.id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY product_id, store_id ORDER BY quoted_at DESC, id DESC) as rn
          FROM price_quotes
        ) WHERE rn = 1
      )
    `).all().map((q) => ({ ...q, url: decorateAffiliateUrl(q.url) }));

    const comparisonList = products.map((product) => {
      const quotesForProduct = latestQuotes.filter((q) => q.product_id === product.id && q.in_stock === 1);
      
      if (quotesForProduct.length === 0) {
        return {
          product,
          hasQuotes: false,
          quotes: [],
          lowestPrice: null,
          highestPrice: null,
          averagePrice: null,
          cheapestStore: null,
          potentialSavings: 0,
          savingsPercentage: 0
        };
      }

      quotesForProduct.sort((a, b) => a.price - b.price);
      const lowest = quotesForProduct[0];
      const highest = quotesForProduct[quotesForProduct.length - 1];
      const sum = quotesForProduct.reduce((acc, curr) => acc + curr.price, 0);
      const avg = sum / quotesForProduct.length;
      const savings = highest.price - lowest.price;
      const savingsPct = highest.price > 0 ? (savings / highest.price) * 100 : 0;

      return {
        product,
        hasQuotes: true,
        quotes: quotesForProduct,
        lowestPrice: lowest.price,
        highestPrice: highest.price,
        averagePrice: Number(avg.toFixed(2)),
        cheapestStore: {
          id: lowest.store_id,
          name: lowest.store_name,
          color: lowest.store_color,
          type: lowest.store_type,
          url: lowest.url,
          quoted_at: lowest.quoted_at
        },
        potentialSavings: Number(savings.toFixed(2)),
        savingsPercentage: Number(savingsPct.toFixed(1))
      };
    });

    res.json({ products: comparisonList, stores });
  } catch (error) {
    console.error('[DB ERROR /api/comparison]:', error.message);
    res.status(500).json({ error: 'Erro interno ao gerar comparação.' });
  }
});

// ==========================================
// HISTÓRICO DE PREÇOS POR PRODUTO
// ==========================================
app.get('/api/products/:id/history', (req, res) => {
  try {
    const { id } = req.params;
    const history = db.prepare(`
      SELECT q.id, q.price, q.quoted_at, s.name as store_name, s.color as store_color
      FROM price_quotes q
      JOIN stores s ON q.store_id = s.id
      WHERE q.product_id = ?
      ORDER BY q.quoted_at ASC
    `).all(id);

    res.json(history);
  } catch (error) {
    console.error('[DB ERROR /api/products/:id/history]:', error.message);
    res.status(500).json({ error: 'Erro interno ao consultar histórico.' });
  }
});

// ==========================================
// OTIMIZADOR DE CESTA DE COMPRAS
// ==========================================
app.post('/api/basket/optimize', (req, res) => {
  try {
    const { items } = req.body; // Array de { productId, quantity }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Nenhum item informado para a cesta' });
    }

    const stores = db.prepare('SELECT * FROM stores').all();
    const storeTotals = {};
    const storeItemCoverage = {};

    stores.forEach((s) => {
      storeTotals[s.id] = { store: s, total: 0, availableItems: 0, missingItems: [] };
    });

    const optimalSplit = {
      items: [],
      total: 0
    };

    let totalBestPossible = 0;

    for (const item of items) {
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.productId);
      if (!product) continue;

      const qty = Math.max(1, parseInt(item.quantity || 1, 10));

      // Pegar a cotação mais recente em estoque para cada loja
      const quotes = db.prepare(`
        SELECT q.*, s.name as store_name, s.color as store_color
        FROM price_quotes q
        JOIN stores s ON q.store_id = s.id
        WHERE q.product_id = ? AND q.in_stock = 1
        ORDER BY q.quoted_at DESC
      `).all(item.productId);

      // Agrupar por store pegando apenas a mais recente
      const storeLatestQuote = new Map();
      quotes.forEach((q) => {
        if (!storeLatestQuote.has(q.store_id)) {
          storeLatestQuote.set(q.store_id, q);
        }
      });

      let cheapestQuote = null;

      // Calcular para cada loja
      stores.forEach((s) => {
        const quote = storeLatestQuote.get(s.id);
        if (quote) {
          storeTotals[s.id].total += quote.price * qty;
          storeTotals[s.id].availableItems += 1;
        } else {
          storeTotals[s.id].missingItems.push(product.name);
        }
      });

      // Menor preço absoluto para a divisão ótima
      const availableQuotes = Array.from(storeLatestQuote.values()).sort((a, b) => a.price - b.price);
      if (availableQuotes.length > 0) {
        cheapestQuote = availableQuotes[0];
        const itemTotal = cheapestQuote.price * qty;
        totalBestPossible += itemTotal;

        optimalSplit.items.push({
          product,
          quantity: qty,
          unitPrice: cheapestQuote.price,
          totalPrice: Number(itemTotal.toFixed(2)),
          store: {
            id: cheapestQuote.store_id,
            name: cheapestQuote.store_name,
            color: cheapestQuote.store_color
          }
        });
      }
    }

    optimalSplit.total = Number(totalBestPossible.toFixed(2));

    // Filtrar e ordenar lojas que possuem todos ou mais itens
    const storeRanking = Object.values(storeTotals)
      .map((st) => ({
        ...st,
        total: Number(st.total.toFixed(2)),
        isComplete: st.missingItems.length === 0
      }))
      .sort((a, b) => {
        if (a.isComplete && !b.isComplete) return -1;
        if (!a.isComplete && b.isComplete) return 1;
        return a.total - b.total;
      });

    const bestSingleStore = storeRanking.find((s) => s.isComplete) || storeRanking[0] || null;
    const splitSavings = bestSingleStore && bestSingleStore.total > 0
      ? Number((bestSingleStore.total - optimalSplit.total).toFixed(2))
      : 0;

    res.json({
      optimalSplit,
      bestSingleStore,
      storeRanking,
      splitSavings
    });
  } catch (error) {
    console.error('[ERROR /api/basket/optimize]:', error.message);
    res.status(500).json({ error: 'Erro interno ao otimizar cesta.' });
  }
});

// ==========================================
// ESTATÍSTICAS GERAIS & HEALTH CHECK
// ==========================================
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'precosmart-backend' });
});

app.get('/api/stats', (req, res) => {
  try {
    const productsCount = db.prepare('SELECT COUNT(*) as count FROM products').get().count;
    const storesCount = db.prepare('SELECT COUNT(*) as count FROM stores').get().count;
    const quotesCount = db.prepare('SELECT COUNT(*) as count FROM price_quotes').get().count;

    const categories = db.prepare('SELECT DISTINCT category FROM products').all().map((c) => c.category);

    res.json({
      totalProducts: productsCount,
      totalStores: storesCount,
      totalQuotes: quotesCount,
      categories
    });
  } catch (error) {
    console.error('[DB ERROR /api/stats]:', error.message);
    res.status(500).json({ error: 'Erro interno ao consultar estatísticas.' });
  }
});

// ==========================================
// VITRINE PÚBLICA ("LINK NA BIO") — 7 REDES COM AUDITORIA 100%
// ==========================================
const __serverFilename = fileURLToPath(import.meta.url);
const __serverDirname = path.dirname(__serverFilename);

app.get('/api/vitrine', async (req, res) => {
  try {
    const forceReload = req.query.refresh === '1' && process.env.NODE_ENV !== 'production';
    const payload = await getVerifiedVitrinePayload({ forceReload });
    res.json(payload);
  } catch (error) {
    console.error('[ERROR /api/vitrine]:', error.message);
    res.status(500).json({ error: 'Erro interno ao carregar vitrine.' });
  }
});

app.get('/api/vitrine/products', async (req, res) => {
  try {
    await getVerifiedVitrinePayload();
    const data = queryVitrineProducts({
      store: req.query.store,
      category: req.query.category,
      q: req.query.q,
      sort: req.query.sort,
      offset: req.query.offset,
      limit: req.query.limit,
    });
    res.json(data);
  } catch (error) {
    console.error('[ERROR /api/vitrine/products]:', error.message);
    res.status(500).json({ error: 'Erro interno ao consultar produtos da vitrine.' });
  }
});

app.get('/api/vitrine/agents', async (req, res) => {
  try {
    const payload = await getVerifiedVitrinePayload();
    const storeMap = new Map(
      (payload.catalogMeta?.stores || []).map((s) => [s.name, s.count])
    );
    res.json(getBrandAgentsStatus({ storeCountsMap: storeMap }));
  } catch (error) {
    console.error('[ERROR /api/vitrine/agents]:', error.message);
    res.status(500).json({ error: 'Erro interno ao consultar agentes.' });
  }
});

app.post('/api/vitrine/agents/:brandId/run', async (req, res) => {
  try {
    const out = await runSingleBrandAgent(req.params.brandId, {
      force: false,
      onUpdated: () => clearVitrineCache(),
    });
    if (!out.ok) return res.status(404).json(out);
    const payload = await getVerifiedVitrinePayload();
    res.json({
      ...out,
      totalProducts: payload.catalogMeta?.totalProducts || 0,
      liveDealsCount: payload.liveDeals?.totalProducts || 0,
      updatedAt: payload.updatedAt,
    });
  } catch (error) {
    console.error('[ERROR /api/vitrine/agents/:brandId/run]:', error.message);
    res.status(500).json({ error: 'Erro interno ao acionar agente.' });
  }
});

app.post('/api/vitrine/refresh', async (req, res) => {
  try {
    const sweep = await runAllBrandAgents({
      force: false,
      onUpdated: () => clearVitrineCache(),
    });
    const payload = await getVerifiedVitrinePayload();
    res.json({
      ok: true,
      sweep,
      updatedAt: payload.updatedAt,
      freshness: payload.freshness,
      totalProducts: payload.catalogMeta?.totalProducts || 0,
      liveDealsCount: payload.liveDeals?.totalProducts || 0,
    });
  } catch (error) {
    console.error('[ERROR /api/vitrine/refresh]:', error.message);
    res.status(500).json({ error: 'Erro interno ao atualizar vitrine.' });
  }
});

app.get('/api/vitrine/audit', async (req, res) => {
  try {
    const payload = await getVerifiedVitrinePayload();
    res.json({
      ok: payload.linkAudit.invalidDropped === 0,
      updatedAt: payload.updatedAt,
      linkAudit: payload.linkAudit,
      imageAudit: payload.imageAudit,
      freshness: payload.freshness,
      catalogMeta: {
        totalProducts: payload.catalogMeta?.totalProducts || 0,
        totalTerabyte: payload.catalogMeta?.totalTerabyte || 0,
        totalAwin: payload.catalogMeta?.totalAwin || 0,
        totalLive: payload.catalogMeta?.totalLive || 0,
        storesCount: payload.catalogMeta?.stores?.length || 0,
      },
      counts: {
        partnerStores: payload.partnerStores.length,
        terabyte: payload.terabyte.totalProducts,
        awinDeals: payload.awinDeals.totalProducts,
        liveDeals: payload.liveDeals?.totalProducts || 0,
        fullCatalog: payload.catalogMeta?.totalProducts || 0,
        coupons: payload.coupons.totalCoupons,
        shopeeCategories: payload.shopeeCategories.totalCategories,
      },
    });
  } catch (error) {
    console.error('[ERROR /api/vitrine/audit]:', error.message);
    res.status(500).json({ error: 'Erro interno ao executar auditoria.' });
  }
});

// ==========================================
// SERVIR FRONTEND REACT ESTÁTICO (SPA)
// ==========================================
const frontendDist = path.join(__serverDirname, '..', '..', 'frontend', 'dist');

app.use(express.static(frontendDist));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  res.sendFile(path.join(frontendDist, 'index.html'));
});

app.use((err, req, res, next) => { 
  console.error('Unhandled error:', err.message); 
  res.status(500).json({ error: 'Erro interno do servidor.' }); 
});

app.listen(PORT, () => {
  console.log(`PreçoSmart Online rodando na porta ${PORT}`);
  verifyAwinVitrineImages().catch((err) => {
    console.warn('Falha no warm-up de verificação de imagens AWIN:', err.message);
  });
  const liveIntervalMs = Math.max(
    5 * 60 * 1000,
    (parseInt(process.env.VITRINE_LIVE_INTERVAL_MINUTES || '12', 10) || 12) * 60 * 1000
  );
  startBrandAgentsFleet({
    intervalMs: liveIntervalMs,
    initialDelayMs: 20 * 1000,
    onUpdated: () => clearVitrineCache(),
  });
  // Revalidação periódica de saúde de imagens AWIN (a cada 60 min)
  const imgTimer = setInterval(() => {
    verifyAwinVitrineImages().catch(() => null);
  }, 60 * 60 * 1000);
  if (typeof imgTimer.unref === 'function') imgTimer.unref();
});

