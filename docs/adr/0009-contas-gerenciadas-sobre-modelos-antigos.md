# 0009. Contas gerenciadas como camada única sobre os modelos antigos

- **Status:** Aceita
- **Data:** 2026-07-12 (migração `managed_accounts`, registrada em 2026-12-02)

## Contexto

Contas fixas (`RecurringBill`), parcelamentos (`PaymentCommitment`) e simulações (`SimulationScenario`) nasceram como modelos separados, mas a projeção dos ciclos precisa tratar todos como "saídas futuras".

## Decisão

Criar `ManagedAccount`, uma visão única com três tipos (`fixed_recurring`, `installment_plan`, `simulation`), espelhada dos modelos antigos pelos campos `legacy*Id`, em vez de migrar tudo de uma vez.

## Consequências

- A projeção lê um modelo só ([Compromissos e contas fixas](../regras/compromissos-e-contas-fixas.md)).
- Os dados ficam duplicados entre o modelo antigo e o espelho, e as funções `syncFrom*` precisam rodar sempre que o antigo muda.
- Tirar os modelos antigos um dia exige migrar quem ainda grava neles *(inferido)*.

## Evidência no código

`apps/api/src/services/finance/managedAccounts.ts` (`syncFrom*`, `backfillManagedAccounts`), `packages/shared/src/managedAccounts.ts`.
