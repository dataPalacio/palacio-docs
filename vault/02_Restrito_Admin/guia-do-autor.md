---
title: Guia do Autor
description: Regras oficiais de escrita, frontmatter, callouts, imagens e links do Palacio Docs.
tags:
  - admin
  - autoria
nivel: Admin
responsavel: Equipe de Documentação
ultima_revisao: 2026-12-11
---

## 1. Estrutura do Vault

- `00_Rascunhos/`: guias em produção (visível somente para Admin).
- `01_Oficial/`: estantes publicadas para todos os leitores autenticados.
- `02_Restrito_Admin/`: manuais internos de operação e administração.
- `_anexos/`: imagens e capturas de tela referenciadas nas notas.
- `_pdf/`: PDFs exportados a partir dos procedimentos.
- `_templates/`: modelos padrão de notas.

## 2. Nome do Arquivo e Cabeçalho YAML

Use nomes em minúsculas, sem acentos e separados por hífen (ex.: `limpar-cache-navegadores.md`).

```yaml
---
title: Assunto — Título curto
description: Uma linha descrevendo o problema resolvido pelo guia.
tags:
  - categoria
  - assunto
nivel: N1
responsavel: Nome do Responsável
ultima_revisao: 2026-12-11
---
```

## 3. Imagens, Links e Callouts

- **Imagens:** salve em `vault/_anexos/` e referencie com `![[nome-do-arquivo.png|Descrição clara da imagem|560]]`.
- **Links internos:** use `[[nome-do-arquivo]]`. Notas em `01_Oficial/` nunca devem apontar para `00_Rascunhos/` ou `02_Restrito_Admin/`.
- **Callouts:** utilize `[!tip]`, `[!warning]`, `[!danger]` ou `[!interno]` (blocos marcados com `[!interno]` são omitidos automaticamente na versão PDF para o usuário final).
