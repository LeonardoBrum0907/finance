# Dashboard e resumo da casa

Mostrar o patrimônio e o ciclo de cada pessoa e da casa.

## Onde fica

- `packages/shared/src/dashboardWidgets.ts`, `householdCycleSummary.ts`, `transactions.ts` (com testes)
- `apps/api/src/routes/dashboard.ts`, `services/finance/householdCycleSummary.ts`, `householdComparison.ts`, `aggregates.ts`, `intervalDashboard.ts`

## Regras

### Widgets (`dashboardWidgets.ts`)
- Ligados por padrão: `net-worth`, `per-person`, `recent-transactions`. Desligados: `credit-cards`, `investments`.
- O widget de investimentos some com o módulo desligado, mesmo ligado. O card do ciclo da fatura aparece sempre.
- O id antigo `household-summary` vira `net-worth` mais `per-person`.
- `/api/dashboard` só é buscado quando algum widget com `needsDetails` está ligado (`needsDashboardDetails`).

### Indicadores
- Patrimônio líquido = caixa − dívida do cartão + investimentos (só com `includeInvestmentsInNetWorth` ligado). Conta de investimento soma 0, porque o saldo dela entra pela carteira (`computeNetWorth`, `accountNetWorthContribution`).
- "Ainda meu neste período" = caixa + renda prevista − caixa pendente (`stillMineThisPeriod`).
- Poupado = renda − gastos; taxa de poupança = poupado / renda, nula sem renda (`cycleSaved`, `savingsRate`).

### Resumo da casa
- Só é somado quando todas as pessoas com payday configurado têm o mesmo dia e a mesma âncora (`isHouseholdPaydayAligned`). Pessoa sem payday não gera resumo.
- Ciclos navegáveis: histórico recente, o atual e os dois próximos. Chave inválida volta ao atual (`buildNavigableCycles`, `resolveSelectedCycleKey`).

### Arena
- Compara as pessoas na semana (últimos 7 dias contra os 7 anteriores), com notas de 0 a 100, lendo até 120 transações por conta (`buildHouseholdArena`).

## Relacionados

- [Ciclo e intervalos](ciclo-e-intervalos.md)
- [Cartão e faturas](cartao-e-faturas.md)
- [Investimentos](investimentos.md)
- [Contas e autenticação](contas-e-autenticacao.md) (módulos e ajustes)
