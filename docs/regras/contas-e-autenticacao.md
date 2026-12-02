# Contas, login, pessoas e módulos

Cadastro e login do usuário, sessão, as pessoas da casa, os módulos opcionais e os ajustes.

## Onde fica

- `apps/api/src/auth.ts`, `apps/api/src/routes/auth.ts`, `routes/people.ts`, `routes/settings.ts`, `services/userSettings.ts`
- `packages/shared/src/registration.ts`, `appModules.ts`, `index.ts` (schemas de registro, login e pessoa)

## Regras

### Sessão
- Senha guardada com argon2.
- A sessão é um JWT de 7 dias no cookie `finance_token`, httpOnly, `sameSite=lax`, com `secure` só em produção (`signToken`, `setAuthCookie`). Ver [ADR 0003](../adr/0003-sessao-jwt-em-cookie-httponly.md).
- A cada pedido, `authenticate` confere se o usuário ainda existe no banco; se não existe, apaga o cookie e responde 401.

### Cadastro e login
- Nome com 2 ou mais caracteres, e-mail válido, senha com 8 ou mais.
- E-mail repetido responde 409. Login errado responde 401 "Credenciais inválidas", sem dizer qual campo errou.
- `ALLOW_REGISTRATION` vazio ou ausente deixa o cadastro aberto. Os valores `false`, `0`, `no`, `nao`, `não` e `off` fecham, sem diferenciar maiúsculas; qualquer outro valor deixa aberto (`parseAllowRegistration`, com teste). Fechado, o registro responde 403, e `GET /api/auth/registration` avisa a tela.

### Pessoas
- Pessoa pertence a um usuário e tem nome, parentesco opcional, `paydayDay` (1 a 31, opcional) e `paydayCycleAnchor` (`end` por padrão, ou `start`). Ver [Ciclo e intervalos](ciclo-e-intervalos.md).
- Apagar uma pessoa apaga em cascata as conexões, contas e transações dela.
- Todo acesso filtra pelo dono (`person.userId` igual ao usuário da sessão). Recurso de outro usuário responde 404, não 403.

### Módulos e ajustes
- Módulos opcionais: `investments` e `assistant`, os dois desligados por padrão. Início, Compromissos e Ajustes aparecem sempre.
- O JSON de módulos salvo ignora ids desconhecidos e valores que não são booleanos; o patch muda só o módulo enviado e recusa id desconhecido (`appModules.ts`, com testes).
- Ajustes guardam `paydayDay` do usuário, `includeInvestmentsInNetWorth` (padrão ligado), tema (`default` ou `comfy`), widgets do painel e módulos.

## Pontos de atenção

- A API não bloqueia `/api/chat` nem `/api/investments` com o módulo desligado; só o front esconde a rota *(inferido)*.
- O cálculo de ciclo usa o `paydayDay` de cada pessoa; o `paydayDay` do usuário parece legado *(inferido)*.

## Relacionados

- [Dashboard](dashboard.md) (widgets)
- [Assistente de IA](assistente-ia.md) (módulo `assistant`)
- [Investimentos](investimentos.md) (módulo `investments`)
