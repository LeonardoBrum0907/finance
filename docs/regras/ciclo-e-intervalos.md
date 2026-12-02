# Payday, ciclo e intervalos

Definir o período analisado e separar salário de renda extra.

## Onde fica

- `packages/shared/src/payday.ts`, `interval.ts`, `intervalFlow.ts`, `expectedSalary.ts`, `cycleForecast.ts` (todos com testes)
- `apps/api/src/services/finance/interval.ts`, `intervalDashboard.ts` (com teste)

## Regras

### Payday
- Âncora `end`: o payday é o último dia do ciclo (payday 25 visto em 24/jun termina em 25/jun). Âncora `start`: é o primeiro dia.
- Payday 31 em mês curto cai no último dia do mês (`getPaydayCycleEnd`, `getPaydayCycleStartKey`, `effectivePaydayInMonth`).

### Intervalo único
- Desde 24/11/2026 o app tem um intervalo só: `bill:AAAA-MM` (ciclo da fatura) ou `month:AAAA-MM` (mês do calendário). Painel, lista e categorias resolvem o intervalo pela mesma função (`resolveIntervalForUser`), para os números nunca divergirem.
- No intervalo de fatura, a compra no cartão entra pela fatura em que cai; no de mês, pela data da compra (`selectIntervalTransactions`).

Ver [ADR 0004](../adr/0004-ciclo-da-fatura-como-eixo.md).

### Soma do intervalo (`summarizeIntervalFlow`)
- Salário é a entrada com categoria Salário; qualquer outra entrada é renda extra.
- Pagamento de fatura e estorno no cartão ficam de fora.
- O progresso conta o dia de hoje como decorrido (`intervalProgress`).

### Salário
- Só conta como salário se cair até 2 dias do payday; salário adiantado é movido para o payday nos cálculos (`classifyIncome`, `alignSalaryDatesToPayday`).
- 13º: sai do salário pela descrição ou, em novembro e dezembro, comparando com a mediana dos meses anteriores (folga de 20%; pagamento sozinho abaixo de 60% do salário de referência conta como 13º; precisa de pelo menos 2 grupos de histórico). Vira categoria "Renda não recorrente" (`findThirteenthSalaryIndexes`, `markThirteenthSalaries`).
- Salário esperado: soma os lançamentos até 4 dias do mais recente. Salário com data futura dá o valor, mas não conta como recebido (`resolveExpectedSalary`).

### Previsão do ciclo (`cycleForecast.ts`)
- Se o salário ainda não caiu, usa o último salário dos 6 ciclos anteriores. Ciclo completo não tem projeção (`estimateSalaryForCycle`).
- Saldo de fechamento = realizado + renda prevista − saídas pendentes (contas fixas, parcelas, simulações e banco).
- O caixa pendente soma as faturas e tira as cobranças do cartão já cobertas por fatura publicada. Em ciclo futuro, gasto agendado antes do início é ignorado (`buildCycleForecastBlock`).

## Relacionados

- [Cartão e faturas](cartao-e-faturas.md)
- [Dashboard](dashboard.md)
- [Compromissos e contas fixas](compromissos-e-contas-fixas.md) (saídas pendentes)
