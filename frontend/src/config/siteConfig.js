/**
 * @file siteConfig.js — Configuração Central da Vitrine PreçoSmart
 * @description Edite APENAS este arquivo para personalizar textos, imagens,
 * link do Grupo VIP, seções visíveis e avisos legais sem mexer no código dos componentes.
 */

export const SITE_CONFIG = {
  // Troque para 'padrao' depois do Natal para voltar ao visual neutro em segundos
  theme: 'natal',
  brandName: 'PreçoSmart',
  brandTagline: 'Ofertas & Cupons',
  logoUrl: '/images/precosmart-logo.png',
  heroBannerUrl: '/images/hero-banner-natal.jpg',

  holidayBanner: {
    enabled: true,
    text: 'Especial de Natal • Ofertas e cupons verificados para seus presentes',
  },

  // Link de fallback do Grupo VIP (a API /api/vitrine também retorna o link oficial)
  defaultVipInviteUrl: 'https://chat.whatsapp.com/Lo3ONNfAXVh5cEe2Pg6gM7',

  hero: {
    eyebrow: 'Especial de Natal • Fim de Ano',
    title: 'Melhores ofertas e cupons, direto na loja oficial.',
    subtitle: 'Presentes e descontos verificados em hardware, tecnologia, moda e casa — sem poluição.',
    searchPlaceholder: 'O que você está procurando para o Natal?',
    ctaLabel: 'Entrar no Grupo VIP',
  },

  // Ligue ou desligue cada bloco trocando true/false
  sections: {
    partnerStores: true,
    multiStoreCatalog: true,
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
