# 0005. Deploy no Coolify, com o Postgres como recurso separado

- **Status:** Aceita
- **Data:** anterior a 2026-12 (registrada em 2026-12-02)

## Contexto

O app roda numa VPS própria. Subir tudo à mão com Docker Compose funciona, mas deixa o backup do banco e o HTTPS por conta de quem opera.

## Decisão

Front e back na VPS pelo Coolify, com `docker-compose.coolify.yml` (build pack Docker Compose). O compose não publica portas nem sobe banco: o domínio vai só no serviço web (nginx), que repassa `/api` para a API na rede interna, e o Postgres é um recurso separado do Coolify, com backup agendado. O cadastro vem fechado (`ALLOW_REGISTRATION=false`).

## Alternativas consideradas

- `docker-compose.yml` com os profiles `full` e `with-db`: continua no repositório para rodar fora do Coolify.

## Consequências

- Backup e HTTPS ficam com o Coolify.
- A aplicação precisa de "Connect to Predefined Network" para a API alcançar o banco.
- As migrações rodam no start da API (`prisma migrate deploy`), então uma migração ruim derruba o boot.

## Evidência no código

`docker-compose.coolify.yml`, `docker-compose.yml`, `apps/api/Dockerfile`, `apps/web/nginx.conf.template`, seção "Coolify" do `README.md`.
