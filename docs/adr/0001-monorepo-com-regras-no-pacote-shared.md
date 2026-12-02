# 0001. Monorepo pnpm com as regras de negócio no `packages/shared`

- **Status:** Aceita
- **Data:** anterior a 2026-12 (registrada em 2026-12-02)

## Contexto

O mesmo número (sobra do ciclo, fatura, salário esperado) aparece no painel, na lista de transações e nas respostas da IA. Se cada lugar calcular do seu jeito, os números divergem.

## Decisão

Um monorepo pnpm com três pacotes: `apps/api`, `apps/web` e `packages/shared`. As regras de negócio são funções puras no `shared`, testadas com `node:test`, e usadas pela API e pelo web.

## Consequências

- Uma fonte só para cada cálculo; os comentários de `interval.ts` e `intervalFlow.ts` dizem isso explicitamente.
- As regras são testáveis sem banco nem rede (cerca de 25 arquivos de teste no `shared`).
- Mudar uma regra no `shared` afeta API e web ao mesmo tempo: precisa rodar `pnpm test` e o build dos dois.

## Evidência no código

`pnpm-workspace.yaml`, `packages/shared/src/*.ts` e `*.test.ts`, `packages/shared/package.json` (script `test`).
