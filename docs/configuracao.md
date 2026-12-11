# Configuração Inicial (Tutorial)

Este tutorial guia você passo a passo, do zero até o **Palacio Docs** funcionando no seu computador com acesso administrativo e primeira publicação concluída.

> **Tempo estimado:** 5 a 10 minutos  
> **Público-alvo:** pessoas com ou sem experiência avançada em servidores.

---

## 1. Verifique os pré-requisitos

Antes de começar, confirme que você tem instalados:

- **Node.js 22 ou superior** — teste no terminal com:
  ```bash
  node -v
  ```
- **Git** — teste no terminal com:
  ```bash
  git --version
  ```
- **Obsidian** *(opcional, recomendado para editar as notas com conforto visual)*
- **Python 3.10+** *(opcional, usado apenas para a auditoria automática do vault)*

---

## 2. Baixe o projeto e instale as dependências

Clone o repositório e entre na pasta:

```bash
git clone https://github.com/dataPalacio/palacio-docs.git
cd palacio-docs
npm install
```

O comando `npm install` instala automaticamente as dependências do servidor Express e também compila as dependências do Quartz em `quartz/`.

---

## 3. Configure as variáveis de ambiente (`.env`)

1. Copie o modelo de configuração:
   ```bash
   cp .env.example .env
   ```
   *(No Windows PowerShell, `Copy-Item .env.example .env` funciona da mesma forma.)*

2. Gere uma chave secreta aleatória para proteger as sessões de login:
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

3. Abra o arquivo `.env` em um editor de texto e preencha:
   ```env
   PORT=8420
   HOST=0.0.0.0
   SESSION_SECRET=cole-aqui-a-chave-gerada-no-passo-anterior
   INITIAL_ADMIN_PASSWORD=EscolhaUmaSenhaForte123
   VAULT_PATH=./vault
   BACKUP_DIR=./backups/palacio-docs
   ```

> **Importante:** o servidor recusa iniciar se `SESSION_SECRET` tiver menos de 32 caracteres ou se `INITIAL_ADMIN_PASSWORD` tiver menos de 8 caracteres (ou começar com `trocar`).

---

## 4. Gere o primeiro build do portal

Compile os arquivos Markdown de `vault/` para gerar os dois perfis do site (`Leitor` e `Admin`):

```bash
npm run build
```

Ao final, você verá a confirmação de que `dist/build-n1` e `dist/build-admin` foram publicados.

---

## 5. Inicie o servidor e faça o primeiro acesso

Suba o servidor local:

```bash
npm start
```

*(No Windows, você também pode iniciar dando duplo clique em `iniciar-palacio-docs.bat`.)*

1. Abra o navegador em `http://localhost:8420`.
2. Faça login com:
   - **Usuário:** `admin`
   - **Senha:** o valor que você definiu em `INITIAL_ADMIN_PASSWORD` no `.env`.
3. Acesse **Painel Admin** (no canto inferior esquerdo) → aba **Usuários** → clique em **Redefinir senha** no usuário `admin` para trocar a senha inicial.

---

## Próximos passos

Agora que o portal está no ar:
- Leia o [Guia de Uso](guia-de-uso.md) para aprender a criar guias, publicar atualizações, gerenciar usuários e personalizar o visual.
- Consulte a [Referência Técnica](referencia.md) para ver todas as variáveis, comandos e campos YAML disponíveis.
- Entenda a arquitetura em [Como Funciona](como-funciona.md).
