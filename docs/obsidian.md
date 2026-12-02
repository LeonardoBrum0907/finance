# Abrir a documentação no Obsidian

A pasta `docs/` funciona como cofre (vault) do Obsidian sem nenhum plugin.

## Passo a passo

1. No Obsidian, **Open folder as vault** e escolha a pasta `docs/` deste repositório.
2. Em **Settings › Files and links**:
   - desligue **Use [[Wikilinks]]**;
   - em **New link format**, escolha **Relative path to file**.
3. Abra o [README](README.md) e use o **Graph view** para ver como os módulos e os ADRs se ligam.

## Por que links Markdown comuns

Os links são do tipo `[texto](caminho/arquivo.md)`, e não `[[wikilinks]]`. Assim o mesmo arquivo funciona em três lugares: no Obsidian, no GitHub e na leitura de um agente de IA, que segue o caminho do arquivo sem precisar do Obsidian. Ver [ADR 0008](adr/0008-documentacao-em-markdown-no-repositorio.md).

## Convenções

- Caminhos de código aparecem entre crases (`packages/shared/src/billCycle.ts`) e não como link, porque ficam fora do cofre e o Obsidian não abriria.
- Um arquivo de regras por módulo em `regras/`, um ADR por decisão em `adr/`.
- Sem segredos, valores de variáveis de ambiente ou dados reais. Variáveis aparecem só pelo nome.
- A configuração local do Obsidian (`docs/.obsidian/`) fica fora do Git, pelo `.gitignore`.
