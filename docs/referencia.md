# Referência Técnica

Documentação de consulta rápida sobre configurações, comandos, estrutura do vault, frontmatter, rotas HTTP e tokens de design do **Palacio Docs**.

---

## 1. Variáveis de Ambiente (`.env`)

| Variável | Obrigatória | Padrão | Descrição |
| :--- | :---: | :--- | :--- |
| `PORT` | Não | `8080` (`8420` no `.env.example`) | Porta HTTP em que o servidor Express escuta. |
| `HOST` | Não | `0.0.0.0` | Endereço de bind do servidor. |
| `SESSION_SECRET` | **Sim** | — | Chave secreta usada para assinar cookies de sessão (mínimo 32 caracteres aleatórios). |
| `INITIAL_ADMIN_PASSWORD` | **Sim*** | — | Senha inicial do usuário `admin` (mínimo 8 caracteres). Usada apenas quando o banco ainda não tem usuários. |
| `VAULT_PATH` | Não | `./vault` | Caminho absoluto ou relativo para a pasta do cofre Markdown. |
| `BACKUP_DIR` | Só no backup | — | Pasta de destino usada por `scripts/backup.mjs`. |
| `NAVEGADOR_PATH` | Não | Detecção automática | Caminho manual do executável do Edge/Chrome para `scripts/pop/gerar-pdf.mjs`. |
| `OPENROUTER_ENABLED` | Não | `false` | Ativa o botão opcional **Revisar e adaptar com IA** no importador do Painel Admin (desligado por padrão). |
| `OPENROUTER_API_KEY` | Só se IA ativa | — | Chave da API OpenRouter (mantida apenas no servidor). |
| `OPENROUTER_MODEL` | Não | `openai/gpt-4o-mini` | Modelo usado na adaptação opcional com IA via OpenRouter. |

---

## 2. Comandos NPM e CLI

| Comando | O que executa |
| :--- | :--- |
| `npm start` | Inicia o servidor de produção (`node server/index.js`). |
| `npm run build` | Compila os perfis `n1` (Leitor) e `admin` em `dist/`. |
| `npm run build:test` | Compila apenas o perfil `n1` (Leitor). |
| `npm run build:admin` | Compila apenas o perfil `admin`. |
| `npm run preview` | Compila o perfil `n1` e sobe o servidor de preview local do Quartz (porta `8421`, sem login). |
| `npm test` | Executa a suíte de testes automatizados (`node:test`). |
| `npm run docs:auditar` | Audita todas as notas do `vault/` (YAML, links, imagens, pendências). |
| `npm run pop:pdf -- <arquivo.md>` | Gera PDF (e versão usuário, se `versao_usuario: true`) a partir de um `.md`. |
| `node scripts/backup.mjs` | Gera backup consistente do SQLite, bundle Git e pasta `vault/`. |

---

## 3. Estrutura do `vault/`

| Pasta | Visível para Leitor (`n1`) | Visível para Admin | Finalidade |
| :--- | :---: | :---: | :--- |
| `01_Oficial/` | Sim | Sim | Estantes e guias publicados (vira a raiz do portal). |
| `00_Rascunhos/` | **Não** | Sim | Notas em elaboração e revisão. |
| `02_Restrito_Admin/` | **Não** | Sim | Documentação interna e guias administrativos. |
| `_anexos/` | Somente referenciados em `01_Oficial/` | Todos | Imagens referenciadas nas notas (`![[arquivo.png\|alt\|largura]]`), filtradas no build Leitor por `scripts/lib/anexos-oficiais.mjs`. |
| `_pdf/` | Somente PDFs oficiais | Todos | PDFs exportados (`_pdf/rascunhos/` nunca é copiado para o perfil Leitor). |
| `_templates/` | Não | Não | Modelos padrão ignorados pelo build do Quartz. |

---

## 4. Campos do Frontmatter YAML

```yaml
---
title: Assunto — Título curto
description: Resumo em uma linha do problema resolvido.
tags:
  - categoria
  - assunto
nivel: N1
responsavel: Nome ou Equipe
ultima_revisao: 2026-12-11
versao_usuario: false
catalogo: catalogo.csv
---
```

| Campo | Obrigatório | Valores / Formato | Efeito |
| :--- | :---: | :--- | :--- |
| `title` | Sim | Texto | Título da página (`<h1>`), busca e navegação. |
| `description` | Sim | Texto (1 linha) | Subtítulo em cards, listas e metadados. |
| `tags` | Sim | Lista em minúsculas sem acento | Etiquetas clicáveis e filtro na busca (`#tag`). |
| `nivel` | Sim | `N1` ou `Admin` | Classificação exibida nos metadados e PDF. |
| `responsavel` | Sim | Texto | Exibido no rodapé do guia e no relatório de revisões vencidas. |
| `ultima_revisao` | Sim | `AAAA-MM-DD` | Ordena *Atualizados recentemente* e aciona alerta de revisão vencida (> 12 meses). |
| `versao_usuario` | Não | `true` / `false` | Quando `true`, `npm run pop:pdf` gera também `<slug>-usuario.pdf`. |
| `catalogo` | Não | Nome de `.csv` na mesma pasta | Ativa a tabela filtrável de ferramentas/softwares na página. |

---

## 5. Rotas do Servidor Express

| Rota | Método | Acesso | Descrição |
| :--- | :--- | :--- | :--- |
| `/login` | `GET` | Público | Tela de autenticação. |
| `/_assets/*` | `GET` | Público | CSS, fontes, scripts do admin e logotipo (`server/public/`). |
| `/api/auth/login` | `POST` | Público | Autentica usuário e cria sessão (`palacio.sid`, 12h, HttpOnly). |
| `/api/auth/logout` | `POST` | Autenticado | Encerra a sessão atual. |
| `/api/auth/me` | `GET` | Autenticado | Retorna `{ username, full_name, role }` do usuário logado. |
| `/api/reports` | `POST` | Autenticado | Registra reporte de desatualização ou sugestão de melhoria. |
| `/admin` | `GET` | **Admin** | Interface do Painel Administrativo. |
| `/api/admin/deployments` | `GET` | **Admin** | Lista histórico de publicações e estado do build. |
| `/api/admin/deployments/:id/log` | `GET` | **Admin** | Retorna o log completo de uma publicação. |
| `/api/admin/stale` | `GET` | **Admin** | Lista guias oficiais com revisão vencida (> 12 meses). |
| `/api/admin/publish/preview` | `GET` | **Admin** | Prévia dos arquivos alterados e alertas da conferência automática antes de publicar. |
| `/api/admin/publish` | `POST` | **Admin** | Dispara nova publicação (bloqueia se houver erro grave em `01_Oficial/`). |
| `/api/admin/rollback/:id` | `POST` | **Admin** | Reverte o vault para um commit publicado anterior. |
| `/api/admin/import/catalog` | `GET` | **Admin** | Lista tags, guias oficiais, estantes, rascunhos (com estante sugerida), modelos e próxima numeração sequencial (`nextNumber`/`nextPrefix`). |
| `/api/admin/import/preview` | `POST` | **Admin** | Simula a importação, normaliza o Markdown e devolve alertas sem gravar no disco. |
| `/api/admin/import/commit` | `POST` | **Admin** | Grava o rascunho padronizado em `00_Rascunhos/` e as imagens em `_anexos/`. |
| `/api/admin/import/ai-adapt` | `POST` | **Admin** | Adaptação opcional de rascunho via OpenRouter (retorna `503` quando desligada). |
| `/api/admin/drafts/:slug` | `GET` / `DELETE` | **Admin** | Lê um rascunho de `00_Rascunhos/` para edição ou remove o arquivo. |
| `/api/admin/drafts/:slug/promote` | `POST` | **Admin** | Valida e move um rascunho de `00_Rascunhos/` para uma estante de `01_Oficial/` ou `02_Restrito_Admin/`. |
| `/api/admin/anexo/*path` | `GET` | **Admin** | Serve imagens de `vault/_anexos/` ao vivo para a prévia visual de rascunhos não publicados. |
| `/api/admin/imports` | `GET` | **Admin** | Histórico recente de importações registradas no SQLite. |
| `/api/admin/reports` | `GET` / `PATCH` | **Admin** | Lista e resolve reportes/sugestões. |
| `/api/admin/users` | `GET` / `POST` / `PATCH` | **Admin** | Gerencia contas, perfis, status e senhas. |
| `/*` | `GET` | Autenticado | Serve `dist/build-n1` (Leitor) ou `dist/build-admin` (Admin). |

---

## 6. Tokens de Design (`server/public/tokens.css`)

| Variável CSS | Valor | Uso principal |
| :--- | :--- | :--- |
| `--ds-background` | `#faf8f3` | Fundo principal das páginas |
| `--ds-paper` | `#ffffff` | Cards, tabelas e modais |
| `--ds-surface-container-low` | `#f2eee5` | Superfícies suaves e hover |
| `--ds-sidebar` | `#000000` | Barra lateral esquerda e topo do painel admin |
| `--ds-on-surface` | `#16120a` | Texto principal |
| `--ds-primary` | `#c9ae78` | Botões primários (CTA) |
| `--ds-secondary` | `#6e5d3a` | Links, foco e rótulos de destaque |
| `--font-display` | `Cormorant Garamond` | Títulos e numeração editorial |
| `--font-body` | `Inter` | Interface e corpo de texto |
| `--font-mono` | `JetBrains Mono` | Código, atalhos e cabeçalhos técnicos |
