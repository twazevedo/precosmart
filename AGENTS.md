---
description: Regra permanente do projeto PreçoSmart — Esquadrões de agentes especializados obrigatórios por rede social + protocolo anti-repetição e governança de crescimento orgânico.
---

# PREÇOSMART — REGRAS PERMANENTES DE AGENTES POR REDE SOCIAL

## REGRA OBRIGATÓRIA #1 — NOVAS REDES SOCIAIS = NOVOS AGENTES ESPECIALIZADOS
**Sempre que uma nova rede social for conectada ou ativada no PreçoSmart** (ex.: Facebook, TikTok, YouTube Shorts, Pinterest, X/Twitter, Threads, Kwai, Telegram, LinkedIn), **é OBRIGATÓRIO criar um esquadrão próprio de agentes especializados nas regras, algoritmo, formato visual, copy, hashtags, horários e memória anti-repetição daquela rede específica** antes ou junto com a automação de postagens.

**É PROIBIDO** apenas espelhar ou copiar-e-colar a mesma copy/hashtag/CTA genérica de outra rede social sem adaptar para as mecânicas nativas da nova plataforma (por exemplo: mandar `"Link na Bio"` ou bloco de 12 hashtags do Instagram dentro de um post de Facebook, onde links diretos são clicáveis e excesso de hashtags derruba alcance!).

### Checklist obrigatório ao adicionar qualquer nova rede social
Toda nova rede social adicionada ao PreçoSmart deve entregar, no mínimo:
1. **Módulo dedicado de agentes** em `whatsapp-bot/<rede>GrowthAgents.js` com mínimo de **5 agentes especializados** (Curadoria/Algoritmo da rede, Copy & Gancho nativo, Formato Visual/Mídia, SEO/Hashtags/Links nativos da rede e Auditor QA + Memória Anti-Repetição).
2. **Estado e memória próprios** (`data/<rede>_growth_agents_state.json`) obedecendo o **Protocolo Global Anti-Repetição** (quarentena Tipo A para erros técnicos, aprendizado Tipo B para baixa performance, 20%–30% de testes inéditos por ciclo e registro de `o_que_mudou_proximo_ciclo`).
3. **Registro no catálogo central** (`whatsapp-bot/socialAgentsRegistry.js`) e comando de inspeção no WhatsApp Admin (`/redesagentes` + comando da rede).
4. **Integração no payload/automação** (ex.: campo dedicado no webhook do Make.com como `facebookCaption`, `tiktokCaption`, etc., com proteção `Skip` anti-pausa).
5. **Testes unitários automatizados** em `whatsapp-bot/test/` validando regras nativas da rede, bloqueio de vazamentos de outras redes (ex.: `"Link na Bio"` no Facebook) e divulgação transparente de afiliado (`#publi #afiliado`).

---

## Mapa Atual de Esquadrões Ativos no PreçoSmart
| Rede Social | Módulo Principal | Agentes | Especialidade Nativa |
| :--- | :--- | :---: | :--- |
| **WhatsApp (Grupos VIP & Categorias)** | `whatsapp-bot/categoryAgents.js` + `dispatchQueue.js` | 5+ | Roteamento por categoria, anti-ban/jitter, links curtos afiliados, convites Grupo VIP |
| **Instagram (`@precos.smart`)** | `whatsapp-bot/instagramViralAgents.js` | 12 | Foto limpa 4:5 + logo oficial + `-% OFF`, gancho de salvamento/comentário, CTA Bio + Grupo VIP, anti-placeholder |
| **Vídeo Comercial (Reels / Shorts / TikTok)** | `whatsapp-bot/videoCommercialAgents.js` | 5 | Roteiro AIDA, voz neural PT-BR (`edge-tts`), legendas CapCut `.ass`, H.264 sem `elst`, QA broadcast 8 travas |
| **Facebook (`Preços Smart`)** | `whatsapp-bot/facebookGrowthAgents.js` | 5 | Copy nativa com **link clicável direto** (`precosmart.pages.dev` + produto), gancho de compartilhamento/comentário, 3–5 hashtags limpas, zero `"Link na Bio"` |

---

## Regras Inegociáveis da Marca PreçoSmart
- **Identidade visual:** Foto limpa real do produto + logo oficial neon PreçoSmart (`whatsapp-bot/assets/precosmart_logo_badge.png`) + selo discreto `-% OFF`. Nunca usar panfletos escuros genéricos nem placeholders.
- **Transparência natural:** Sempre informar divulgação como afiliado oficial de forma natural (`#publi #afiliado`), nunca expor termos técnicos (`(API)`, `(Ao Vivo)`, `undefined`, `na Mercado Livre`).
- **Segurança & Git:** Nunca commitar `.env`, `whatsapp-bot/awinDealsData.json`, `whatsapp-bot/data/`, nem mexer em `/home/container/session/` no KataBump; nunca fazer scraping em `terabyteshop.com.br`.
