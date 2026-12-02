# Cartão de crédito e faturas

Organizar o mês em torno da fatura e responder "quanto ainda posso gastar".

## Onde fica

- `packages/shared/src/creditBill.ts`, `billCycle.ts`, `billCycleTransactions.ts`, `cardPaymentDate.ts`, `cardBillFromCharges.ts`, `billPaidDate.ts`, `cardInstallments.ts` (com testes)
- `apps/api/src/services/finance/billCycles.ts`, `billPaidMarks.ts`, `creditCardBills.ts`, `derivedCardBills.ts`
- `apps/api/src/routes/billCyclePayments.ts`, `routes/connections.ts` (`PATCH /api/accounts/:id`)

## Regras

### Vencimento e fechamento
- Prioridade: o valor informado pelo usuário (`billDueDay`, `billCloseDay`), depois a última fatura gravada, depois a data da Pluggy. Sem fechamento, usa o vencimento menos 7 dias (`resolveStatementDays`, `inferCloseDay`).
- Só cartão aceita esse ajuste; outra conta responde 400.

### Em que fatura cai a compra
- Vale o mês da fatura informado pela Pluggy (`billForecastMonth`). Sem ele, compra depois do fechamento vai para a fatura seguinte (`cardChargeDueDateKey`).

### Faturas montadas pelo app (`cardBillFromCharges.ts`, `derivedCardBills.ts`)
- Fatura fechada que a Pluggy ainda não publicou é montada somando as compras do mesmo `billId` e gravada com origem `transactions`. O pagamento da fatura anterior dentro do grupo sai da soma.
- O grupo cujo fechamento não chegou é a fatura aberta.
- Quando a Pluggy publica, a fatura dela substitui a montada.
- O saldo do cartão na Pluggy é limite usado e nunca é tratado como fatura a pagar.

### Quando a fatura foi paga (`billPaidDate.ts`)
Por prioridade:
1. marcação manual;
2. crédito de pagamento no próprio cartão;
3. débito na conta corrente;
4. "assumida" no vencimento, se 10 dias depois dele nada apareceu.

Pagamentos parciais somam; a fatura conta como paga com 95% coberto. Só valem pagamentos até 30 dias depois do fechamento.

### Ciclo da fatura (`billCycle.ts`)
- O ciclo do mês só fecha quando todas as faturas daquele mês estão pagas, no dia da última. Mês sem fatura fecha no vencimento. Sem pagamento, vai até o vencimento, ou até hoje se o vencimento já passou (`resolveCyclePaid`, `cyclePeriodEnd`).
- O ciclo vai do dia seguinte ao fim do anterior até o pagamento. São montados 3 ciclos passados e 2 futuros.
- Num ciclo não pago: disponível = sobra anterior + salários até o fim − saídas de caixa; sobra = disponível − fatura. A sobra passa para o ciclo seguinte.
- Salário que cai até 7 dias depois do vencimento gera aviso.
- Em ciclo pago, o saldo de fechamento é reconstruído a partir do saldo de hoje (`buildBillCycles`, `cycleMoney`, `closingBankBalance`).

### Marcar fatura como paga
- Grava `CardBillPaidMark` (único por cartão e mês) com a data de hoje, só nas faturas do mês que o app ainda não viu pagas. O DELETE desfaz. Mês em formato inválido responde 400.

### Parcelas
- Parcela no cartão só conta como paga quando a fatura dela vence (`isCardInstallmentPaid`).

## Pontos de atenção

- Regra legada ainda no código: débito que cobre 85% ou mais da fatura, até 14 dias do vencimento, conta como fatura paga (`isCreditBillAlreadyPaid`). Convive com a regra nova de `billPaidDate.ts`.

## Relacionados

- [ADR 0004: ciclo da fatura como eixo](../adr/0004-ciclo-da-fatura-como-eixo.md)
- [Ciclo e intervalos](ciclo-e-intervalos.md)
- [Compromissos e contas fixas](compromissos-e-contas-fixas.md)
