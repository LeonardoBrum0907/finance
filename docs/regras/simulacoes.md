# Simulações

Testar compras e planos e ver o impacto nos próximos ciclos.

## Onde fica

- `packages/shared/src/simulation.ts`, `simulationScenario.ts` (com testes)
- `apps/api/src/services/finance/simulationScenarios.ts`, `routes/simulations.ts`

## Regras

- Tipos: `single_purchase`, `installments`, `recurring_expense`, `save_for_goal`, `invest`. Status: `draft`, `active`, `completed`, `converted`, `archived`.
- Valor sempre positivo, de 2 a 48 parcelas, duração de 1 a 120 meses.
- Pix ou débito: uma parcela só, na data, saindo do caixa. Crédito à vista vai para a fatura. Crédito parcelado divide o valor e põe o resto na última parcela (`buildInstallmentSchedule`, `isCashLikeSimulatedPayment`).
- Despesa recorrente: saída mensal pela duração, padrão 12 meses. `invest` mensal repete o valor todo mês. `save_for_goal` divide o valor pela duração. `lump_sum` é uma saída só (`payloadToSimulatedPurchase`).
- Compra parcelada no crédito não reduz a sobra do ciclo, porque vai para a fatura.
- Concluir só vale para cenários `active` ou `draft`, e pode ligar uma transação ou uma transação de investimento do próprio usuário (`completeScenario`).
- Sugestão de transação para concluir: até 5% de diferença no valor (ou R$ 1), até 14 dias de distância, pontos extras por valor exato, mesma data e descrição parecida; no máximo 20 sugestões (`suggestTransactionMatches`).
- Cenário ativo entra na projeção como conta gerenciada do tipo `simulation` ([Compromissos](compromissos-e-contas-fixas.md)).

## Pontos de atenção

- `interestRate` é aceito e guardado, mas não entra em nenhuma conta *(inferido)*.
- A rota web `/simulador` redireciona para `/compromissos` (`apps/web/src/App.tsx`).

## Relacionados

- [Cartão e faturas](cartao-e-faturas.md)
- [Ciclo e intervalos](ciclo-e-intervalos.md)
