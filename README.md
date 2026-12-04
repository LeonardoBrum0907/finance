# Finanças — Controle Financeiro com Open Finance e IA

App pessoal full-stack em TypeScript para acompanhar suas finanças via Open Finance
(usando a [Pluggy](https://pluggy.ai)), com um assistente de IA que tem contexto das
suas contas e suporte a múltiplas pessoas por usuário (ex.: você + cônjuge).

## Funcionalidades

- Registro e login (e-mail/senha, sessão via cookie httpOnly).
- Cadastro de várias pessoas por usuário.
- Conexão de contas bancárias via Open Finance (widget da Pluggy).
- Painel com saldo consolidado, saldo por pessoa, contas e extrato recente.
- Chat com IA (provider configurável: OpenAI, Anthropic ou Google) usando seus dados como contexto.

## Stack

- **Monorepo**: pnpm workspaces (`apps/web`, `apps/api`, `packages/shared`).
- **Frontend**: React + Vite + TypeScript + Tailwind + React Router + TanStack Query.
- **Backend**: Fastify + Prisma + PostgreSQL.
- **Open Finance**: `pluggy-sdk` (backend) + `react-pluggy-connect` (frontend).
- **IA**: Vercel AI SDK (`ai`) com providers `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`.

## Pré-requisitos

- Node.js 20+
- pnpm 9+ (`npm install -g pnpm`)
- Docker (para o PostgreSQL)
- Credenciais da Pluggy (crie uma conta em https://dashboard.pluggy.ai e pegue `CLIENT_ID` / `CLIENT_SECRET`)
- Uma chave de API de IA (OpenAI, Anthropic ou Google)

## Setup local

```bash
# 1. Instalar dependências
pnpm install

# 2. Subir o PostgreSQL
pnpm db:up

# 3. Configurar variáveis de ambiente da API
cp apps/api/.env.example apps/api/.env
#   edite apps/api/.env e preencha JWT_SECRET, PLUGGY_* e a chave de IA

# 4. Gerar o Prisma Client e aplicar as migrações
pnpm db:generate
pnpm db:migrate

# 5. Rodar API + Web em paralelo
pnpm dev
```

- Frontend: http://localhost:5173
- API: http://localhost:3333

O Vite faz proxy de `/api` para a API, então o cookie de sessão funciona na mesma origem.

## Variáveis de ambiente (API)

Veja `apps/api/.env.example`. Principais:

| Variável | Descrição |
| --- | --- |
| `DATABASE_URL` | Conexão Postgres |
| `JWT_SECRET` | Segredo para assinar a sessão (use um valor aleatório longo) |
| `WEB_ORIGIN` | Origem do frontend (CORS) |
| `ALLOW_REGISTRATION` | `false` fecha o cadastro de contas novas (vazio ou `true` deixa aberto) |
| `PLUGGY_CLIENT_ID` / `PLUGGY_CLIENT_SECRET` | Credenciais da Pluggy |
| `AI_PROVIDER` | `openai`, `anthropic` ou `google` |
| `AI_MODEL` | Opcional; usa um padrão por provider se vazio |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_GENERATIVE_AI_API_KEY` | Chave do provider escolhido |
| `MCP_ENABLED` | `true` liga o servidor MCP para apps de IA (padrão desligado) |
| `MCP_PUBLIC_URL` | Endereço público do app para o OAuth do MCP (padrão `WEB_ORIGIN`; https em produção) |

## IA (servidor MCP)

Com `MCP_ENABLED=true`, a API responde em `/mcp` como servidor MCP (Streamable HTTP, sem
sessão), para conectar o Finance ao Claude ou a outro app de IA. O código fica em
`apps/api/src/mcp/`: um hook `onRequest` do Fastify entrega `/mcp`, `/authorize`, `/token`,
`/register`, `/revoke` e `/.well-known/oauth-*` ao Express do SDK do MCP. O nginx do `web`
(e o proxy do Vite em dev) encaminham esses caminhos para a API, então o endereço do
conector é `https://<seu domínio>/mcp`.

- **Acesso:** OAuth 2.1 com registro dinâmico. A tela de login pede e-mail e senha do
  Finance e tem uma caixa que libera a escrita. Sem ela a chave só tem `finance:read`, e as
  ferramentas que gravam nem aparecem. Chave de acesso dura 1 hora; a de renovação, 30 dias,
  e vale uma vez. Só o hash fica no banco. Cinco senhas erradas travam o e-mail e o IP por
  15 minutos.
- **Por usuário:** a chave guarda o `userId` e toda consulta filtra por ele.
- **Leitura:** `listar_pessoas_e_contas`, `resumo_do_ciclo`, `listar_transacoes`, `ver_transacao`,
  `gastos_por_categoria`, `faturas_dos_cartoes`, `listar_compromissos`, `contas_a_vencer`,
  `listar_categorias`, `listar_lixeira` e `simular_compra` (só calcula, não grava).
- **Escrita:** `criar/editar/excluir/restaurar_transacao`, `criar/editar/excluir/restaurar_compromisso`,
  `marcar/desmarcar_fatura_paga` e `sincronizar_contas` (busca agora na Pluggy; pula a conta manual
  e a conexão sincronizada há menos de 5 minutos).
- **Lançamentos manuais** ficam numa conta "Lançamentos manuais" por pessoa
  (`pluggyItemId` `manual:<personId>`), que a sincronização da Pluggy pula. Transação do banco
  não é criada nem apagada: só muda categoria e observação, e "excluir" a oculta (`trashedAt`).
- **Salvaguardas:** exclusão em dois passos (prévia, depois código de confirmação de 5 minutos,
  de uso único e para um item só); lixeira de 30 dias para lançamentos manuais e compromissos;
  sem exclusão em lote; cada escrita registrada em `McpAuditLog`; chave de idempotência nas
  criações; 60 alterações por hora; respostas sem número de conta nem ids da Pluggy; descrições
  do extrato (como a de um PIX) vão em campo próprio e as instruções do servidor mandam a IA
  tratá-las como dado.

## Como conectar uma conta

1. Cadastre uma pessoa na aba **Pessoas**.
2. No **Painel**, escolha a pessoa e clique em **Conectar conta bancária**.
3. O widget da Pluggy abre; selecione o banco e dê o consentimento.
   - O widget está com `includeSandbox`, então em ambiente de testes você pode usar
     os conectores de sandbox da Pluggy (ex.: "Pluggy Bank") para simular dados.
4. Ao finalizar, a conta é sincronizada (saldos e extrato dos últimos 365 dias).

## Sincronização

- Sync inicial acontece ao conectar.
- Re-sincronize manualmente em **Pessoas → Sincronizar**.
- O endpoint `POST /api/pluggy/webhook` recebe eventos da Pluggy e re-sincroniza.
  Em produção, configure essa URL no dashboard da Pluggy.

## Deploy em VPS (Docker Compose)

Há dois caminhos. Nos dois, o nginx do `web` serve o frontend e faz proxy de `/api`
para a API (mesma origem → cookie de sessão funciona).

### 1) Postgres na própria VPS (recomendado se você já sobe o banco à parte)

```bash
git clone https://github.com/LeonardoBrum0907/finance.git
cd finance
cp .env.deploy.example .env
# edite .env: JWT_SECRET, DATABASE_URL, WEB_ORIGIN, Pluggy, chaves de IA

# Postgres acessível a partir dos containers (ex.: na VPS em 5432):
# DATABASE_URL=postgresql://finance:SENHA@host.docker.internal:5432/finance?schema=public

docker compose --profile full up -d --build
```

Garanta que o Postgres aceite conexões da bridge do Docker (e que o user/db existam).

### 2) Postgres + app tudo no Compose

```bash
cp .env.deploy.example .env
# em .env use DATABASE_URL com host `db` e a mesma senha do POSTGRES_PASSWORD
docker compose --profile with-db --profile full up -d --build
```

- Web: porta `8080` (ou `WEB_PORT`)
- A API aplica migrações no start (`prisma migrate deploy`)
- Volume `finance-db-data` persiste o banco na opção 2

> Cookies: em `NODE_ENV=production` o cookie usa `secure: true` → precisa de **HTTPS**
> (Caddy/nginx/Cloudflare na frente). Para teste rápido em HTTP puro:
> `NODE_ENV=development` no `.env`.

Webhook Pluggy em produção: `https://SEU_DOMINIO/api/pluggy/webhook`.

### 3) Coolify

Use `docker-compose.coolify.yml` (build pack Docker Compose). Ele não publica
portas nem sobe banco: o Postgres é um recurso separado do Coolify (com backup
agendado), então ligue **Connect to Predefined Network** na aplicação para a
API alcançar o banco. O domínio vai só no serviço `finance-web` (porta 80); o
nginx dele repassa `/api` para `finance-api:3333` (variável `API_UPSTREAM`).
Obrigatórias: `DATABASE_URL` (URL interna do banco), `JWT_SECRET` e
`WEB_ORIGIN`. `ALLOW_REGISTRATION` vem `false` nesse arquivo.

## Estrutura

```
apps/
  api/    Fastify + Prisma + Pluggy + IA
  web/    React + Vite + Tailwind
packages/
  shared/ Tipos e schemas (zod) compartilhados
docker-compose.yml
```

## Scripts úteis (raiz)

| Comando | Ação |
| --- | --- |
| `pnpm dev` | Roda API e Web em paralelo |
| `pnpm dev:api` / `pnpm dev:web` | Roda só um deles |
| `pnpm db:up` / `pnpm db:down` | Sobe/derruba o Postgres |
| `pnpm db:migrate` | Cria/aplica migração de desenvolvimento |
| `pnpm db:studio` | Abre o Prisma Studio |
| `pnpm build` | Builda todos os pacotes |
