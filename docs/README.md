# Documentação do Finance

Índice da documentação do app. A pasta `docs/` é um cofre do Obsidian e também é lida pelo GitHub e por agentes de IA: tudo em Markdown, com links Markdown comuns. Como abrir no Obsidian: [obsidian.md](obsidian.md).

## Comece por aqui

- [Arquitetura](arquitetura.md): visão geral do monorepo, do fluxo de dados e do deploy.
- [Decisões de arquitetura (ADRs)](adr/README.md): por que as coisas são como são.

## Regras de negócio por módulo

Cada arquivo diz para que o módulo serve, onde ele fica no código e as regras que não podem quebrar. O que foi deduzido, e não visto escrito no código ou nos testes, está marcado como *(inferido)*.

| Módulo | Arquivo |
|---|---|
| Contas, login, pessoas e módulos | [contas-e-autenticacao.md](regras/contas-e-autenticacao.md) |
| Open Finance (Pluggy) e sincronização | [open-finance-pluggy.md](regras/open-finance-pluggy.md) |
| Transações e categorias | [transacoes-e-categorias.md](regras/transacoes-e-categorias.md) |
| Payday, ciclo e intervalos | [ciclo-e-intervalos.md](regras/ciclo-e-intervalos.md) |
| Cartão de crédito e faturas | [cartao-e-faturas.md](regras/cartao-e-faturas.md) |
| Compromissos, contas fixas e contas gerenciadas | [compromissos-e-contas-fixas.md](regras/compromissos-e-contas-fixas.md) |
| Dashboard e resumo da casa | [dashboard.md](regras/dashboard.md) |
| Investimentos | [investimentos.md](regras/investimentos.md) |
| Simulações | [simulacoes.md](regras/simulacoes.md) |
| Assistente de IA (chat) | [assistente-ia.md](regras/assistente-ia.md) |

## Outros documentos

- [Catálogo de controle financeiro](financeiro-catalogo.md): backlog de ideias de produto, não é especificação. Escrito antes da remoção de orçamentos e metas ([ADR 0006](adr/0006-remocao-de-orcamentos-e-metas.md)), então os itens de orçamento, metas e planos marcados como feitos ou parciais não existem mais no código.

## Como manter

A regra está no [CLAUDE.md](../CLAUDE.md): mudou o comportamento de um módulo, atualize o arquivo de regras dele no mesmo pull request. Decisão nova de arquitetura vira um ADR novo a partir do [modelo](adr/0000-modelo.md).
