---
name: docs-formatar
description: Converte tutoriais, manuais e procedimentos existentes (Markdown exportado com imagens em base64, PDF ou texto solto) em um guia no padrão do vault Palacio Docs — cabeçalho YAML, templates oficiais, callouts, prints em _anexos/ e validação automática. Use sempre que o usuário quiser adequar, formatar, padronizar ou migrar um tutorial para o portal.
---

# Formatar tutorial para o Palacio Docs

Escreva guias objetivos, escaneáveis e diretos: frases curtas, um verbo por passo, rótulos idênticos aos da tela, prints legíveis e nada inventado.

## Fontes de verdade (leia antes de escrever)

- `vault/02_Restrito_Admin/guia-do-autor.md` — regras de nome de arquivo, cabeçalho YAML, callouts, código, links e prints.
- `vault/_templates/` — escolha o modelo adequado:
  - `template-pop.md` — procedimentos operacionais passo a passo (POPs);
  - `template-guia.md` — guias técnicos e referências gerais.

## Fluxo

### 1. Ler a origem inteira

- **Markdown exportado:** imagens em base64 (`[imageN]: <data:image/png;base64,...>`) no fim do arquivo devem ser extraídas via script sem carregar o base64 bruto no contexto.
- **PDF:** extraia o texto com PyMuPDF (`fitz`) e confira a ordem visual dos prints.

### 2. Extrair e revisar imagens

```bash
python -I .claude/skills/docs-formatar/scripts/doc_tool.py extrair "<origem.md>" "<origem.pdf>" --saida "<tmp>/extraido"
```

1. **Descartar** cabeçalhos e rodapés repetitivos de documentos antigos.
2. **Conferir rótulos:** os nomes de janelas, botões e campos no texto precisam bater com o print.
3. **Privacidade:** tarje dados pessoais, e-mails, senhas, IPs internos ou credenciais antes de salvar em `vault/_anexos/`.

Copie as imagens aproveitadas para `vault/_anexos/` com nome descritivo em minúsculas e hífen (`exemplo-tela-configuracao.png`).

### 3. Montar a nota no modelo

Crie o arquivo em `vault/00_Rascunhos/<nome-do-arquivo>.md`. Todo guia novo nasce em rascunho e o administrador promove para `01_Oficial/<estante>/` após revisão.

**Cabeçalho YAML obrigatório:**

- `title`: começa pelo assunto (`Assunto — Título curto`).
- `description`: uma linha com o problema que o guia resolve.
- `tags`: minúsculas, sem acento, com hífen.
- `nivel`: `N1` (leitor geral) ou `Admin` (restrito).
- `responsavel`: nome ou equipe responsável.
- `ultima_revisao`: data no formato `AAAA-MM-DD`.

**Boas práticas de formatação:**

- Sem `#` no corpo (o `title` já vira o `<h1>`); comece em `##`.
- Sem emojis em títulos ou passos.
- Atalhos de teclado em crase (`Ctrl+Shift+Del`) e comandos em bloco ` ```text `.
- Imagens com sintaxe `![[arquivo.png|descrição do print|560]]`.
- Callouts `> [!warning] Atenção`, `> [!danger]`, `> [!tip] Verificação` e `> [!interno]`.
- Nunca invente passos, telas ou erros comuns; o que faltar na origem deve ser sinalizado no relatório.

### 4. Validar

```bash
python -I .claude/skills/docs-formatar/scripts/doc_tool.py validar vault/00_Rascunhos/<arquivo>.md --vault vault
```

Corrija todos os erros até obter `ok` e execute `npm run build` para conferir o resultado no portal.
