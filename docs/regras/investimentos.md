# Investimentos

Carteira, alocação e rendimento das aplicações conectadas pela Pluggy. Módulo opcional, desligado por padrão.

## Onde fica

- `packages/shared/src/investments.ts`, `investmentSources.ts`
- `apps/api/src/services/pluggy.ts` (`syncInvestments`), `services/finance/investmentPortfolio.ts`, `routes/investments.ts`

## Regras

- Corretora conectada (nomes como XP, Rico, BTG, Íon, ou "corretora") tem prioridade: os investimentos de banco da mesma pessoa são apagados na sync. Um item só de investimentos vence o banco que também tem investimentos (`isBrokerConnector`, `selectConnectionsForInvestments`).
- Deduplicação por código, depois ISIN, depois nome e tipo (`investmentDedupKey`).
- Posição com status `TOTAL_WITHDRAWAL` ou saldo até 0,01 fica de fora; aparecem as `ACTIVE` e `PENDING` (`isActiveInvestment`, `isDisplayableInvestment`).
- Lucro: `amountProfit`; sem ele, saldo − `amountOriginal`. No período, venda soma `netAmount − amount` e compra subtrai (`computePositionProfit`, `computePeriodInvestmentProfit`).
- Posição desatualizada: mais de 30 dias sem atualização na instituição, contados até a última sync (`isStaleInvestmentPosition`).
- Entram no patrimônio só com `includeInvestmentsInNetWorth` ligado ([Dashboard](dashboard.md)).

## Pontos de atenção

- Conector sem investimentos não dá erro: a falha é engolida em silêncio em `pluggy.ts`.

## Relacionados

- [Open Finance](open-finance-pluggy.md)
- [Contas e autenticação](contas-e-autenticacao.md) (módulo `investments`)
