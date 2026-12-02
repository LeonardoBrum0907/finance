# Transações e categorias

Pôr cada lançamento na categoria certa e separar o que é gasto de verdade do que é só movimentação entre contas próprias.

## Onde fica

- `packages/shared/src/categories.ts`, `categoryGroups.ts`, `transactions.ts`, `internalTransfers.test.ts`
- `apps/api/src/services/categoryPipeline.ts`, `categoryClassifier.ts`, `categoryMapping.ts`, `transactionCategory.ts`, `routes/transactions.ts`

## Regras

### Categoria efetiva
- Ordem: a escolha do usuário (`userCategory`), depois `category`, depois a tradução da categoria da Pluggy (`resolveTransactionCategory`).

### Pipeline de classificação (`processSyncedTransactions`)
1. Com `userCategory`, nunca é reclassificada.
2. Se bate com um padrão do cache `CategoryMapping`, fica com confiança 0,9.
3. Senão, valem as regras fixas por texto da descrição (`applyDescriptionCategoryRules`).
4. Se a categoria é genérica (Outros, Sem categoria, Compras, Serviços e as demais de `GENERIC_CATEGORIES`) e há IA configurada, vai para a IA com confiança provisória 0,3.

- O padrão do cache é `merchant:<nome>` ou, sem estabelecimento, `desc:<descrição normalizada sem datas dd/mm, até 120 caracteres>`. A busca tenta o estabelecimento antes da descrição.
- A IA classifica em lotes de 20. Resposta fora da taxonomia vira "Outros". Com confiança 0,7 ou mais, grava o padrão no cache com origem `ai`.
- Quando o usuário troca a categoria, grava `userCategory` com confiança 1 e cria ou atualiza o padrão no cache com origem `user`.
- `POST /api/transactions/recategorize` reprocessa até 500 transações sem `userCategory` que estão sem categoria, em "Outros", em "Sem categoria", com confiança abaixo de 0,7 ou com origem `rules`/`pluggy`.

Ver [ADR 0007](../adr/0007-classificacao-em-camadas-com-cache.md).

### Sinal e fluxo de caixa (`transactions.ts`)
- Na conta corrente, valor negativo é saída. No cartão, valor positivo é compra (`isTransactionOutflow`).
- No fluxo de caixa (`countsTowardCashFlow`):
  - no cartão, só compras contam;
  - na conta, ficam de fora transferência de mesma titularidade (pela categoria ou pelo nome da pessoa na descrição), pagamento de fatura, a perna Pix paga no crédito e "Investimento automático";
  - "pagaleve" nunca conta como pagamento de fatura.
- Transferência interna sem marcação do banco (`findInternalTransferIds`): uma saída e uma entrada de mesmo valor, da mesma pessoa, em contas diferentes, até 1 dia de distância no fuso de São Paulo, com pelo menos um lado parecendo transferência. Cartão, investimento e Salário não entram no pareamento. Transferência para outra pessoa da família continua contando.

### Gráfico
- O painel junta as categorias em 12 grupos (`DASHBOARD_CATEGORY_GROUPS`, `groupCategoryForDashboard`).

## Relacionados

- [Open Finance](open-finance-pluggy.md) (de onde vêm os lançamentos)
- [Ciclo e intervalos](ciclo-e-intervalos.md) (salário e renda extra)
- [Assistente de IA](assistente-ia.md) (provedor usado na classificação)
