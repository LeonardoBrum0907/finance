# CLAUDE.md

Instruções para agentes de IA neste repositório. Setup, serviços e comandos estão no [AGENTS.md](AGENTS.md):

@AGENTS.md

## Documentação

A documentação do app fica em `docs/` (índice em [docs/README.md](docs/README.md)). Ela é aberta como cofre do Obsidian, então siga as convenções de [docs/obsidian.md](docs/obsidian.md).

### Regra: código e documentação no mesmo PR

Sempre que uma mudança alterar o comportamento de um módulo (uma regra de negócio, um cálculo, um limite, um status, o que uma rota aceita ou devolve), atualize no mesmo commit ou PR o arquivo do módulo em `docs/regras/`. Isso vale também para mudança feita por você, agente, sem pedido explícito de documentar.

- Se a regra é nova, acrescente. Se mudou, corrija o texto antigo (não deixe as duas versões). Se saiu, apague.
- Cite o arquivo e, quando der, a função onde a regra mora.
- Marque como *(inferido)* o que você deduziu e não viu escrito no código ou nos testes.
- Módulo novo ganha arquivo novo em `docs/regras/` e uma linha no índice `docs/README.md`.
- Decisão de arquitetura nova (stack, hospedagem, modelo de dados, integração, remoção de funcionalidade) ganha um ADR em `docs/adr/`, a partir de `docs/adr/0000-modelo.md`, com o próximo número e uma linha em `docs/adr/README.md`. ADR aceito não se reescreve: um ADR novo substitui o antigo.
- Mudança só de refatoração, estilo ou teste, sem mudar comportamento, não precisa mexer na documentação.

### Como escrever

- Português, frases curtas, sem travessão (use vírgula, parênteses ou dois-pontos).
- Links Markdown comuns com caminho relativo (`[Cartão e faturas](regras/cartao-e-faturas.md)`), nunca `[[wikilinks]]`.
- Caminhos de código entre crases, não como link.
- Nada de segredos, valores de variáveis de ambiente ou dados reais de contas e transações. Variáveis só pelo nome.
