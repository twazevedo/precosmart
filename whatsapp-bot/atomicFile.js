/**
 * @file atomicFile.js — Escrita Atômica Segura de Arquivos JSON
 * @description Grava em arquivo temporário e renomeia atomicamente para evitar
 * corrupção de dados em caso de queda de energia, crash ou kill abrupto no Windows/Linux.
 */
'use strict';

const fs = require('fs');
const path = require('path');

function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeJsonAtomicSync(filePath, data, spaces = 2) {
  ensureDir(filePath);
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const serialized = JSON.stringify(data, null, spaces);
  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (renameErr) {
      // No Windows, renameSync pode falhar se o destino estiver sendo lido; fallback seguro com copy + unlink
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY' || renameErr.code === 'EEXIST')) {
        fs.copyFileSync(tmpPath, filePath);
        try { fs.unlinkSync(tmpPath); } catch (_) {}
      } else {
        throw renameErr;
      }
    }
    return true;
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
    throw err;
  }
}

async function writeJsonAtomic(filePath, data, spaces = 2) {
  ensureDir(filePath);
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
  const serialized = JSON.stringify(data, null, spaces);
  try {
    await fs.promises.writeFile(tmpPath, serialized, 'utf8');
    try {
      await fs.promises.rename(tmpPath, filePath);
    } catch (renameErr) {
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY' || renameErr.code === 'EEXIST')) {
        await fs.promises.copyFile(tmpPath, filePath);
        try { await fs.promises.unlink(tmpPath); } catch (_) {}
      } else {
        throw renameErr;
      }
    }
    return true;
  } catch (err) {
    try { await fs.promises.unlink(tmpPath); } catch (_) {}
    throw err;
  }
}

function readJsonSafeSync(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    console.warn(`[ATOMIC-FILE] Falha ao ler JSON (${path.basename(filePath)}): ${err.message}`);
    return fallback;
  }
}

module.exports = {
  writeJsonAtomicSync,
  writeJsonAtomic,
  readJsonSafeSync
};
