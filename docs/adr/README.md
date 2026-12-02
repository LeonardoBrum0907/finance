# Decisões de arquitetura (ADRs)

Um ADR (Architecture Decision Record) registra uma decisão importante: o contexto, o que foi decidido e o que isso custa. É curto, um arquivo por decisão, e não se reescreve: se a decisão mudar, cria-se um ADR novo que substitui o antigo e muda o status do antigo para "Substituída por ADR NNNN".

Os ADRs de 0001 a 0010 foram escritos em 2026-12-02, depois do fato, a partir do que o código mostra. Onde o motivo não está escrito no código, o texto diz isso.

| Nº | Decisão | Status |
|---|---|---|
| [0000](0000-modelo.md) | Modelo para novos ADRs | Modelo |
| [0001](0001-monorepo-com-regras-no-pacote-shared.md) | Monorepo pnpm com as regras de negócio no `packages/shared` | Aceita |
| [0002](0002-pluggy-como-fonte-de-dados.md) | Pluggy (Open Finance) como fonte dos dados bancários | Aceita |
| [0003](0003-sessao-jwt-em-cookie-httponly.md) | Sessão JWT em cookie httpOnly, na mesma origem | Aceita |
| [0004](0004-ciclo-da-fatura-como-eixo.md) | Ciclo da fatura como eixo do app, com intervalo único | Aceita |
| [0005](0005-deploy-no-coolify-com-banco-separado.md) | Deploy no Coolify, com o Postgres como recurso separado | Aceita |
| [0006](0006-remocao-de-orcamentos-e-metas.md) | Remoção de orçamentos, metas e planos | Aceita |
| [0007](0007-classificacao-em-camadas-com-cache.md) | Categorização em camadas: usuário, cache, regras e IA | Aceita |
| [0008](0008-documentacao-em-markdown-no-repositorio.md) | Documentação em Markdown no repositório, aberta no Obsidian | Proposta |
| [0009](0009-contas-gerenciadas-sobre-modelos-antigos.md) | Contas gerenciadas como camada única sobre os modelos antigos | Aceita |
| [0010](0010-ia-multi-provedor-com-vercel-ai-sdk.md) | IA com vários provedores pelo Vercel AI SDK | Aceita |

Novo ADR: copie o [modelo](0000-modelo.md), use o próximo número e acrescente a linha nesta tabela.
