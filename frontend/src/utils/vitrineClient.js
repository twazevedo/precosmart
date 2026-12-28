/**
 * @file vitrineClient.js — Cliente híbrido (API Express local + Fallback Estático Cloudflare Pages)
 * @description Tenta consumir `/api/vitrine` quando há backend ativo; em hospedagem estática
 * (Cloudflare Pages), alterna automaticamente para `/data/vitrine.json` e `/data/catalog.json`
 * com busca, filtros, ordenação e paginação instantâneos em memória sobre todos os ~11.300+ produtos.
 */

let staticModeDetected = false;
let staticCatalogCache = null;
let staticCatalogPromise = null;

function normalizeSearch(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

async function fetchJsonSafe(url, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = String(res.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    throw new Error('non_json_response');
  }
  return res.json();
}

async function loadStaticCatalog(signal) {
  if (staticCatalogCache) return staticCatalogCache;
  if (!staticCatalogPromise) {
    staticCatalogPromise = fetchJsonSafe('/data/catalog.json', signal)
      .then((data) => {
        staticCatalogCache = data;
        return data;
      })
      .finally(() => {
        staticCatalogPromise = null;
      });
  }
  return staticCatalogPromise;
}

export async function fetchVitrinePayload(signal) {
  if (!staticModeDetected) {
    try {
      return await fetchJsonSafe('/api/vitrine', signal);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      staticModeDetected = true;
    }
  }
  return fetchJsonSafe('/data/vitrine.json', signal);
}

export async function fetchCatalogPage({
  store = 'Todas',
  category = 'Todas',
  q = '',
  sort = 'featured',
  offset = 0,
  limit = 16,
  signal,
} = {}) {
  if (!staticModeDetected) {
    try {
      const params = new URLSearchParams({
        store,
        category,
        q,
        sort,
        offset: String(offset),
        limit: String(limit),
      });
      return await fetchJsonSafe(`/api/vitrine/products?${params.toString()}`, signal);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      staticModeDetected = true;
    }
  }

  const catalog = await loadStaticCatalog(signal);
  const allItems = Array.isArray(catalog?.items) ? catalog.items : [];
  const normQ = normalizeSearch(q);

  let filtered = allItems;
  if (normQ) {
    const terms = normQ.split(/\s+/).filter(Boolean);
    filtered = filtered.filter((it) => {
      const hay = normalizeSearch(`${it.title} ${it.store} ${it.category} ${it.couponCode || ''}`);
      return terms.every((t) => hay.includes(t));
    });
  }

  // Recalcula contadores dinâmicos por loja e categoria conforme os filtros
  const storeCountMap = new Map();
  for (const it of filtered) {
    storeCountMap.set(it.store, (storeCountMap.get(it.store) || 0) + 1);
  }
  const dynamicStoreCounts = normQ
    ? Array.from(storeCountMap.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => ({ name, count }))
    : (catalog?.storeCounts || []);

  if (store && store !== 'Todas') {
    filtered = filtered.filter((it) => it.store === store);
  }

  const catCountMap = new Map();
  for (const it of filtered) {
    catCountMap.set(it.category, (catCountMap.get(it.category) || 0) + 1);
  }
  const baseCats = Array.isArray(catalog?.categoryCounts) ? catalog.categoryCounts : [];
  const dynamicCategoryCounts =
    (store && store !== 'Todas') || normQ
      ? baseCats
          .map((c) => ({ ...c, count: catCountMap.get(c.name) || 0 }))
          .filter((c) => c.count > 0 || c.name === category)
      : baseCats;

  if (category && category !== 'Todas') {
    filtered = filtered.filter((it) => it.category === category);
  }

  const sorted = [...filtered];
  if (sort === 'recent') {
    sorted.sort((a, b) => {
      if (Boolean(b.isLive) !== Boolean(a.isLive)) return b.isLive ? 1 : -1;
      const ta = Date.parse(a.publishedAt || '') || 0;
      const tb = Date.parse(b.publishedAt || '') || 0;
      if (tb !== ta) return tb - ta;
      return (b.discountPercent || 0) - (a.discountPercent || 0);
    });
  } else if (sort === 'discount') {
    sorted.sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));
  } else if (sort === 'price_asc') {
    sorted.sort((a, b) => (a.priceNum || 999999) - (b.priceNum || 999999));
  } else if (sort === 'price_desc') {
    sorted.sort((a, b) => (b.priceNum || 0) - (a.priceNum || 0));
  }

  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 16));
  const slice = sorted.slice(safeOffset, safeOffset + safeLimit);

  return {
    total: sorted.length,
    offset: safeOffset,
    limit: safeLimit,
    hasMore: safeOffset + slice.length < sorted.length,
    storeCounts: dynamicStoreCounts,
    categoryCounts: dynamicCategoryCounts,
    items: slice,
  };
}
