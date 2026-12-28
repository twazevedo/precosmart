/**
 * @file siteConfig.js — Configuração Central da Vitrine PreçoSmart
 * @description Edite APENAS este arquivo para personalizar tema, textos, imagens,
 * links da Comunidade VIP no WhatsApp, seções visíveis e avisos legais.
 */

export const SITE_CONFIG = {
  // Opções: 'virada' (Especial Virada / Saldão de Ano Novo) | 'padrao' | 'natal'
  theme: 'virada',
  brandName: 'PreçoSmart',
  brandTagline: 'Ofertas & Cupons',
  logoUrl: '/images/precosmart-logo.png',
  heroBannerUrl: '/images/hero-banner.jpg',

  holidayBanner: {
    enabled: true,
    text: 'Especial Virada • Saldão de Ano Novo com ofertas e cupons verificados',
  },

  // Link principal do Grupo VIP (fallback caso a API não sobrescreva)
  defaultVipInviteUrl: 'https://chat.whatsapp.com/Lo3ONNfAXVh5cEe2Pg6gM7',

  // Links oficiais dos 5 grupos por categoria da Comunidade PreçoSmart no WhatsApp
  communityGroups: [
    {
      id: 'hardware_gamer',
      name: 'Hardware & PC Gamer',
      shortName: 'Hardware & Gamer',
      description: 'Placas de vídeo, SSDs, monitores, periféricos, notebooks e celulares.',
      inviteUrl: 'https://chat.whatsapp.com/J4nrpYju4g7GafE54BNChO',
    },
    {
      id: 'moda_calcados',
      name: 'Moda & Calçados',
      shortName: 'Moda & Calçados',
      description: 'Tênis Nike, Puma, Mizuno, Olympikus, C&A, Havaianas e vestuário.',
      inviteUrl: 'https://chat.whatsapp.com/GOcKIThVX4U1ga2YN7Ka3Z',
    },
    {
      id: 'casa_eletro',
      name: 'Casa & Eletrodomésticos',
      shortName: 'Casa & Eletro',
      description: 'Stanley, eletrodomésticos, TVs, ar-condicionado, cozinha, LEGO e casa.',
      inviteUrl: 'https://chat.whatsapp.com/LJe9FKiRGyx1JoCL6EOoml',
    },
    {
      id: 'beleza_cuidados',
      name: 'Beleza & Cuidados',
      shortName: 'Beleza & Cuidados',
      description: 'Perfumes, skincare, suplementos, farmácia e cuidados pessoais.',
      inviteUrl: 'https://chat.whatsapp.com/Ikso5PjCorH1ET14ZBh2XM',
    },
    {
      id: 'shopee_cupons',
      name: 'Achados Shopee & Cupons',
      shortName: 'Shopee & Cupons',
      description: 'Achadinhos virais, AliExpress, ofertas relâmpago e cupons ativos.',
      inviteUrl: 'https://chat.whatsapp.com/KKvYBd7obsEB0pNDvF0UYs',
    },
  ],

  hero: {
    eyebrow: 'Especial Virada • Saldão de Ano Novo',
    title: 'Saldão de Ano Novo com ofertas e cupons verificados.',
    subtitle:
      'Pesquise por nome ou cole qualquer link de produto — sempre com link oficial de loja parceira e acesso direto à comunidade certa no WhatsApp.',
    searchPlaceholder: 'Pesquise um produto (ex.: RTX 4060, Nike) ou cole o link de uma loja...',
    ctaLabel: 'Entrar no Grupo VIP',
  },

  // Ligue ou desligue cada bloco trocando true/false
  sections: {
    partnerStores: true,
    hotDeals: true,
    multiStoreCatalog: true,
    communityGroups: true,
    activeCoupons: true,
    shopeeDepartments: true,
    complianceFooter: true,
  },

  catalog: {
    initialPageSize: 16,
    pageStep: 24,
  },

  // Avisos legais e transparência obrigatória dos programas de afiliados
  legal: {
    amazonDisclosure:
      'Como Associado da Amazon, o PreçoSmart ganha com compras qualificadas.',
    independenceNotice:
      'O PreçoSmart é um site independente de curadoria de ofertas. Não somos representante oficial, embaixador nem loja proprietária das marcas exibidas.',
    imagesNotice:
      'As imagens dos produtos são carregadas diretamente dos catálogos e feeds oficiais dos programas de afiliados, sem alteração do produto anunciado.',
    pricesNotice:
      'Preços, cupons, frete e estoque pertencem exclusivamente a cada loja parceira e podem mudar sem aviso prévio.',
    copyright: 'PreçoSmart • Curadoria Independente de Ofertas',
  },
};
