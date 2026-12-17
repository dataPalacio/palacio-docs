# Palacio Docs

Portal aberto de documentação técnica, guias operacionais e procedimentos padrão (POPs), construído com **Obsidian + Quartz 4 + Node.js (Express) + SQLite + Git local**. Pronto para clonar, fazer fork e adaptar com a identidade visual da sua equipe.

Projetado para equipes que escrevem em Markdown no Obsidian e precisam publicar uma base de conhecimento organizada, com controle de acesso por perfil, histórico de versões com rollback em 1 clique, catálogo filtrável via CSV, reportes de desatualização e exportação de procedimentos em PDF.

---

## Documentação

A documentação do projeto segue o padrão [Diátaxis](https://diataxis.fr/), organizada por objetivo:

- **[Configuração Inicial (Tutorial)](docs/configuracao.md)** — passo a passo do zero até o portal rodando localmente.
- **[Guia de Uso (How-to)](docs/guia-de-uso.md)** — receitas práticas para criar guias, publicar, reverter versões, gerar PDFs, personalizar a marca e fazer backup.
- **[Referência Técnica](docs/referencia.md)** — variáveis `.env`, comandos, estrutura do `vault/`, frontmatter YAML, rotas da API e tokens CSS.
- **[Como Funciona (Arquitetura)](docs/como-funciona.md)** — arquitetura do sistema, isolamento entre perfis, Git fora do vault e modelo de segurança.

---

## Principais Recursos

- **Escrita simples em Obsidian (Markdown):** suporte a wikilinks (`[[nota]]`), callouts (`> [!tip]`, `> [!warning]`, `> [!danger]`, `> [!interno]`), tabelas e blocos de código com cópia rápida.
- **Dois perfis isolados (`Leitor` e `Admin`):** o build compila duas versões separadas (`dist/build-n1` e `dist/build-admin`), garantindo que rascunhos (`00_Rascunhos`) e documentos restritos (`02_Restrito_Admin`) nunca vazem para leitores comuns.
- **Painel Administrativo (`/admin`):**
  - **Importar para Rascunho:** envio de arquivos Markdown (`.md`) + imagens pelo navegador com geração automática de YAML, extração de imagens base64, sugestão de tags e conexão com documentos semelhantes — salvando sempre em `00_Rascunhos/` (nunca publica automaticamente).
  - Publicação com prévia das alterações e conferência automática de qualidade (bloqueando erros graves em documentos oficiais antes de ir ao ar).
  - Snapshots automáticos em Git local com **rollback** em 1 clique.
  - Monitoramento de guias com revisão vencida (> 12 meses).
  - Central de **Reportes & Sugestões** enviados pelos leitores no rodapé de cada página.
  - Gestão de usuários (criação, perfis, redefinição de senha e desativação).
- **Catálogo filtrável via CSV:** adicione `catalogo: catalogo.csv` no frontmatter de uma página para renderizar uma tabela pesquisável e filtrável automaticamente.
- **Exportação de POPs em PDF:** gera PDF formatado com cabeçalho editorial a partir do Markdown, incluindo opção de versão limpa para o usuário final (`versao_usuario: true`) sem blocos `[!interno]`.
- **Auditoria automática do Vault:** script Python (`.claude/skills/docs-formatar/scripts/doc_tool.py`) que valida cabeçalhos YAML, links quebrados, imagens ausentes e pendências.

---

## Identidade Visual e Personalização

A interface utiliza um tema claro de alto contraste (marfim, ébano quente, acentos em areia/bronze e barra lateral preta), centralizado em [`server/public/tokens.css`](server/public/tokens.css):

| Token | Cor | Uso |
| :--- | :--- | :--- |
| `--theme-bg` | `#FAF8F3` | Fundo principal da página |
| `--theme-surface-1` | `#F2EEE5` | Superfícies secundárias e cabeçalhos de tabela |
| `--theme-surface-2` | `#FFFFFF` | Cards, tabelas e modais |
| `--theme-inv-bg` | `#000000` | Barra lateral esquerda e topo do painel admin |
| `--theme-fg` | `#16120A` | Texto principal |
| `--theme-accent` | `#C9AE78` | Acento primário e CTAs |
| `--theme-accent-hover` | `#BFA066` | Estado hover / pressionado |
| `--theme-accent-ink` | `#6E5D3A` | Links, foco e rótulos de destaque |

**Tipografia:** `Cormorant Garamond` (títulos e display), `Inter` (interface e leitura) e `JetBrains Mono` (código e comandos), configuradas em [`server/public/fonts.css`](server/public/fonts.css).

**Arquitetura de layout:**
- **Editorial Suíço** nos artigos e páginas de leitura.
- **Bento Grid** nas estantes da página inicial.
- **Barely-there UI** na barra de busca (`Ctrl+K`), painel lateral direito recolhível (*Favoritos*, *Recentes*, *Atualizados*) e ações de leitura.
- **Brutalismo Minimalista** nas tabelas do Catálogo CSV e do Painel Admin.

Para personalizar com a sua própria marca após clonar ou fazer fork:
1. Substitua [`server/public/logo.jpg`](server/public/logo.jpg) pelo logotipo da sua equipe.
2. Ajuste as variáveis de cor e fonte em [`server/public/tokens.css`](server/public/tokens.css) e [`quartz/quartz.config.ts`](quartz/quartz.config.ts).
3. Atualize o cabeçalho do PDF em [`scripts/pop/gerar-pdf.mjs`](scripts/pop/gerar-pdf.mjs).

---

## Pré-requisitos

- **Node.js 22+**
- **Git** instalado e disponível no `PATH`
- **Python 3.10+** *(opcional, usado apenas para `npm run docs:auditar` e a skill `docs-formatar`)*
- **Microsoft Edge ou Google Chrome** *(opcional, usado apenas para gerar PDFs com `npm run pop:pdf`)*

---

## Instalação e Uso Rápido

### 1. Clone o repositório e instale as dependências

```bash
git clone https://github.com/dataPalacio/palacio-docs.git
cd palacio-docs
npm install
```

> O comando `npm install` também instala automaticamente as dependências do Quartz em `quartz/`.

### 2. Configure o ambiente (`.env`)

Copie o arquivo de exemplo e preencha os segredos:

```bash
cp .env.example .env
```

Gere uma chave segura para `SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Edite o `.env` com a chave gerada e defina uma `INITIAL_ADMIN_PASSWORD` com pelo menos 8 caracteres (usada apenas na primeira inicialização para criar o usuário `admin`).

### 3. Gere o build inicial e suba o portal

```bash
npm run build
npm start
```

No Windows, você também pode iniciar com duplo clique em [`iniciar-palacio-docs.bat`](iniciar-palacio-docs.bat).

Acesse em `http://localhost:8420`, faça login com o usuário `admin` e a senha configurada no `.env`.

---

## Estrutura do Projeto

```text
palacio-docs/
├── .claude/
│   └── skills/docs-formatar/   # Skill e script Python para formatar e auditar notas
├── docs/
│   ├── configuracao.md         # Tutorial de configuração inicial
│   ├── guia-de-uso.md          # Receitas práticas do dia a dia
│   ├── referencia.md           # Referência técnica (env, comandos, YAML, API)
│   └── como-funciona.md        # Arquitetura e decisões de design
├── quartz/                     # Configuração, layout, estilos e componentes Quartz 4
├── scripts/
│   ├── backup.mjs              # Backup consistente do SQLite + bundle Git + vault
│   ├── build.mjs               # Compilação isolada dos perfis Leitor (n1) e Admin
│   ├── lib/
│   │   ├── anexos-oficiais.mjs # Isolamento de imagens de rascunhos/restrito no build Leitor
│   │   └── pdf-oficiais.mjs    # Isolamento de PDFs de rascunhos no build Leitor
│   └── pop/gerar-pdf.mjs       # Gerador de PDFs a partir de POPs em Markdown
├── server/
│   ├── public/                 # Tokens de design, fontes, CSS, JS e logotipo
│   ├── routes/                 # Rotas de autenticação, admin, importação e reportes
│   ├── services/               # Autenticação, importador, validador, publicação Git e revisão vencida
│   └── views/                  # Páginas de login e painel administrativo
├── test/                       # Suíte de testes automatizados (node:test)
├── vault/                      # Cofre Obsidian de exemplo
│   ├── 00_Rascunhos/           # Visível apenas para Admin
│   ├── 01_Oficial/             # Estantes publicadas para todos os leitores
│   ├── 02_Restrito_Admin/      # Manuais internos de autoria e administração
│   ├── _anexos/                # Imagens das notas
│   ├── _pdf/                   # PDFs gerados
│   └── _templates/             # Modelos de notas
├── .env.example
├── iniciar-palacio-docs.bat
└── package.json
```

---

## Comandos Disponíveis

| Comando | Descrição |
| :--- | :--- |
| `npm start` | Inicia o servidor Express do portal |
| `npm run build` | Compila os perfis `n1` (Leitor) e `admin` para `dist/` |
| `npm run preview` | Compila e serve o perfil `n1` localmente em modo preview |
| `npm test` | Executa a suíte de testes automatizados |
| `npm run docs:auditar` | Audita todas as notas do `vault/` (YAML, links, imagens, pendências) |
| `npm run pop:pdf -- <arquivo.md>` | Gera PDF do procedimento (instale antes: `npm install --prefix scripts/pop`) |
| `node scripts/backup.mjs` | Executa backup completo para a pasta definida em `BACKUP_DIR` |

---

## Backup e Restauração

Defina `BACKUP_DIR` no `.env` apontando para outro disco ou pasta externa e execute:

```bash
node scripts/backup.mjs
```

Cada execução cria uma pasta `palacio-docs-AAAA-MM-DD-HH-MM-SS` contendo:
- `palacio-docs.db` (cópia consistente do SQLite via API oficial de backup)
- `vault.bundle` (histórico completo do Git do vault)
- `vault/` (cópia das notas e anexos)

Por padrão, o script mantém os **14 backups mais recentes**.

---

## Contribuição

Contribuições, sugestões e melhorias são bem-vindas! Veja o guia em [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Créditos

Construído sobre [Quartz 4](https://quartz.jzhao.xyz/) (licença MIT), [Express](https://expressjs.com/) e [better-sqlite3](https://github.com/WiseLibs/better-sqlite3).

## Licença

Distribuído sob a licença **MIT** (`Copyright (c) 2026 Gustavo Palacio`). Consulte o arquivo [`LICENSE`](LICENSE) para mais detalhes.
