/**
 * @file garimpar.js — Comando !garimpar / !garimpeiros
 * Coleta as melhores promoções de todas as categorias do portal Garimpeiros.com.br
 * e posta no grupo VIP do WhatsApp com os links tratados.
 */
'use strict';

const axios = require('axios');
const { fetchAllGarimpeirosDeals } = require('../garimpeirosCrawler');
const { standardizeWhatsAppImage } = require('../imageStandardizer');
const { isSafePublicUrlAsync } = require('../mirror');

module.exports = {
  name: '!garimpar',
  aliases: ['!garimpeiros', '!achadinhos'],
  description: 'Extrai promoções de todas as categorias do Garimpeiros e enfileira no grupo VIP',
  adminOnly: true,
  async execute({ waSocket, groupJid, replyToUser, logEntry }) {
    await replyToUser({ text: '⛏️ *Iniciando Garimpo...* Extraindo as melhores promoções de todas as categorias do Garimpeiros.com.br!' });
    logEntry('GARIMPO', 'Iniciando extração do portal Garimpeiros.com.br');

    try {
      const deals = await fetchAllGarimpeirosDeals(3);
      if (deals.length === 0) {
        return replyToUser({ text: '⚠️ Nenhuma promoção nova encontrada no portal no momento.' });
      }

      const targetJid = process.env.WA_GROUP_JID || groupJid;
      let postedCount = 0;

      // Dispara as primeiras 5 melhores ofertas imediatamente com imagens padronizadas (800×800)
      for (const deal of deals.slice(0, 5)) {
        try {
          let stdImg = null;
          if (deal.imageUrl && (await isSafePublicUrlAsync(deal.imageUrl))) {
            try {
              const res = await axios.get(deal.imageUrl, { responseType: 'arraybuffer', timeout: 8000, maxContentLength: 8 * 1024 * 1024 });
              if (res.status === 200 && res.data) {
                stdImg = await standardizeWhatsAppImage(Buffer.from(res.data));
              }
            } catch (_) {}
          }
          if (stdImg) {
            await waSocket.sendMessage(targetJid, {
              image: stdImg,
              mimetype: 'image/jpeg',
              caption: deal.formattedText
            });
          } else {
            await waSocket.sendMessage(targetJid, { text: deal.formattedText });
          }
          postedCount++;
          // Delay de 2.5 segundos entre mensagens para evitar bloqueio
          await new Promise(r => setTimeout(r, 2500));
        } catch (err) {
          logEntry('WARN', 'Falha ao postar oferta do garimpo: ' + err.message);
        }
      }

      await replyToUser({
        text: `✅ *Garimpo Concluído!* ${postedCount} promoções de alta conversão foram disparadas no Grupo VIP!`
      });
      logEntry('GARIMPO', `${postedCount} ofertas do Garimpeiros enviadas para ${targetJid}`);
    } catch (err) {
      logEntry('ERROR', 'Erro no comando !garimpar: ' + err.message);
      await replyToUser({ text: '❌ Erro ao garimpar ofertas: ' + err.message });
    }
  }
};
