---
title: Documentação — Boas práticas de escrita técnica
description: Como estruturar guias claros, objetivos e fáceis de seguir em situações reais.
tags:
  - documentacao
  - boas-praticas
nivel: N1
responsavel: Equipe de Documentação
ultima_revisao: 2026-12-11
---

## Objetivo

Padronizar a escrita de artigos técnicos no portal para que qualquer pessoa consiga executar um procedimento sem ambiguidades.

## Princípios Essenciais

1. **Um verbo por passo:** prefira instruções diretas como *"Clique em Salvar"* em vez de parágrafos longos.
2. **Rótulos idênticos à tela:** escreva nomes de botões, menus e campos exatamente como aparecem no sistema.
3. **Destaque comandos e caminhos:** use blocos de código para habilitar o botão de cópia rápida:

```text
npm run build
```

4. **Use callouts com critério:**
   - `> [!tip]` para confirmações e boas práticas.
   - `> [!warning]` para cuidados antes de executar uma ação.
   - `> [!danger]` apenas para risco de perda de dados ou indisponibilidade.

> [!tip] Verificação
> Antes de publicar um guia, execute `npm run docs:auditar` para validar cabeçalhos, links e imagens automaticamente.

## Links Relacionados

- [[como-usar-o-portal]]
- [[04-Procedimentos-POPs/index|Procedimentos Padrão (POPs)]]
