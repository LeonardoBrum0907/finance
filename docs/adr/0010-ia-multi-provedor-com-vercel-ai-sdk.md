# 0010. IA com vários provedores pelo Vercel AI SDK

- **Status:** Aceita
- **Data:** anterior a 2026-12 (registrada em 2026-12-02)

## Contexto

O chat e a categorização usam um modelo de linguagem. Preço, qualidade e disponibilidade variam por provedor, e uma queda do provedor não deveria derrubar o chat.

## Decisão

Usar o Vercel AI SDK (`ai`) com `@ai-sdk/openai`, `@ai-sdk/anthropic` e `@ai-sdk/google`. O provedor principal e um reserva vêm de variáveis de ambiente, cada um com modelo padrão, e a API tenta o próximo da lista quando um falha. Cota mensal de tokens por usuário e limites por resposta protegem o custo.

## Consequências

- Trocar de provedor é mudar variável, não código.
- As ferramentas e o prompt precisam funcionar bem nos três provedores.
- Os limites que ficam em memória (uma resposta por vez) pressupõem uma instância só da API.

## Evidência no código

`apps/api/src/services/ai.ts`, `aiUsage.ts`, `aiGuards.ts`, `chatStream.ts`. Detalhes em [Assistente de IA](../regras/assistente-ia.md).
