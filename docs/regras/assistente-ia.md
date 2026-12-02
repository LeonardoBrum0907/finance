# Assistente de IA (chat)

Responder perguntas sobre as finanças usando os dados do usuário. Módulo opcional, desligado por padrão.

## Onde fica

- `apps/api/src/services/ai.ts`, `aiUsage.ts`, `aiGuards.ts`, `aiPromptCache.ts`
- `apps/api/src/services/chatStream.ts`, `chatThread.ts`, `chatAlerts.ts`, `chatSuggestions.ts`, `chatRecap.ts`, `chatFollowUps.ts`, `chatBlocks.ts`
- `apps/api/src/services/finance/tools.ts`, `finance/context.ts`, `routes/chat.ts`

## Regras

### Provedor
- Principal (`AI_PROVIDER`) e reserva (`AI_FALLBACK_PROVIDER`): OpenAI, Anthropic ou Google, cada um com modelo padrão. O chat fica disponível se pelo menos um tiver chave. Se o modelo falha, tenta o próximo da lista (`getChatModelCandidates`). Ver [ADR 0010](../adr/0010-ia-multi-provedor-com-vercel-ai-sdk.md).

### Limites
- Cota mensal de tokens por usuário, padrão 300.000, zerada quando muda o mês. Cota estourada responde 429 com os dados da cota (`aiUsage.ts`).
- Uma resposta por vez por usuário: segunda mensagem durante a resposta responde 429 (`tryAcquireStreamLock`, trava em memória).
- Regenerar só 5 s depois da última resposta (`assertRegenerateCooldown`).
- Por resposta: no máximo 6 passos e 6 chamadas de ferramenta; chamada repetida com os mesmos argumentos vem do cache; limite de 90 s (`aiGuards.ts`).
- Mensagem de 1 a 4000 caracteres; histórico enviado ao modelo com até 40 mensagens; título da conversa é a primeira mensagem cortada em 60 caracteres.

### Ferramentas e contexto
- Ferramentas: `getTransactions`, `getSpendingByCategory`, `getBalanceSummary` (`finance/tools.ts`).
- Cache de prompt: parte fixa separada da parte que muda, chave `prefixo-escopo-hash8`, ligado por padrão (`aiPromptCache.ts`).
- Conversa pode ter uma `contextKey` única por usuário: assim existem a conversa de recap fixa da casa e uma por pessoa.

### Alertas (`chatAlerts.ts`)
- Comparações da arena (com 2 pessoas ou mais), mês negativo, insights do mês e aviso de sync com mais de 24 h. Sem contas conectadas, não há alerta.

## Pontos de atenção

- A trava de uma resposta por vez fica em memória e não vale com mais de uma instância da API.
- O cadastro aberto deixa qualquer pessoa gastar a chave de IA do dono; por isso o deploy no Coolify vem com `ALLOW_REGISTRATION=false` ([Contas e autenticação](contas-e-autenticacao.md)).

## Relacionados

- [Transações e categorias](transacoes-e-categorias.md) (a IA também classifica)
- [Dashboard](dashboard.md) (arena)
