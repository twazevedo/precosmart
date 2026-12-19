# Guia Rápido de Edição — Vitrine Web PreçoSmart

Este guia foi feito para você evoluir o site aos poucos durante o curso de **Análise e Desenvolvimento de Sistemas (ADS)** sem quebrar os links de afiliados.

---

## 1. Estrutura do Projeto

- **`frontend/public/images/`** → Imagens oficiais do site (`precosmart-logo.png` foto de perfil/logo, `favicon.png` ícone da aba e `hero-banner.jpg` banner do topo). Basta substituir mantendo o mesmo nome de arquivo para atualizar o visual.
- **`frontend/src/config/siteConfig.js`** → **Arquivo principal para personalizar o site:** logo, banner, textos do topo, link do Grupo VIP, ligar/desligar seções (`true` / `false`) e avisos legais.
- **`frontend/src/components/vitrine/`** → Cada seção visual em um arquivo separado:
  - `VitrineHero.jsx` → Banner topo com `hero-banner.jpg`, logo circular oficial, busca global e CTA do Grupo VIP.
  - `PartnerStoresStrip.jsx` → Faixa minimalista com 8 marcas em destaque + botão `+N marcas` para expandir todas as 30 lojas parceiras aprovadas (somente nomes tipográficos, sem logos registradas de terceiros).
  - `ActiveCouponsSection.jsx` → Cupons ativos com botão **Copiar** em 1 clique.
  - `ShopeeDepartmentsSection.jsx` → Os 30 departamentos oficiais da Shopee (`s.shopee.com.br`).
  - `MultiStoreCatalogSection.jsx` → Catálogo unificado (TerabyteShop + ofertas curadas AWIN) com filtros e ordenação.
  - `ComplianceFooter.jsx` → Bloco de transparência legal e divulgação de afiliados.
- **`backend/src/affiliateLinks.js`** → Motor central que decora e valida **100% dos links** das 7 redes de afiliados.
- **`backend/src/vitrineService.js`** → Monta os dados de `/api/vitrine` com cache de 5 minutos e descarta qualquer link sem tag válida.
- **`backend/src/server.js`** → Servidor Express que serve a API (`/api/vitrine`, `/api/vitrine/audit` e rotas SQLite) + frontend compilado (`frontend/dist`).

---

## 2. Como Rodar Localmente

### Modo Produção Local (site + API na porta `3001`)
```bash
# 1. Compilar o frontend
cd frontend
npm run build

# 2. Rodar testes e iniciar o backend
cd ../backend
npm test
npm start
```
Abra `http://localhost:3001` no navegador.

### Modo Desenvolvimento (com recarregamento automático)
Em dois terminais:
- Terminal 1 (`backend/`): `npm run dev`
- Terminal 2 (`frontend/`): `npm run dev` → abra `http://localhost:5173` (o Vite faz proxy de `/api` para a porta `3001`).

---

## 3. Como Conferir se Todos os Links Estão Certos

- Rode `npm test` dentro de `backend/` — testa as 7 redes e valida todos os links do catálogo.
- Acesse `http://localhost:3001/api/vitrine/audit` — retorna o JSON com o total de links auditados por rede e garante `invalidDropped: 0`.

---

## 4. Boas Práticas Legais (Afiliados)

1. **Nunca use logos registradas baixadas da internet** — mantenha badges tipográficos e ícones limpos (já configurado em `PartnerStoresStrip.jsx`).
2. **Use apenas imagens dos feeds/catálogos oficiais** sem alterar o produto anunciado.
3. **Mantenha sempre `rel="noopener noreferrer sponsored"`** nos links externos de afiliados (boas práticas Google/CONAR).
4. **Mantenha o aviso de transparência** (`ComplianceFooter.jsx`): curadoria independente + frase obrigatória da Amazon (*"Como Associado da Amazon, o PreçoSmart ganha com compras qualificadas."*).
5. **TerabyteShop (Regras 8.3 e 8.4):** nunca se apresente como representante oficial e não rode tráfego pago nos links de afiliado.
