/**
 * @file socialAgentsRegistry.js — Registro Central e Trava da Regra Permanente de Agentes por Rede Social
 * @description Garante a regra do dono do PreçoSmart: toda rede social ativa precisa ter seu próprio
 * esquadrão de agentes especializados nas mecânicas daquela plataforma (nunca copy/formato genérico).
 */
'use strict';

const { INSTAGRAM_VIRAL_AGENTS } = require('./instagramViralAgents');
const { VIDEO_COMMERCIAL_AGENTS } = require('./videoCommercialAgents');
const { FACEBOOK_GROWTH_AGENTS } = require('./facebookGrowthAgents');

const SOCIAL_NETWORK_SQUADS = {
  whatsapp: {
    id: 'whatsapp',
    label: 'WhatsApp (Grupo VIP + 5 Categorias)',
    status: 'ATIVO',
    module: 'categoryAgents.js + dispatchQueue.js',
    agentCount: 5,
    nativeMechanics: 'Links curtos monetizados, anti-ban/jitter, curadoria por categoria, enquetes e convite VIP'
  },
  instagram: {
    id: 'instagram',
    label: 'Instagram (@precos.smart)',
    status: 'ATIVO',
    module: 'instagramViralAgents.js',
    agentCount: INSTAGRAM_VIRAL_AGENTS.length,
    nativeMechanics: 'Foto limpa 4:5 + logo oficial + -% OFF, CTA Link na Bio + Grupo VIP, 8–10 hashtags, anti-placeholder'
  },
  video_reels: {
    id: 'video_reels',
    label: 'Estúdio Comercial 9:16 (Reels / Shorts / TikTok)',
    status: 'ATIVO',
    module: 'videoCommercialAgents.js',
    agentCount: VIDEO_COMMERCIAL_AGENTS.length,
    nativeMechanics: 'Roteiro AIDA, voz neural PT-BR, legendas CapCut .ass, H.264 sem elst, 8 travas broadcast'
  },
  facebook: {
    id: 'facebook',
    label: 'Facebook (Página Preços Smart)',
    status: 'ATIVO',
    module: 'facebookGrowthAgents.js',
    agentCount: FACEBOOK_GROWTH_AGENTS.length,
    nativeMechanics: 'Links clicáveis diretos na legenda, zero "Link na Bio", gancho de compartilhamento, 3–5 hashtags limpas'
  }
};

/**
 * Valida a regra obrigatória: nenhuma rede social pode operar sem esquadrão próprio registrado.
 */
function assertNetworkHasSpecializedAgents(networkId) {
  const key = String(networkId || '').trim().toLowerCase();
  const squad = SOCIAL_NETWORK_SQUADS[key];
  if (!squad || squad.agentCount < 5) {
    return {
      ok: false,
      networkId: key,
      reason: `regra_violada_rede_sem_agentes_especializados:${key || 'desconhecida'}`
    };
  }
  return { ok: true, squad };
}

function getTotalSpecializedAgentsCount() {
  return Object.values(SOCIAL_NETWORK_SQUADS).reduce((sum, s) => sum + (s.agentCount || 0), 0);
}

function buildAllSocialAgentsReport() {
  const total = getTotalSpecializedAgentsCount();
  const lines = [
    `🧠 *CENTRAL DE AGENTES POR REDE SOCIAL — PREÇOSMART*`,
    `📌 Regra ativa: *toda nova rede social ganha esquadrão próprio especializado*`,
    `🤖 Total de agentes especializados ativos: *${total}*`,
    ``
  ];
  for (const s of Object.values(SOCIAL_NETWORK_SQUADS)) {
    lines.push(`• *${s.label}* [${s.status}] — *${s.agentCount} agentes* (\`${s.module}\`)`);
    lines.push(`  _${s.nativeMechanics}_`);
  }
  return lines.join('\n');
}

module.exports = {
  SOCIAL_NETWORK_SQUADS,
  assertNetworkHasSpecializedAgents,
  getTotalSpecializedAgentsCount,
  buildAllSocialAgentsReport
};
