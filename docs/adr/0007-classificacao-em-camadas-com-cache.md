# 0007. Categorização em camadas: usuário, cache, regras e IA

- **Status:** Aceita
- **Data:** 2026-06-26 (migração `transaction_category_ai`, registrada em 2026-12-02)

## Contexto

A categoria que vem da Pluggy é genérica demais ("Outros", "Compras", "Serviços") para o painel e para os compromissos. Chamar a IA para cada lançamento custa tokens e é lento.

## Decisão

Classificar em camadas, da mais barata para a mais cara: a escolha do usuário nunca é mexida; depois o cache de padrões aprendidos (`CategoryMapping`); depois regras fixas por texto; e só a categoria genérica vai para a IA, em lotes de 20. Resposta da IA com confiança alta e toda correção do usuário viram padrão no cache.

## Consequências

- O custo de IA cai com o tempo, porque o cache aprende.
- A correção do usuário vale para os lançamentos futuros do mesmo estabelecimento.
- Uma regra fixa errada se espalha; as regras ficam em `applyDescriptionCategoryRules` e precisam de teste.

## Evidência no código

`apps/api/src/services/categoryPipeline.ts`, `categoryClassifier.ts`, `categoryMapping.ts`; `packages/shared/src/categories.ts`. Detalhes em [Transações e categorias](../regras/transacoes-e-categorias.md).
