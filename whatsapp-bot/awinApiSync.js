/**
 * @file awinApiSync.js — Sincronizador Resiliente da API da AWIN
 * @description Conecta na API REST da AWIN com:
 *  - Retry automático com backoff para HTTP 429 (Retry-After) e falhas transitórias 5xx;
 *  - Detecção explícita de token inválido (HTTP 401/403) com circuit-breaker;
 *  - Paginação completa na API de promoções;
 *  - Expurgo automático de cupons vencidos;
 *  - Proteção contra sobrescrita destrutiva do JSON de 25MB (aborta se leitura falhar);
 *  - Escrita atômica assíncrona + recarga em memória do awinCatalog sem reiniciar o bot.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const { upgradeToHdImage } = require('./mirror');
const { writeJsonAtomic } = require('./atomicFile');

const DATA_PATH = path.join(__dirname, 'awinDealsData.json');
let syncInFlight = false;
let authFailedUntil = 0;

function sleep(ms) {
  return new Promise((r) => {
    const t = setTimeout(r, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

function parseExpirationDate(str) {
  if (!str) return null;
  const m = String(str).match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2}))?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 23), +(m[5] || 59), +(m[6] || 59));
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Requisição HTTPS para a API da AWIN com retry/backoff para HTTP 429 e erros transitórios 5xx.
 */
async function fetchAwinApi(endpoint, token, method = 'GET', body = null, maxRetries = 3) {
  const postData = body ? JSON.stringify(body) : null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const resObj = await new Promise((resolve, reject) => {
      const options = {
        hostname: 'api.awin.com',
        path: endpoint,
        method,
        headers: {
          'Authorization': `Bearer ${token.trim()}`,
          'Accept': 'application/json',
          'User-Agent': 'PrecoSmart-Bot/3.0'
        },
        timeout: 15000
      };

      if (postData) {
        options.headers['Content-Type'] = 'application/json';
        options.headers['Content-Length'] = Buffer.byteLength(postData);
      }

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, data }));
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout ao conectar na API da AWIN'));
      });
      if (postData) req.write(postData);
      req.end();
    }).catch((err) => ({ networkError: err }));

    if (resObj.networkError) {
      if (attempt < maxRetries) {
        await sleep(1500 * attempt);
        continue;
      }
      throw resObj.networkError;
    }

    const { statusCode, headers, data } = resObj;

    if (statusCode === 401 || statusCode === 403) {
      authFailedUntil = Date.now() + 60 * 60 * 1000;
      const err = new Error(`Token AWIN inválido ou sem permissão (HTTP ${statusCode})`);
      err.statusCode = statusCode;
      throw err;
    }

    if (statusCode === 429 || (statusCode >= 500 && statusCode < 600)) {
      if (attempt < maxRetries) {
        const retrySec = parseInt(headers?.['retry-after'] || String(3 * attempt), 10) || (3 * attempt);
        const waitMs = Math.min(retrySec, 30) * 1000;
        console.warn(`[AWIN-API] HTTP ${statusCode} em ${endpoint} (tentativa ${attempt}/${maxRetries}). Aguardando ${Math.round(waitMs / 1000)}s...`);
        await sleep(waitMs);
        continue;
      }
      throw new Error(`Erro API Awin (HTTP ${statusCode}) após ${maxRetries} tentativas: ${String(data || '').slice(0, 200)}`);
    }

    if (statusCode >= 200 && statusCode < 300) {
      if (!data || !data.trim()) return {};
      try {
        return JSON.parse(data);
      } catch (e) {
        throw new Error(`Falha ao parsear JSON da AWIN: ${e.message}`);
      }
    }

    throw new Error(`Erro API Awin (HTTP ${statusCode}): ${String(data || '').slice(0, 200)}`);
  }
}

async function checkProgramApprovals(token, publisherId) {
  try {
    const res = await fetchAwinApi(`/publishers/${publisherId}/programmes?relationship=joined`, token);
    const joinedList = Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);

    for (const prog of joinedList) {
      const id = Number(prog.id);
      if (id === 79926 && process.env.ADIDAS_APPROVED !== 'true') {
        process.env.ADIDAS_APPROVED = 'true';
        console.log('[AWIN-API] 🎉 adidas BR APROVADA na Awin! Links comissionados ativados.');
      }
      if (id === 112756 && process.env.LACOSTE_APPROVED !== 'true') {
        process.env.LACOSTE_APPROVED = 'true';
        console.log('[AWIN-API] 🎉 Lacoste BR APROVADA na Awin! Links comissionados ativados.');
      }
    }
    return joinedList;
  } catch (err) {
    console.warn('[AWIN-API] Aviso ao verificar aprovação de programas:', err.message);
    return [];
  }
}

/**
 * Sincroniza cupons e promoções ativas via API oficial da AWIN (com paginação + expurgo de vencidos).
 */
async function syncAwinPromotions() {
  if (syncInFlight) {
    return { ok: false, reason: 'Sincronização AWIN já está em andamento' };
  }
  const token = process.env.AWIN_API_TOKEN || '';
  const publisherId = process.env.AFFILIATE_AWIN || '3077915';

  if (!token || !token.trim()) {
    console.log('[AWIN-API] AWIN_API_TOKEN não configurado. Mantendo catálogo local offline.');
    return { ok: false, reason: 'Token não configurado' };
  }

  if (Date.now() < authFailedUntil) {
    return { ok: false, reason: 'Circuit-breaker de autenticação AWIN ativo (verifique AWIN_API_TOKEN)' };
  }

  syncInFlight = true;
  console.log(`[AWIN-API] Conectando à API da AWIN para o Publisher ID ${publisherId}...`);

  try {
    await checkProgramApprovals(token, publisherId);

    // Busca com paginação (até 5 páginas de 200 itens = 1.000 promoções ativas)
    const apiVouchers = [];
    for (let page = 1; page <= 5; page++) {
      const res = await fetchAwinApi(`/publisher/${publisherId}/promotions`, token, 'POST', {
        filters: { membership: 'joined', status: 'active' },
        pagination: { page, pageSize: 200 }
      });
      const batch = Array.isArray(res?.data) ? res.data : [];
      apiVouchers.push(...batch);
      if (batch.length < 200) break;
      await sleep(1000);
    }

    console.log(`[AWIN-API] Recebidas ${apiVouchers.length} promoções/cupons ativos da AWIN.`);

    // Carrega o JSON existente com proteção estrita (NUNCA sobrescreve se o arquivo existir mas falhar o parse)
    let currentData = { vouchers: [], products: [] };
    if (fs.existsSync(DATA_PATH)) {
      try {
        currentData = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
      } catch (readErr) {
        throw new Error(`Leitura de awinDealsData.json falhou (${readErr.message}). Escrita abortada para proteger o catálogo.`);
      }
    }
    if (!Array.isArray(currentData.vouchers)) currentData.vouchers = [];

    // Expurga cupons vencidos para manter o catálogo limpo e leve
    const now = Date.now();
    const beforePurge = currentData.vouchers.length;
    currentData.vouchers = currentData.vouchers.filter((v) => {
      if (!v) return false;
      const ends = parseExpirationDate(v.ends);
      return !ends || ends.getTime() >= now;
    });
    const purgedCount = beforePurge - currentData.vouchers.length;

    let addedCount = 0;
    const existingIds = new Set(currentData.vouchers.map((v) => String(v.id)));

    for (const item of apiVouchers) {
      const id = String(item.promotionId || item.id || '');
      if (!id || existingIds.has(id)) continue;

      const ends = parseExpirationDate(item.endDate);
      if (ends && ends.getTime() < now) continue;

      const advertiserName = item.advertiser?.name || item.advertiserName || 'Loja Parceira';
      const advertiserId = String(item.advertiser?.id || item.advertiserId || '');
      const couponCode = item.voucher?.code || item.code || '';
      const trackingLink = item.urlTracking || item.url || '';

      currentData.vouchers.unshift({
        id,
        advertiser: advertiserName,
        advertiserId,
        type: item.type || (couponCode ? 'voucher' : 'promotion'),
        code: couponCode,
        description: item.description || item.title || '',
        starts: item.startDate || '',
        ends: item.endDate || '',
        categories: Array.isArray(item.categories) ? item.categories.map((c) => c.name).join(', ') : '',
        deeplinkTracking: trackingLink,
        deeplink: item.url || trackingLink,
        title: item.title || `${couponCode ? 'Cupom ' + couponCode : 'Promoção'} | ${advertiserName}`,
        imageUrl: upgradeToHdImage(item.imageUrl) || null
      });

      existingIds.add(id);
      addedCount++;
    }

    if (addedCount > 0 || purgedCount > 0) {
      await writeJsonAtomic(DATA_PATH, currentData, 2);
      console.log(`[AWIN-API] ✅ Catálogo atualizado atomicamente: +${addedCount} novos, -${purgedCount} vencidos removidos (${currentData.vouchers.length} ativos).`);

      // Hot-reload seguro em memória do awinCatalog
      try {
        const awinCatalog = require('./awinCatalog');
        if (typeof awinCatalog.reloadCatalog === 'function') {
          awinCatalog.reloadCatalog();
        }
      } catch (_) {}
    } else {
      console.log('[AWIN-API] Todos os cupons da API já estavam atualizados no catálogo local.');
    }

    return { ok: true, updated: addedCount, purged: purgedCount, total: currentData.vouchers.length };
  } catch (err) {
    console.error(`[AWIN-API] Erro ao sincronizar com API da Awin: ${err.message}`);
    return { ok: false, error: err.message };
  } finally {
    syncInFlight = false;
  }
}

module.exports = {
  syncAwinPromotions,
  fetchAwinApi,
  checkProgramApprovals,
  parseExpirationDate
};
