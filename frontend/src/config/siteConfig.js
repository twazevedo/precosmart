/**
 * @file siteConfig.js — Configuração Central da Vitrine PreçoSmart
 * @description Edite APENAS este arquivo para mudar textos, links de convite,
 * seções visíveis ou avisos legais sem precisar mexer na lógica dos componentes.
 *
 * Ideal para evoluir aos poucos no seu curso de ADS!
 */

export const SITE_CONFIG = {
  brandName: 'PreçoSmart',
  brandTagline: 'Vitrine de Ofertas & Cupons',

  // Link de fallback do Grupo VIP (a API /api/vitrine também envia o link oficial configurado no servidor)
  defaultVipInviteUrl: 'https://chat.whatsapp.com/Lo3ONNfAXVh5cEe2Pg6gM7',

  hero: {
    badge: 'Links Auditados • Curadoria Independente',
    title: 'Ofertas Reais, Hardware & Cupons em um Só Lugar',
    subtitle:
      'Todos os links são verificados automaticamente com acesso direto às lojas oficiais. Compare preços, copie cupons ativos e entre grátis no Grupo VIP.',
    searchPlaceholder: 'Buscar RTX, Ryzen, cadeira gamer, Nike, cupom, Shopee...',
    ctaLabel: 'Entrar Grátis no Grupo VIP',
  },

  // Ligue/desligue seções facilmente trocando true/false
  sections: {
    partnerStores: true,
    activeCoupons: true,
    shopeeDepartments: true,
    multiStoreCatalog: true,
    complianceFooter: true,
  },

  catalog: {
    initialPageSize: 24,
    pageStep: 24,
  },

  // Avisos legais e de conformidade com programas de afiliados
  legal: {
    amazonDisclosure:
      'Como Associado da Amazon, o PreçoSmart ganha com compras qualificadas.',
    independenceNotice:
      'O PreçoSmart é um site independente de curadoria de ofertas e comparação de preços. Não somos representante oficial, embaixador nem loja proprietária das marcas exibidas.',
    imagesNotice:
      'As imagens dos produtos são carregadas diretamente dos catálogos e feeds oficiais dos respectivos programas de afiliados, sem alteração do produto anunciado.',
    pricesNotice:
      'Preços, descontos, frete, cupons e disponibilidade de estoque são definidos exclusivamente por cada loja parceira e podem mudar sem aviso prévio.',
    copyright: 'PreçoSmart • Curadoria Inteligente de Ofertas',
  },
};
