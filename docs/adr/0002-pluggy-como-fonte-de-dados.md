# 0002. Pluggy (Open Finance) como fonte dos dados bancários

- **Status:** Aceita
- **Data:** 2026-06 (primeira migração, registrada em 2026-12-02)

## Contexto

Lançar transações à mão não se sustenta. O app precisa de saldos, extratos, faturas e investimentos de vários bancos e de várias pessoas da casa.

## Decisão

Usar a Pluggy como agregador de Open Finance: `pluggy-sdk` na API e o widget `react-pluggy-connect` no web. A sync é idempotente por upsert, com os ids da Pluggy únicos nas tabelas, e é disparada na conexão, por webhook e por um agendador.

## Consequências

- Os dados chegam sozinhos, mas com as manias da fonte: lançamentos pendentes que viram confirmados, faturas publicadas com atraso, saldo do cartão que é limite usado. Daí a reconciliação e as faturas montadas pelo app ([Open Finance](../regras/open-finance-pluggy.md), [Cartão e faturas](../regras/cartao-e-faturas.md)).
- Não há lançamento manual: conta sem Open Finance fica de fora.
- Dependência de um SaaS com credenciais próprias; sem elas, o resto do app funciona e só a sync para.

## Evidência no código

`apps/api/src/services/pluggy.ts`, `pluggyReconcile.ts`, `syncScheduler.ts`, `routes/connections.ts`; campos `pluggy*Id @unique` em `schema.prisma`.
