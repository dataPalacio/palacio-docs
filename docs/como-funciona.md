# Como Funciona (Arquitetura e Decisões de Design)

Este documento explica a arquitetura do **Palacio Docs** e o porquê de cada escolha técnica do projeto.

---

## Visão geral da arquitetura

O Palacio Docs separa **autoria**, **compilação** e **entrega** em camadas simples e desacopladas:

```text
[Obsidian / Editor Markdown]
            │
            ▼
       vault/ (Markdown + anexos + PDFs)
            │
            ├───► Snapshot Git local (server/data/vault.git)
            │
            ▼
   scripts/build.mjs (Quartz 4)
       ├──► dist/build-n1    (somente 01_Oficial + anexos + PDFs oficiais)
       └──► dist/build-admin (inclui 00_Rascunhos e 02_Restrito_Admin)
            │
            ▼
   server/ (Express + SQLite)
       ├── Autenticação e sessões (palacio.sid)
       ├── Isolamento por perfil (user → build-n1 | admin → build-admin)
       └── Painel Admin (publicação, rollback, reportes e usuários)
```

---

## Por que Obsidian + Quartz 4 + Express + SQLite?

1. **Escrita sem fricção (Obsidian / Markdown):** quem escreve documentação não precisa lidar com HTML, CMS pesado nem banco de dados proprietário. Tudo são arquivos `.md` legíveis em texto puro.
2. **Leitura ultrarrápida (Quartz 4):** o Quartz compila o Markdown em páginas HTML estáticas com busca instantânea em memória, índice automático (*Neste guia*), tags e backlinks (*Documentações semelhantes*).
3. **Controle de acesso real (Express + SQLite):** sites estáticos puros não têm login nem separação de perfis. Uma camada fina em Express + SQLite resolve autenticação, sessões persistentes, reportes e administração sem exigir infraestrutura complexa (sem Docker obrigatório nem banco externo).

---

## Como funciona o isolamento entre Leitor e Admin

Em vez de esconder links via CSS ou JavaScript no navegador (o que permitiria que um leitor descobrisse rascunhos pela URL ou pela busca), o isolamento é feito **no momento do build**:

- **`dist/build-n1` (perfil Leitor):** recebe apenas `01_Oficial/`, as imagens de `_anexos/` efetivamente referenciadas por notas oficiais (filtrado por `scripts/lib/anexos-oficiais.mjs`) e os PDFs de `_pdf/` cujos arquivos `.md` correspondentes já existam em `01_Oficial/` (filtrado por `scripts/lib/pdf-oficiais.mjs`).
- **`dist/build-admin` (perfil Admin):** inclui também `00_Rascunhos/` e `02_Restrito_Admin/`.
- **Entrega segura:** em `server/app.js`, o middleware `requireAuth` verifica a sessão antes de servir qualquer arquivo de `dist/`, e direciona cada requisição exclusivamente para a pasta correspondente ao `req.user.role`.

Assim, conteúdo de rascunho ou restrito **nem sequer existe** no índice de busca ou nos arquivos acessíveis ao perfil Leitor.

---

## Por que o repositório Git do vault fica fora da pasta `vault/`

O histórico de versões usado para publicação e rollback fica em `server/data/vault.git`, e **não** em `vault/.git`.

Essa decisão existe porque muitas equipes sincronizam o `vault/` via serviços em nuvem (como Google Drive ou OneDrive). Manter uma pasta `.git` dentro de uma pasta sincronizada costuma gerar conflitos e corromper objetos Git. Com `--git-dir=server/data/vault.git` e `--work-tree=vault`, o versionamento permanece íntegro e isolado.

---

## Ciclo de publicação atômica e rollback

Quando um administrador clica em **Publicar atualização** no Painel Admin (`server/services/publisher.js`):

1. **Lock de concorrência:** impede duas publicações simultâneas (retorna HTTP `409` se já houver uma em andamento).
2. **Validação:** verifica se `01_Oficial/index.md` existe, se não há arquivos temporários de sincronização/edição abertos e executa a conferência automática (`server/services/validator.js`), exibindo avisos na prévia e bloqueando erros graves em documentos oficiais (como links apontando para rascunhos/área restrita ou cabeçalho YAML quebrado).
3. **Snapshot Git:** registra um commit do estado atual do `vault/` em `server/data/vault.git`.
4. **Build isolado:** exporta o commit exato para uma pasta temporária e compila `n1` e `admin` em `tmp/`.
5. **Troca segura:** somente se **ambos** os perfis compilarem sem erro, `scripts/build.mjs` substitui `dist/build-n1` e `dist/build-admin`. Se o build falhar, o portal continua no ar com a versão anterior intacta.
6. **Rollback sem perda:** ao reverter para uma publicação antiga, o sistema cria primeiro um snapshot do estado atual, restaura o commit alvo e compila novamente — permitindo voltar atrás a qualquer momento.

---

## Segurança e boas práticas aplicadas

- **Senhas:** armazenadas com `scrypt` + salt aleatório por usuário (`server/services/auth.js`), com comparação em tempo constante e proteção contra enumeração de usuários (tempo de resposta uniforme).
- **Sessões:** cookies `HttpOnly` com `SameSite=Lax`, regeneração de ID a cada login (previne fixação de sessão) e limite de tentativas por IP.
- **Cabeçalhos HTTP:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` e `Referrer-Policy: same-origin`, além de bloqueio contra *open redirect* no parâmetro `?next=`.
