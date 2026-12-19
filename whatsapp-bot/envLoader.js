/**
 * @file envLoader.js — Carregador de variáveis de ambiente com defaults não-sensíveis
 * Segredos e chaves de API NUNCA ficam hardcoded aqui; devem vir exclusivamente do `.env` ou ambiente.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  PORT: '3002',
  WA_GROUP_NAME: 'PreçoSmart | Ofertas & Achadinhos 🔥',
  WA_GROUP_INVITE_CODE: 'Lo3ONNfAXVh5cEe2Pg6gM7',
  WA_GROUP_JID: '120363428098199018@g.us',
  OWNER_NUMBER: '',
  AFFILIATE_AMAZON: 'precosmartapp-20',
  AFFILIATE_ML: 'azs5603820',
  AFFILIATE_ML_TOOL: '12773754',
  AFFILIATE_SHOPEE: '18361251220',
  AFFILIATE_MAGALU: 'precosmartvip',
  AFFILIATE_AWIN: '3077915',
  AFFILIATE_BOTICARIO: '27065696',
  AFFILIATE_TERABYTE: '2043261',
  AFFILIATE_TERABYTE_TAG: 'precosterabyte',
  // ⚠️ SEGREDOS: defina APENAS nas variáveis de ambiente (.env ou painel de hospedagem)
  AWIN_API_TOKEN: '',
  AWIN_FEED_API_KEY: '',
  SHOPEE_APP_ID: '',
  SHOPEE_SECRET: '',
  ML_APP_ID: '',
  ML_SECRET_KEY: '',
  ENABLE_AUTO_GIT_SYNC: 'false',
  ENABLE_NIGHT_MODE: 'false',
  NIGHT_MODE_START: '23:30',
  NIGHT_MODE_END: '07:30',
  ANTI_FLOOD_MIN_SECONDS: '75',
  ANTI_FLOOD_MAX_SECONDS: '145',
  MAX_MESSAGES_PER_HOUR: '24',
  DEDUP_TTL_HOURS: '24',
  WA_IMAGE_SIZE: '800',
  WA_IMAGE_PADDING: '32',
  WA_IMAGE_QUALITY: '86',
  WA_IMAGE_BADGE: 'true',
  AFFILIATE_PICHAU: '',
  TELEGRAM_BOT_TOKEN: '',
  TELEGRAM_CHANNEL_ID: '',
  ENABLE_DAILY_CONTENT_CRON: 'false',
  AWIN_MID_NIKE: '17652',
  AWIN_MID_OLYMPIKUS: '17698',
  AWIN_MID_KABUM: '17729',
  AWIN_MID_UNDER_ARMOUR: '18864',
  AWIN_MID_LEGO: '30511',
  AWIN_MID_LG: '33061',
  AWIN_MID_SHARK_NINJA: '106763',
  AWIN_MID_HOPE: '107039',
  AWIN_MID_CLOVIS: '107702',
  AWIN_MID_LACOSTE: '112756',
  AWIN_MID_ALIEXPRESS: '18879',
  AWIN_MID_CEA: '17648',
  LACOSTE_APPROVED: 'true',
  UNDER_ARMOUR_APPROVED: 'true',
  LEGO_APPROVED: 'true',
  LG_APPROVED: 'true',
  SHARKNINJA_APPROVED: 'true',
  HOPE_APPROVED: 'true',
  ALIEXPRESS_APPROVED: 'true',
  CEA_APPROVED: 'true'
};

const envPath = path.join(__dirname, '.env');

if (!fs.existsSync(envPath) && !process.env.RENDER && process.env.NODE_ENV !== 'production') {
  console.warn('[ALERTA] Arquivo .env não encontrado. Crie um manualmente baseado no .env.example.');
}

if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
      const eqIdx = trimmed.indexOf('=');
      const key = trimmed.substring(0, eqIdx).trim();
      const val = trimmed.substring(eqIdx + 1).trim().replace(/^["']|["']$/g, '').replace(/\r$/, '');
      if (key && (!(key in process.env) || process.env[key] === '')) {
        process.env[key] = val;
      }
    }
  }
}

for (const [key, val] of Object.entries(DEFAULTS)) {
  if (!process.env[key]) {
    process.env[key] = val;
  }
}

module.exports = {};
