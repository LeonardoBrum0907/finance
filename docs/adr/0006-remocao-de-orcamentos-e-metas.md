# 0006. Remoção de orçamentos, metas e planos

- **Status:** Aceita
- **Data:** 2026-11-26

## Contexto

O app tinha grupos de orçamento por categoria, metas com fontes e contribuições, planos e propostas de ação do chat. O motivo da remoção não está escrito no código; o que se vê é o produto se concentrando no ciclo da fatura, nos compromissos e nos módulos opcionais, que entraram na mesma semana.

## Decisão

Retirar orçamentos, metas e planos do produto e do banco.

## Consequências

- A migração apaga as tabelas `BudgetGroup`, `BudgetGroupMember`, `Goal`, `GoalSource`, `GoalContribution`, `Plan`, `PlanGoal` e `ChatActionProposal`, a coluna `User.defaultPeriodMode` e os vínculos `linkedGoalId`. Os dados dessas tabelas não voltam.
- Ficaram textos desatualizados: o `AGENTS.md` ainda cita budgets e goals como fluxos principais, e o [catálogo](../financeiro-catalogo.md) ainda os marca como feitos ou parciais.
- A simulação do tipo `save_for_goal` continua existindo, sem meta ligada.

## Evidência no código

`apps/api/prisma/migrations/20261126160000_remove_budgets_goals/migration.sql`.
