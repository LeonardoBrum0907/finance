# 0003. Sessão JWT em cookie httpOnly, na mesma origem

- **Status:** Aceita
- **Data:** anterior a 2026-12 (registrada em 2026-12-02)

## Contexto

O app é pessoal, com poucos usuários, e o front e a API são servidos pelo mesmo domínio.

## Decisão

Login por e-mail e senha (argon2), com um JWT de 7 dias num cookie httpOnly, `sameSite=lax` e `secure` em produção. O web chama a API em `/api` pela mesma origem: o Vite faz o proxy em desenvolvimento e o nginx do serviço web em produção.

## Consequências

- O token não fica exposto ao JavaScript da página.
- Em produção precisa de HTTPS, senão o cookie `secure` não volta.
- Cada pedido confere se o usuário ainda existe, então apagar o usuário derruba a sessão na hora.
- Não há revogação de um token específico antes de vencer, além de apagar o usuário *(inferido)*.

## Evidência no código

`apps/api/src/auth.ts`, `routes/auth.ts`, `apps/web/vite.config.ts`, `apps/web/nginx.conf.template`.
