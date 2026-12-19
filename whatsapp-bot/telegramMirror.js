/**
 * @file telegramMirror.js — Espelhamento Oficial para Canal Público do Telegram
 * @description Publica automaticamente no Canal Público do Telegram cada oferta aprovada
 * pelo bot do WhatsApp (usando a Telegram Bot API oficial — gratuito e sem risco de ban).
 * Fica silenciosamente inativo enquanto TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID estiverem vazios.
 */
'use strict';

const axios = require('axios');

function isTelegramMirrorConfigured(env = process.env) {
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(env.TELEGRAM_CHANNEL_ID || '').trim();
  return Boolean(token && chatId);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Converte formatação Markdown simples do WhatsApp (*bold*, _italic_, ~strike~, `code`)
 * para HTML seguro compatível com Telegram Bot API (`parse_mode: 'HTML'`).
 */
function whatsappToTelegramHtml(text) {
  let s = escapeHtml(text);
  // Código inline `...`
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Negrito *...*
  s = s.replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
  // Tachado ~...~
  s = s.replace(/~([^~\n]+)~/g, '<s>$1</s>');
  // Itálico _..._ (somente em bordas de palavra/espaço para não quebrar URLs com underscore!)
  s = s.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>');
  return s;
}

/**
 * Envia uma oferta (foto 800×800 + legenda ou texto) para o Canal Público do Telegram.
 */
async function mirrorToTelegram({ text, imageBuffer = null, env = process.env, httpClient = axios } = {}) {
  if (!isTelegramMirrorConfigured(env)) {
    return { ok: false, skipped: true, reason: 'not_configured' };
  }
  const cleanText = String(text || '').trim();
  if (!cleanText) return { ok: false, skipped: true, reason: 'empty_text' };

  const token = String(env.TELEGRAM_BOT_TOKEN).trim();
  const chatId = String(env.TELEGRAM_CHANNEL_ID).trim();
  const baseApi = `https://api.telegram.org/bot${token}`;
  const htmlCaption = whatsappToTelegramHtml(cleanText);

  try {
    if (Buffer.isBuffer(imageBuffer) && imageBuffer.length > 0 && htmlCaption.length <= 1024) {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('caption', htmlCaption);
      form.append('parse_mode', 'HTML');
      form.append('photo', new Blob([imageBuffer], { type: 'image/jpeg' }), 'oferta_precosmart.jpg');

      const res = await fetch(`${baseApi}/sendPhoto`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(9000)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        return { ok: true, mode: 'photo', messageId: data.result?.message_id || null };
      }
      // Se falhar foto (ex.: caption HTML estrita), tenta fallback texto limpo
    }

    const resTxt = await httpClient.post(
      `${baseApi}/sendMessage`,
      {
        chat_id: chatId,
        text: htmlCaption.slice(0, 4096),
        parse_mode: 'HTML',
        disable_web_page_preview: false
      },
      { timeout: 8000 }
    );
    return {
      ok: Boolean(resTxt?.data?.ok),
      mode: 'text',
      messageId: resTxt?.data?.result?.message_id || null
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = {
  isTelegramMirrorConfigured,
  whatsappToTelegramHtml,
  mirrorToTelegram
};
