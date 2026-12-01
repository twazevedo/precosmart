/**
 * @file db.js — Camada de Persistência Unificada PreçoSmart
 * Suporta MongoDB nativo (conexão singleton reutilizada pelo bot) com fallback
 * automático e escrita atômica para arquivo JSON local.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');
const { writeJsonAtomicSync, readJsonSafeSync } = require('./atomicFile');

let mongoClient = null;
let mongoDb = null;
let isMongoActive = false;

async function initDatabase() {
  const uri = process.env.MONGO_URI;
  if (!uri) return false;
  if (mongoClient && isMongoActive) return true;

  try {
    mongoClient = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
      maxPoolSize: 10,
      minPoolSize: 2,
      maxIdleTimeMS: 30000
    });
    await mongoClient.connect();
    mongoDb = mongoClient.db(process.env.MONGO_DB_NAME || 'precosmart');
    isMongoActive = true;

    mongoClient.on('close', () => { isMongoActive = false; });
    mongoClient.on('error', (err) => {
      isMongoActive = false;
      console.error('[DB] Erro na conexão MongoDB:', err.message);
    });
    return true;
  } catch (err) {
    isMongoActive = false;
    console.warn('[DB] MongoDB não conectado, operando em modo local resiliente:', err.message);
    return false;
  }
}

function getMongoClient() {
  return mongoClient;
}

function getMongoDb() {
  return isMongoActive ? mongoDb : null;
}

function isMongoConnected() {
  return Boolean(isMongoActive && mongoDb);
}

async function closeDatabase() {
  isMongoActive = false;
  mongoDb = null;
  if (mongoClient) {
    try { await mongoClient.close(); } catch (_) {}
    mongoClient = null;
  }
}

function createStore(name) {
  const safeName = String(name).replace(/[^a-zA-Z0-9_-]/g, '');
  const filePath = path.join(__dirname, safeName + '.json');
  let localCache = null;

  function loadLocal() {
    if (!fs.existsSync(filePath)) return null;
    const parsed = readJsonSafeSync(filePath, null);
    if (parsed === null) {
      console.warn(`[DB] Falha ao ler/parsear arquivo local ${safeName}.json; usando fallback.`);
    }
    return parsed;
  }

  function saveLocal(data) {
    try {
      writeJsonAtomicSync(filePath, data, 2);
    } catch (e) {
      console.error(`[DB] Erro ao salvar atomicamente ${safeName}.json:`, e.message);
    }
  }

  return {
    async get(id, defaultVal = null) {
      if (isMongoActive && mongoDb) {
        try {
          const doc = await mongoDb.collection(safeName).findOne({ _id: String(id) });
          if (doc && 'value' in doc) return doc.value;
        } catch (e) {
          console.warn(`[DB] Falha ao ler ${safeName}.${id} no MongoDB:`, e.message);
        }
      }
      if (localCache === null) localCache = loadLocal() || {};
      if (localCache && typeof localCache === 'object' && !Array.isArray(localCache) && Object.prototype.hasOwnProperty.call(localCache, id)) {
        return localCache[id];
      }
      return defaultVal;
    },

    async set(id, val) {
      if (localCache === null) localCache = loadLocal() || {};
      if (localCache && typeof localCache === 'object' && !Array.isArray(localCache)) {
        localCache[id] = val;
      } else {
        localCache = { [id]: val };
      }
      saveLocal(localCache);

      if (isMongoActive && mongoDb) {
        try {
          await mongoDb.collection(safeName).updateOne(
            { _id: String(id) },
            { $set: { value: val, updatedAt: new Date() } },
            { upsert: true }
          );
        } catch (e) {
          console.warn(`[DB] Falha ao gravar ${safeName}.${id} no MongoDB:`, e.message);
        }
      }
    },

    getLocalSync(defaultVal = null) {
      if (localCache === null) {
        localCache = loadLocal();
      }
      return localCache !== null ? localCache : defaultVal;
    },

    saveLocalSync(val) {
      localCache = val;
      saveLocal(val);
      if (isMongoActive && mongoDb) {
        mongoDb.collection(safeName).updateOne(
          { _id: 'main' },
          { $set: { value: val, updatedAt: new Date() } },
          { upsert: true }
        ).catch((e) => {
          console.warn(`[DB] Falha ao sincronizar ${safeName}.main no MongoDB:`, e.message);
        });
      }
    }
  };
}

module.exports = {
  initDatabase,
  getMongoClient,
  getMongoDb,
  isMongoConnected,
  closeDatabase,
  createStore
};
