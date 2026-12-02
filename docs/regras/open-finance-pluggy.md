# Open Finance (Pluggy) e sincronização

Conectar bancos pela Pluggy e manter contas, faturas, transações e investimentos sincronizados.

## Onde fica

- `apps/api/src/services/pluggy.ts`, `pluggyReconcile.ts` (com teste), `syncScheduler.ts`, `routes/connections.ts`
- `packages/shared/src/syncSchedule.ts` (com teste)

## Regras

### Conexão
- A conexão (`BankConnection`) pertence a uma pessoa. `POST /api/connections` faz upsert pelo `pluggyItemId` (dá para mover o item para outra pessoa) e já sincroniza.
- Sem `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET`, o pedido de connect-token responde 503.

### Sincronização (`runSyncConnection`)
- Traz o item, as contas (com os dados de crédito no cartão), as faturas publicadas e o extrato dos últimos 365 dias; depois os investimentos; grava `lastSyncedAt`.
- Em seguida dispara o casamento de parcelas e o pipeline de contas fixas ([Compromissos](compromissos-e-contas-fixas.md)) e a categorização ([Transações e categorias](transacoes-e-categorias.md)).
- Pedidos simultâneos de sync da mesma conexão (botão, webhook, agendador) recebem a mesma execução em andamento (`inFlightSyncs`).
- Compra em moeda estrangeira usa `amountInAccountCurrency`.

### Reconciliação (`pluggyReconcile.ts`)
- Um lançamento PENDING sai quando aparece um confirmado com o mesmo valor (tolerância 0,005), até 3 dias de distância e com pelo menos uma palavra de 3 letras ou mais em comum. Cada confirmado cobre um pendente só (`dropSupersededPending`).
- Lançamentos dos últimos 40 dias que a Pluggy deixou de devolver são apagados; se ela não devolveu nada, nada é apagado (`staleTransactionIds`).

### Agendador (`syncSchedule.ts`, `syncScheduler.ts`)
- Começa 30 s depois de a API subir e confere a cada 15 min.
- Sincroniza a conexão nunca sincronizada ou com a última sync há `SYNC_INTERVAL_HOURS` horas ou mais (padrão 6). Depois de uma falha, espera um intervalo inteiro.
- Intervalo 0 desliga; sem Pluggy configurada, fica inativo. Valor vazio, inválido ou negativo usa o padrão; fração é aceita.

### Webhook
- `POST /api/pluggy/webhook` é público. Se o `itemId` existe, sincroniza em segundo plano; responde sempre `{ok:true}`.

## Pontos de atenção

- O webhook não confere assinatura da Pluggy.
- A deduplicação de syncs fica em memória: com mais de uma instância da API, duas syncs da mesma conexão podem rodar juntas *(inferido)*.

## Relacionados

- [ADR 0002: Pluggy como fonte de dados](../adr/0002-pluggy-como-fonte-de-dados.md)
- [Investimentos](investimentos.md)
