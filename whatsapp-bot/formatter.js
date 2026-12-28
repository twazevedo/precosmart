/**
 * @file formatter.js — PreçoSmart Bot v2.2
 * @description Mensagens limpas, sem assinatura de IA, sem menção à extensão,
 * com Curadoria Inteligente, Selos Dinâmicos e Cálculo de Economia em Reais.
 */
'use strict';

const { getAffiliateUrl, getBestCoupon, getTopDeals } = require('./catalog');
const { evaluateDeal } = require('./dealScore');
const { getActivePromoEvent } = require('./configLoader');

const brl = (v) => (!v || isNaN(v)) ? 'R$ 0,00' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const now  = ()  => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
const nowTimeBR = () => new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const pct  = (v) => `${Math.round(v)}%`;

function sanitizeForWhatsApp(text) {
  if (!text) return '';
  return String(text).replace(/[*_~`]/g, '').trim();
}

/** ── Legenda da oferta (vai junto à foto do produto) ───────────────────────── */
function buildOfferCaption(product) {
  if (!product || !product.quotes || product.quotes.length === 0) return '';
  const sorted   = [...product.quotes].sort((a, b) => a.pix - b.pix);
  const cheapest = sorted[0];
  const coupon   = getBestCoupon(cheapest.store, cheapest.pix, product);
  const final    = coupon ? coupon.finalPrice : cheapest.pix;
  const oldPrice = product.history30dAvg;
  const url      = product.directAffiliateUrl || cheapest.url || getAffiliateUrl(cheapest.store, product.title);

  const savings = oldPrice && oldPrice > final ? Number((oldPrice - final).toFixed(2)) : 0;
  const discPct = oldPrice && oldPrice > final ? Math.round((savings / oldPrice) * 100) : 0;

  const promoEvent = getActivePromoEvent();
  const evTag = promoEvent.active ? `${promoEvent.tag} • ` : '';

  let catchphrase = `🔥 *${evTag}CORRE QUE ESSE PREÇO TÁ IMPERDÍVEL!* ⚡`;
  if (discPct >= 40) {
    catchphrase = `🚨 *${evTag}PREÇO DESPENCOU (-${discPct}% OFF)!* 💥`;
  } else if (promoEvent.active && discPct >= 25) {
    catchphrase = `🔥 *ESPECIAL ${promoEvent.tag} (-${discPct}% OFF)!* 💥`;
  } else if (final > 0 && final <= 29.90) {
    catchphrase = `🪙 *${evTag}ACHADINHO DE ${brl(final)} • PREÇO LÁ EMBAIXO!* 🔥`;
  } else if (product.rating && product.rating >= 4.9) {
    catchphrase = `🏆 *${evTag}NOTA ${Number(product.rating).toFixed(1)}/5 • CAMPEÃO DE VENDAS!* ⭐`;
  } else if (discPct >= 20) {
    catchphrase = `💥 *${evTag}OFERTA RELÂMPAGO (-${discPct}% OFF)!* ⚡`;
  }

  let instructions = '';
  if (coupon) {
    instructions = `\n🎟️ *Cupom:* \`${coupon.code}\` _(toque para copiar)_`;
  } else if (cheapest.store === 'KaBuM!' || cheapest.store === 'Mercado Livre') {
    instructions = `\n💳 _Melhor condição no Pix ou parcelado_`;
  }

  const priceBlock = (oldPrice && oldPrice > final)
    ? `📉 De ~${brl(oldPrice)}~ → 🔥 *POR ${brl(final)}*${discPct >= 5 ? ` *(-${discPct}% OFF)*` : ''}\n💰 *Economia imediata de ${brl(savings)}*`
    : `🔥 *POR APENAS: ${brl(final)}*`;

  const storeDisplay = product.storeLabel || `${cheapest.store} Oficial`;
  const proofParts = [];
  if (product.rating && product.rating >= 4.5) proofParts.push(`⭐ *${Number(product.rating).toFixed(1)}/5*`);
  proofParts.push(`🏪 ${storeDisplay}`);

  const dealEval = evaluateDeal(product.title, final, oldPrice);
  const scoreBadge = dealEval && dealEval.badge ? `\n${dealEval.badge}` : '';

  return `${catchphrase}

${product.emoji} *${sanitizeForWhatsApp(product.title)}*

${priceBlock}${instructions}
${proofParts.join(' • ')}${scoreBadge}

👇 *GARANTA COM DESCONTO AGORA:*
🔗 ${url}

⚡ *Radar PreçoSmart às ${nowTimeBR()}* • Preço dinâmico — pode mudar na loja a qualquer momento!`;
}

/** ── Resumo matinal (texto simples, sem foto) ─────────────────────────────── */
function buildMorningMessage() {
  const top3 = getTopDeals(3);
  const dateStr = new Date().toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: 'long'
  });

  const items = top3.map((p, i) => {
    const medals = ['🥇', '🥈', '🥉'];
    const coupon = getBestCoupon(p.cheapest.store, p.cheapest.pix);
    const final  = coupon ? coupon.finalPrice : p.cheapest.pix;
    const url    = getAffiliateUrl(p.cheapest.store, p.title);
    return `${medals[i]} ${p.emoji} *${sanitizeForWhatsApp(p.title.split(' ').slice(0, 6).join(' ') + '...')}*\n   💰 ${brl(final)} na ${p.cheapest.store}${coupon ? ` com \`${coupon.code}\`` : ''} (${pct(p.discPct)} OFF)\n   🔗 ${url}`;
  }).join('\n\n');

  const siteUrl = String(process.env.PUBLIC_SITE_URL || process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  const siteLine = siteUrl ? `\n🌐 *Veja todas as ofertas no site:* ${siteUrl}` : '';

  return `☀️ *BOM DIA! TOP 3 ACHADOS QUE ESTÃO BOMBANDO HOJE* 🔥
📅 _${dateStr.charAt(0).toUpperCase() + dateStr.slice(1)}_

${items}

━━━━━━━━━━━━━━━━━━━━━━
👇 *Toque nos links acima antes que os estoques acabem!*
📲 Compartilhe o grupo com quem ama pagar barato!${siteLine}`;
}

/** ── Boas-vindas (foco total em benefício, economia e convite compartilhável) ── */
function buildWelcomeMessage() {
  const inviteCode = process.env.WA_GROUP_INVITE_CODE || 'Lo3ONNfAXVh5cEe2Pg6gM7';
  const inviteUrl = `https://chat.whatsapp.com/${inviteCode}`;
  const siteUrl = String(process.env.PUBLIC_SITE_URL || process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  const siteBlock = siteUrl ? `\n\n🌐 *Vitrine Oficial com +11.000 ofertas verificadas:*\n🔗 ${siteUrl}` : '';
  return `👋 *BEM-VINDO AO GRUPO VIP PREÇOSMART!* 🔥

Aqui você para de pagar caro e recebe em primeira mão:
🔥 *Achadinhos até 70% OFF* na Shopee, Mercado Livre, Amazon, Nike e KaBuM!
🎟️ *Cupons relâmpago* antes de esgotarem
🛡️ *Links 100% oficiais* — abre direto no App ou site da loja com garantia
⚡ *Alertas em tempo real* quando o preço despenca de verdade

💡 *Dica de ouro:* Fixe o grupo no topo e ative as notificações para pegar as ofertas antes de acabarem!

📲 *Convide quem também odeia pagar caro:*
🔗 ${inviteUrl}${siteBlock}`;
}

/** ── Convite orgânico FOMO (para engajar e gerar indicações no grupo) ──────── */
function buildGroupInviteMessage() {
  const inviteCode = process.env.WA_GROUP_INVITE_CODE || 'Lo3ONNfAXVh5cEe2Pg6gM7';
  const inviteUrl = `https://chat.whatsapp.com/${inviteCode}`;
  const siteUrl = String(process.env.PUBLIC_SITE_URL || process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  const siteBlock = siteUrl ? `\n\n🌐 *Acesse também nossa Vitrine Web:* ${siteUrl}` : '';
  return `🎁 *CONHECE ALGUÉM QUE ODEIA PAGAR CARO?* 🔥

Aqui no *Grupo VIP PreçoSmart* a entrada é *100% GRATUITA* e todo dia saem achados de até *70% OFF* na Shopee, Mercado Livre e Amazon antes do estoque acabar!

👇 *Encaminhe esse link pra 1 amigo ou familiar economizar hoje também:*
🔗 ${inviteUrl}${siteBlock}

💚 _Quanto mais gente no grupo, mais ofertas exclusivas e cupons a gente consegue liberar!_`;
}

/** ── Enquete Diária Interativa (WhatsApp Poll nativo — 5 temas rotativos) ─── */
function buildDailyEngagementPoll(nowDate = new Date()) {
  const polls = [
    {
      name: '🔥 O que você quer que a gente garimpe hoje?',
      values: [
        '🛍️ Achadinhos Virais até R$ 49',
        '🖥️ Hardware & PC Gamer',
        '👟 Tênis & Moda Esportiva',
        '🏠 Casa, Stanley & Eletros'
      ],
      selectableCount: 1
    },
    {
      name: '⚡ Duelo da Virada: qual oferta relâmpago você prefere agora?',
      values: [
        '💥 Cupom de Desconto Forte',
        '🪙 Achadinho barato na Shopee',
        '🎮 Placa de Vídeo / Monitor',
        '🧴 Perfume & Beleza'
      ],
      selectableCount: 1
    },
    {
      name: '💸 Qual faixa de preço você compra na hora quando vê desconto?',
      values: [
        '🪙 Até R$ 49 (achadinho rápido)',
        '🏷️ R$ 50 a R$ 199',
        '🔥 R$ 200 a R$ 699',
        '🚀 Acima de R$ 700 (só se despencar)'
      ],
      selectableCount: 1
    },
    {
      name: '🏪 De qual loja você quer cupom relâmpago hoje?',
      values: [
        '🟠 Shopee / AliExpress',
        '📦 Amazon / Mercado Livre',
        '🧡 Terabyte / KaBuM!',
        '👟 Nike / Puma / Mizuno / C&A'
      ],
      selectableCount: 1
    },
    {
      name: '🎯 Qual alerta VIP você não quer perder esta semana?',
      values: [
        '⚡ Ofertas Relâmpago (menor preço)',
        '🎟️ Cupons antes de esgotar',
        '🎮 Kits Upgrade & Periféricos',
        '🎁 Achados virais abaixo de R$ 39'
      ],
      selectableCount: 1
    }
  ];

  const startOfYear = new Date(Date.UTC(nowDate.getUTCFullYear(), 0, 0));
  const dayOfYear = Math.floor((nowDate.getTime() - startOfYear.getTime()) / 86400000);
  const idx = Math.abs(dayOfYear) % polls.length;
  return polls[idx];
}

/** ── Aviso de Rodada Relâmpago VIP (Exclusividade + Urgência Real) ──────────── */
function buildFlashRoundAnnouncement(label = 'RODADA RELÂMPAGO VIP') {
  const siteUrl = String(process.env.PUBLIC_SITE_URL || process.env.SITE_URL || 'https://precosmart.pages.dev').trim().replace(/\/+$/, '');
  return `🚨 *${label} COMEÇOU AGORA!* ⚡
🕒 _Abertura em ${nowTimeBR()} (horário de Brasília)_

Selecionamos as quedas reais e os cupons com prazo mais curto para sair *primeiro aqui no Grupo VIP* — antes de virar o preço ou encerrar o limite de resgates nas lojas.

💡 _Ative as notificações do grupo para ver na hora que cair!_
🌐 *Acompanhe também os destaques ao vivo:* ${siteUrl}/#destaques`;
}

/** ── Flash Sale (vai junto à foto do produto) ─────────────────────────────── */
function buildFlashCaption(product) {
  const sorted   = [...product.quotes].sort((a, b) => a.pix - b.pix);
  const cheapest = sorted[0];
  const coupon   = getBestCoupon(cheapest.store, cheapest.pix);
  const final    = coupon ? coupon.finalPrice : cheapest.pix;
  const oldPrice = product.history30dAvg;
  const url      = product.directAffiliateUrl || cheapest.url || getAffiliateUrl(cheapest.store, product.title);
  const savings  = oldPrice && oldPrice > final ? Number((oldPrice - final).toFixed(2)) : 0;
  const discPct  = oldPrice && oldPrice > final ? Math.round((savings / oldPrice) * 100) : 0;

  const instructions = coupon ? `\n🎟️ *Cupom:* \`${coupon.code}\` _(use no carrinho)_` : '';
  const priceLine = (oldPrice && oldPrice > final)
    ? `📉 De ~${brl(oldPrice)}~ → 🔥 *POR ${brl(final)}*${discPct >= 5 ? ` *(-${discPct}% OFF)*` : ''}\n💰 *Economia de ${brl(savings)} agora!*`
    : `🔥 *POR APENAS: ${brl(final)}*`;

  return `🚨 *FLASH SALE • CORRE QUE VAI ACABAR!* ⚡

${product.emoji} *${sanitizeForWhatsApp(product.title)}*

${priceLine}${instructions}

👇 *GARANTA O SEU AGORA:*
🔗 ${url}

⚡ *Radar PreçoSmart às ${nowTimeBR()}* • Preço dinâmico — pode mudar na loja a qualquer momento!`;
}

// Mantém compatibilidade com chamadas existentes no bot.js
const buildOfferMessage    = buildOfferCaption;
const buildFlashSaleMessage = (p) => buildFlashCaption(p);

function buildTikTokShowcaseMessage(showcaseUrl) {
  const url = showcaseUrl || process.env.TIKTOK_SHOWCASE_URL || 'https://vt.tiktok.com/ZS9f1p5GPeP6Q-SyLby/';
  return `🔥 *OS ACHADINHOS MAIS VIRAIS DO TIKTOK SHOP ESTÃO AQUI!* 📱⚡

Separamos só o que tá bombando em vendas com desconto real + cupons ativos no App:

✅ Produtos virais super bem avaliados
✅ Cupons de desconto + Frete Grátis liberados no App
✅ Compra rápida direto pela TikTok Shop

👇 *ABRA A VITRINE E GARANTA OS SEUS AGORA:*
🔗 ${url}

⏳ _Cupons do TikTok Shop acabam rápido — aproveite hoje!_`;
}

function buildTikTokProductMessage(product) {
  if (!product || !product.title) return '';
  const lines = [
    `🔥 *ACHADINHO VIRAL DO TIKTOK SHOP!* 📱⚡`,
    ``,
    `🛒 *${product.title}*`,
    ``,
  ];

  if (product.oldPrice && product.price) {
    lines.push(`📉 De ~R$ ${product.oldPrice}~ → 🔥 *POR R$ ${product.price}*`);
  } else if (product.price) {
    lines.push(`🔥 *POR APENAS: R$ ${product.price}*`);
  }
  if (product.coupon) {
    lines.push(`🎟️ *Cupom:* \`${product.coupon}\` _(toque para copiar)_`);
  }
  lines.push(``);
  lines.push(`👇 *PEGUE NO APP COM DESCONTO:*`);
  lines.push(`🔗 ${product.affiliateUrl}`);
  lines.push(``);
  lines.push(`⏳ _Preço e cupons do TikTok Shop podem acabar a qualquer minuto!_`);
  return lines.join('\n');
}

module.exports = {
  buildOfferCaption,
  buildFlashCaption,
  buildMorningMessage,
  buildWelcomeMessage,
  buildGroupInviteMessage,
  buildDailyEngagementPoll,
  buildFlashRoundAnnouncement,
  buildOfferMessage,
  buildFlashSaleMessage,
  buildTikTokShowcaseMessage,
  buildTikTokProductMessage
};
