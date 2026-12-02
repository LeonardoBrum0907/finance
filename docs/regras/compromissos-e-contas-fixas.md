# Compromissos, contas fixas e contas gerenciadas

Acompanhar parcelamentos, assinaturas e contas recorrentes, e projetar essas saídas nos próximos ciclos.

## Onde fica

- `packages/shared/src/commitments.ts`, `recurringBills.ts`, `variableRecurringBills.ts`, `managedAccounts.ts`, `cardInstallments.ts` (testes em `recurringBills`, `recurringDetection`, `variableRecurringBills`, `managedAccountsSchedule`)
- `apps/api/src/services/finance/commitments.ts`, `recurringBills.ts`, `recurringBillFromTransaction.ts`, `managedAccounts.ts`
- Rotas `commitments`, `recurringBills`, `managedAccounts`

## Regras

### Parcelamento manual (`PaymentCommitment`)
- Nasce de uma transação, com 2 a 120 parcelas. A 1ª já sai paga e ligada à transação, que não pode estar ligada a outro compromisso.
- A parcela vence no mesmo dia nos meses seguintes, ajustada ao fim do mês (`computeInstallmentDueDate`).
- Uma parcela pendente casa com uma transação quando: é saída da conta corrente, tem o mesmo valor (tolerância R$ 0,01), está até 3 dias do vencimento, tem o nome do recebedor na descrição e é a única candidata (`matchCommitmentInstallments`).
- Com todas as parcelas pagas ou puladas, o compromisso fica `completed`.
- Compras "n/m" do cartão viram compromissos `auto_detected`. Compromisso cancelado pelo usuário não volta.

### Conta fixa detectada (`recurringBills.ts`)
- Só saídas. Ficam de fora: pagamento de fatura, saque, IOF genérico, juros, encargos, estorno, parcelas n/m e transferências entre contas próprias.
- Transferência só vale se for para terceiros (Pix, TED ou boleto) e com valor estável dentro de 10% por 3 meses.
- Intervalo mensal de 25 a 40 dias; aceita um mês sem cobrança (41 a 70 dias) se a sequência tiver 3 cobranças ou mais.
- Tolerância de valor: 15% ou R$ 5, o que for maior (25% em assinaturas, contas fixas e serviços).
- Bastam 2 ocorrências; doações, igreja, alimentação, compras e transporte pedem 3.
- Descritores do mesmo serviço são juntados.

### Conta de valor variável (`variableRecurringBills.ts`)
- Mesma descrição todo mês, no máximo 2 cobranças por mês, em meses seguidos. O valor é o total do mês. Mercado e Pix para pessoas ficam de fora.

### Ciclo de vida
- Conta auto-detectada fica inativa depois de 2 vencimentos sem cobrança. Conta manual nunca fica inativa sozinha.
- É descartada se a conta bancária sumiu ou se o título parece parcela.
- Ordem do pipeline depois de cada sync (`runRecurringBillPipeline`): detectar contas fixas, detectar parcelas do cartão, casar ocorrências, desativar as velhas, gerar as ocorrências futuras.

### Contas gerenciadas (`ManagedAccount`)
- Visão única de três tipos: `fixed_recurring`, `installment_plan` e `simulation`, espelhada de `RecurringBill`, `PaymentCommitment` e `SimulationScenario` pelos campos `legacy*Id`. Ver [ADR 0009](../adr/0009-contas-gerenciadas-sobre-modelos-antigos.md).
- Só conta gerenciada ativa entra na projeção, com horizonte de 5 meses. Parcela pendente já ligada a uma transação não conta de novo.
- Conta fixa ou parcelamento vai para o cartão em que é cobrado; simulação usa a forma de pagamento escolhida (sem cartão escolhido, o primeiro).
- Compra planejada para hoje sai do caixa; conta fixa de hoje não entra, porque pode já ter saído.

## Relacionados

- [Cartão e faturas](cartao-e-faturas.md)
- [Simulações](simulacoes.md)
- [Ciclo e intervalos](ciclo-e-intervalos.md) (previsão)
