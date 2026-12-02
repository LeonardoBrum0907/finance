# 0004. Ciclo da fatura como eixo do app, com intervalo único

- **Status:** Aceita
- **Data:** 2026-11-24

## Contexto

O mês do calendário não bate com a vida financeira da casa: o dinheiro do mês é decidido pela fatura do cartão e pelo salário. Antes, partes diferentes do app usavam períodos diferentes e os números divergiam.

## Decisão

O ciclo da fatura é o período principal do app e fecha quando a fatura é paga, não numa data fixa (pedido registrado em `billPaidDate.ts`, 24/11/2026). Existe um intervalo só, `bill:AAAA-MM` ou `month:AAAA-MM`, resolvido por uma função única para painel, lista e categorias.

## Consequências

- "Quanto ainda posso gastar" passa a ter uma resposta só.
- Saber quando a fatura foi paga vira regra central, com prioridade entre marcação manual, pagamento no cartão, débito na conta e pagamento assumido ([Cartão e faturas](../regras/cartao-e-faturas.md)).
- Uma regra legada de fatura paga (`isCreditBillAlreadyPaid`) ainda convive com a nova.

## Evidência no código

`packages/shared/src/billCycle.ts`, `billPaidDate.ts`, `interval.ts`, `apps/api/src/services/finance/interval.ts`; migração `20261124200000_card_bill_paid_mark`.
