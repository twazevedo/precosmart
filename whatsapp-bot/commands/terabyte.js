/**
 * @file terabyte.js — Comando !terabyte / !tera
 */
'use strict';

const { getSpecificTerabyteDeal, searchTerabyteCatalog } = require('../terabyteCatalog');

module.exports = {
  name: '!terabyte',
  aliases: ['!tera'],
  description: 'Dispara 1 oferta oficial da TerabyteShop com link individual (?p=2043261&tag=precosterabyte)',
  adminOnly: true,
  async execute({ args, isGroup, replyToUser, sendProductMessage, logEntry }) {
    const query = Array.isArray(args) ? args.join(' ').trim() : '';
    const deal = query
      ? (searchTerabyteCatalog(query, 1)[0] || getSpecificTerabyteDeal(query))
      : getSpecificTerabyteDeal();

    if (!deal || !deal.text) {
      await replyToUser({ text: '❌ Nenhuma oferta da TerabyteShop encontrada no catálogo.' });
      return;
    }

    await sendProductMessage(deal, deal.text);
    if (!isGroup) {
      await replyToUser({ text: `🧡 *Oferta Terabyte Postada:* ${deal.title}\n🔗 ${deal.url}` });
    }
    logEntry('ADMIN', 'Comando !terabyte executado: ' + deal.title);
  }
};
