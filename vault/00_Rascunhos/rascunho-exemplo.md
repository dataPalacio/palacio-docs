---
title: Rascunho — Exemplo de guia em revisão
description: Demonstração de uma nota em rascunho visível apenas para administradores.
tags:
  - rascunho
  - exemplo
nivel: N1
responsavel: Equipe de Documentação
ultima_revisao: 2026-12-11
---

## Objetivo

Demonstrar como guias em elaboração ficam isolados em `00_Rascunhos/` até serem revisados e movidos manualmente para `01_Oficial/`.

## Passo a Passo

1. Escreva e revise o conteúdo no Obsidian dentro de `vault/00_Rascunhos/`.
2. Valide a formatação executando `npm run docs:auditar`.
3. Quando estiver aprovado, mova o arquivo para a estante correspondente em `vault/01_Oficial/` e publique pelo Painel Admin.
