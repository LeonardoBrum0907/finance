# Arquitetura

App pessoal de controle financeiro para uma casa: várias pessoas por usuário, contas bancárias e cartões via Open Finance (Pluggy), um painel organizado pelo ciclo da fatura e um assistente de IA opcional.

## Peças

| Pacote | O que é | Tecnologia |
|---|---|---|
| `apps/web` | Front-end (SPA) | React, Vite, TypeScript, Tailwind, React Router, TanStack Query |
| `apps/api` | Back-end HTTP | Fastify, Prisma, PostgreSQL, `pluggy-sdk`, Vercel AI SDK |
| `packages/shared` | Regras de negócio puras, tipos e schemas (zod), com testes | TypeScript, `node:test` via `tsx --test` |

O `packages/shared` é o coração das regras: cálculos de ciclo, fatura, salário, contas fixas, simulação e intervalo moram lá como funções puras, usadas pela API e pelo web. Ver [ADR 0001](adr/0001-monorepo-com-regras-no-pacote-shared.md).

## Fluxo dos dados

```mermaid
flowchart LR
  pluggy[Pluggy Open Finance] -->|sync, webhook, agendador| api[API Fastify]
  api --> db[(PostgreSQL)]
  api --> pipe[Pipeline pós-sync: categorias, parcelas, contas fixas]
  shared[packages/shared: regras puras] --> api
  shared --> web[Web React]
  web -->|/api, mesma origem| api
  api -->|opcional| ia[Provedor de IA]
```

1. A pessoa conecta um banco pelo widget da Pluggy. A API grava a conexão e sincroniza na hora ([Open Finance](regras/open-finance-pluggy.md)).
2. Depois de cada sync roda o pipeline: categorização ([Transações e categorias](regras/transacoes-e-categorias.md)), detecção de parcelas e de contas fixas ([Compromissos](regras/compromissos-e-contas-fixas.md)).
3. O painel resolve o intervalo (ciclo da fatura ou mês) e monta os números com as funções do `shared` ([Ciclo e intervalos](regras/ciclo-e-intervalos.md), [Cartão e faturas](regras/cartao-e-faturas.md), [Dashboard](regras/dashboard.md)).
4. O chat, quando ligado, usa ferramentas que leem os mesmos dados ([Assistente de IA](regras/assistente-ia.md)).

## API

- Rotas em `apps/api/src/routes/*.ts`, uma por área (auth, people, connections, transactions, dashboard, commitments, recurringBills, managedAccounts, billCyclePayments, investments, simulations, settings, chat).
- Serviços em `apps/api/src/services/`, com os cálculos de finanças em `services/finance/`.
- Acesso sempre filtrado pelo dono: todo recurso passa por `person.userId` igual ao usuário da sessão.
- Variáveis obrigatórias: `DATABASE_URL` e `JWT_SECRET` (a API não sobe sem elas, `apps/api/src/env.ts`). Pluggy e IA são opcionais: sem as chaves, só a sync e o chat ficam indisponíveis.

## Banco

PostgreSQL com Prisma (`apps/api/prisma/schema.prisma`). As migrações ficam em `apps/api/prisma/migrations` e são aplicadas no start do container (`prisma migrate deploy`). Ids da Pluggy são únicos nas tabelas (`pluggy*Id @unique`), o que deixa a sync idempotente por upsert.

## Deploy

Front e back numa VPS, pelo Coolify, com `docker-compose.coolify.yml`: o serviço web (nginx) recebe o domínio e repassa `/api` para a API na rede interna, e o Postgres é um recurso separado do Coolify, com backup agendado. Ver [ADR 0005](adr/0005-deploy-no-coolify-com-banco-separado.md).

## Variáveis de ambiente da API (só nomes)

`DATABASE_URL`, `JWT_SECRET`, `PORT`, `WEB_ORIGIN`, `NODE_ENV`, `ALLOW_REGISTRATION`, `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `SYNC_INTERVAL_HOURS`, `AI_PROVIDER`, `AI_MODEL`, `AI_FALLBACK_PROVIDER`, `AI_FALLBACK_MODEL`, `AI_MONTHLY_TOKEN_BUDGET`, `AI_MAX_STEPS`, `AI_MAX_TOOL_CALLS`, `AI_REQUEST_TIMEOUT_MS`, `AI_REGENERATE_COOLDOWN_MS`, `AI_PROMPT_CACHE_ENABLED`, `AI_PROMPT_CACHE_KEY_PREFIX`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`.

## Testes

`pnpm test` na raiz roda os testes de todos os pacotes que têm script de teste. A maior parte das regras está testada em `packages/shared/src/*.test.ts`; a API tem testes em `apps/api/src/services/**/*.test.ts`.

## Pontos para revisar

Achados da leitura do código, sem mudança feita:

- O webhook `POST /api/pluggy/webhook` é público e não confere assinatura.
- Desligar um módulo (investimentos, assistente) só esconde a tela; a API não bloqueia as rotas *(inferido: não há checagem de módulo nas rotas)*.
- A trava de "uma resposta do chat por vez" e a deduplicação de syncs ficam em memória, o que pressupõe uma instância só da API.
- O README da raiz está atrás do código: não cita ciclo da fatura, compromissos, simulações, investimentos, módulos, agendador de sync nem as variáveis de IA novas.
