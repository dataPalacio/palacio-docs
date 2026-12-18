# Guia de Uso (How-to)

Receitas práticas e diretas para realizar as tarefas do dia a dia no **Palacio Docs**.

---

## Como criar um novo guia ou procedimento

1. Abra a pasta `vault/` no **Obsidian** (ou em qualquer editor de texto).
2. Crie um novo arquivo `.md` dentro de `vault/00_Rascunhos/` usando letras minúsculas, sem acentos e com hífen (ex.: `configurar-email.md`).
3. Copie a estrutura de `vault/_templates/template-pop.md` ou `vault/_templates/template-guia.md` e preencha o cabeçalho YAML:
   ```yaml
   ---
   title: E-mail — Configurar conta no celular
   description: Passo a passo para configurar o e-mail corporativo no Android e iOS.
   tags:
     - email
     - celular
   nivel: N1
   responsavel: Equipe de Suporte
   ultima_revisao: 2026-12-11
   ---
   ```
4. Salve eventuais prints em `vault/_anexos/` e insira no texto usando:
   ```markdown
   ![[print-configuracao.png|Tela de configuração de conta|520]]
   ```
5. Valide a formatação antes de publicar:
   ```bash
   npm run docs:auditar
   ```
6. Quando o rascunho estiver revisado, mova o arquivo de `vault/00_Rascunhos/` para a estante desejada em `vault/01_Oficial/`.

---

## Como importar um documento Markdown pelo Painel Admin

Se você já tem um texto em Markdown (por exemplo, exportado do Google Docs ou Notion) e prefere não configurar pastas ou YAML manualmente:

1. Acesse o portal com uma conta **Admin** e abra **Painel Admin → Importar para Rascunho**.
2. Arraste seu arquivo `.md` e eventuais prints para a zona de envio (ou escolha um modelo pronto **POP** / **Guia**; também é possível colar prints com `Ctrl+V` no editor). Se o arquivo já tiver cabeçalho YAML, os campos são preenchidos automaticamente. Caso não tenha resumo (`description`), o sistema sugere a primeira frase útil do texto.
3. Na coluna da esquerda, alterne entre **Visualização formatada** (fiel ao visual do portal), **Editar Markdown** (com barra rápida de 6 botões de formatação) e **YAML final**. Na coluna da direita, preencha o essencial (*Título*, *Resumo*, *Público*, *Responsável* e *Tags* liga/desliga) e, se precisar, expanda os blocos recolhíveis (*Nome do arquivo*, *Documentos semelhantes* com sugestão automática e *Imagens anexadas*).
   - **Numeração sequencial global:** novos documentos recebem automaticamente o próximo número livre em todo o vault junto com um nome resumido (ex.: `001-email-corporativo-configurar-assinatura.md`), independentemente da pasta onde serão armazenados. Ao editar um rascunho existente, o número original é mantido.
   - **Conferência automática:** o semáforo abaixo da coluna direita valida o documento em tempo real enquanto você edita e abre sozinho caso haja conflito ou aviso.
   - **Rascunho automático no navegador:** se você sair ou recarregar a página antes de salvar, o importador oferece restaurar a edição ao voltar.
4. Clique em **Salvar em Rascunhos** (ou **Atualizar rascunho** se estiver editando um existente). O arquivo é gravado em `vault/00_Rascunhos/` (com imagens isoladas dos leitores comuns) e uma barra rápida oferece **Promover agora** (já com a estante sugerida pré-selecionada) ou **Continuar editando**.
5. Depois de promover, clique no atalho **Ir para Publicar atualização →** (ou abra **Publicação & Versões**) para conferir a prévia e confirmar a publicação.

---

## Como criar uma nova estante

1. Crie uma subpasta em `vault/01_Oficial/` com prefixo numérico para controlar a ordem de exibição (ex.: `05-Rede-e-Acesso`).
2. Dentro dela, crie um arquivo `index.md` com título e descrição:
   ```yaml
   ---
   title: Rede e Acesso
   description: Guias de conectividade, Wi-Fi e acesso remoto.
   ---
   ```
3. Publique pelo Painel Admin para que a estante apareça na barra lateral e nos cards da página inicial.

---

## Como publicar atualizações e fazer rollback

1. Acesse o portal com uma conta **Admin** e clique em **Painel Admin**.
2. Na aba **Publicação & Versões**, clique em **Publicar atualização**.
3. Revise a lista de arquivos adicionados, alterados ou movidos na janela de confirmação e clique em **Publicar**.
4. **Para desfazer uma publicação:** no histórico de publicações, clique em **Reverter** na versão desejada. O sistema guarda o estado atual antes de restaurar a versão anterior, evitando perda de trabalho.

---

## Como gerenciar usuários e perfis

No **Painel Admin → Usuários**:
- **Leitor (`user`):** acessa somente `vault/01_Oficial/` (não vê rascunhos nem a área restrita).
- **Admin (`admin`):** acessa todo o conteúdo (`01_Oficial`, `00_Rascunhos` e `02_Restrito_Admin`) e o Painel Admin.

Você pode criar novos usuários, redefinir senhas ou desativar contas sem excluir o histórico de reportes e publicações.

---

## Como usar o catálogo filtrável via CSV

1. Crie ou edite um arquivo `catalogo.csv` na pasta da estante (veja o exemplo em `vault/01_Oficial/03-Catalogo-Ferramentas/catalogo.csv`).
2. No `index.md` da mesma pasta, adicione no frontmatter:
   ```yaml
   catalogo: catalogo.csv
   ```
3. As colunas esperadas são: `software,versao,categoria,licenca,instalacao_automatica,caminho_instalador,observacoes,pagina_tutorial`.
4. Ao compilar (`npm run build`), o portal gera automaticamente a tabela com busca instantânea, filtros e botão **Copiar**.

---

## Como gerar PDFs de procedimentos

1. Instale uma única vez as dependências isoladas do gerador de PDF:
   ```bash
   npm install --prefix scripts/pop
   ```
2. Gere o PDF a partir de qualquer nota Markdown:
   ```bash
   npm run pop:pdf -- vault/01_Oficial/04-Procedimentos-POPs/limpar-cache-navegadores.md
   ```
3. O arquivo é salvo em `vault/_pdf/<slug>.pdf` (ou `vault/_pdf/rascunhos/` se a nota estiver em `00_Rascunhos/`).
4. Se o frontmatter tiver `versao_usuario: true`, o script gera também `<slug>-usuario.pdf`, removendo blocos `> [!interno]`, metadados internos e links do portal.

---

## Como personalizar marca, cores e logotipo

- **Logotipo:** substitua `server/public/logo.jpg` pela imagem da sua marca (preferencialmente quadrada; sobre a barra lateral preta, fundos escuros se integram automaticamente).
- **Cores e tipografia:** edite as variáveis em `server/public/tokens.css`, `server/public/fonts.css` e `quartz/quartz.config.ts`.
- **Nome do portal:** ajuste `pageTitle` em `quartz/quartz.config.ts` e o título em `quartz/quartz/components/GauBrand.tsx`, `server/views/login.html` e `server/views/admin.html`.
- **Cabeçalho do PDF:** edite `CABECALHO_TITULO`, `CABECALHO_SUBTITULO` e `RODAPE_MARCA` em `scripts/pop/gerar-pdf.mjs`.

Após alterar o visual, execute `npm run build` para aplicar as mudanças.

---

## Como fazer backup e restaurar

1. Configure `BACKUP_DIR` no `.env` apontando para outro disco ou pasta externa.
2. Execute:
   ```bash
   node scripts/backup.mjs
   ```
3. Para automatizar no Windows, agende esse comando diariamente no **Agendador de Tarefas**.
4. **Restauração:** pare o servidor, copie `palacio-docs.db` para `server/data/`, restaure a pasta `vault/` e (se desejar o histórico Git) execute `git clone --mirror vault.bundle server/data/vault.git`.
