# PROTOCOLO GLOBAL — AGENTES PREÇO SMART (INSTAGRAM ORGÂNICO)

Este protocolo rege o sistema multiagente focado no crescimento orgânico do Instagram **Preço Smart (`@precos.smart`)**, implementado em `whatsapp-bot/instagramLearningEngine.js` com memória persistente em `whatsapp-bot/data/learning_memory.json`.

## 1. ANTES DE AGIR (Regra Anti-Repetição)
- Consultar `data/learning_memory.json` antes de cada publicação ou geração de conteúdo.
- Bloquear métodos em `metodos_em_quarentena` (até `bloqueado_ate`), métodos arquivados (`SATURADO_OU_FRACO` / `ARQUIVADO`) e repetições imediatas dos últimos ciclos.
- Escolher sempre uma variação nova (novo ângulo de copy, novo formato visual, novo CTA controlado ou nova abordagem).

## 2. SE FUNCIONAR (Sucesso)
- Registrar `metodo_id`, contexto/nicho/produto, métrica que subiu e motivo provável do sucesso.
- Marcar como Padrão Validado em `metodos_validados` sem congelar: aplicar 1 mudança controlada na próxima rodada.
- Registrar no histórico (`SUCESSO`) com `o_que_mudou_proximo_ciclo`.

## 3. SE DER ERRO (Tipo A — Técnico / Tipo B — Performance)
- **Tipo A (Técnico):** máximo 1 retentativa apenas em falha momentânea de rede; fallback imediato de fonte/mídia; pausa automática (`cooldown`) em caso de rate-limit; quarentena do método com falha.
- **Tipo B (Performance):** tratar como dado de aprendizado, marcar como `SATURADO_OU_FRACO`, proibir repetição exata por quarentena e registrar 1 hipótese nova para o próximo ciclo.

## 4. RENOVAÇÃO CONTÍNUA (Anti-Estagnação)
- Garantir pelo menos 20% a 30% das rodadas com métodos inéditos (não testados ainda no histórico).
- Arquivar métodos que fiquem 3 ciclos seguidos sem evolução real e sempre registrar o que mudou para o próximo ciclo.
