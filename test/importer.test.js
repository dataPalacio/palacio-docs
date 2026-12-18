import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openDb } from "../server/db.js"
import { createImporter } from "../server/services/importer.js"
import { auditVault } from "../server/services/validator.js"

// PNG mínimo válido (1x1 pixel)
const PNG_1X1_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8n8AAAAASUVORK5CYII="

function setupVault() {
  const dir = mkdtempSync(join(tmpdir(), "palacio-imp-"))
  const vault = join(dir, "vault")
  mkdirSync(join(vault, "01_Oficial", "02-Guias-Tecnicos"), { recursive: true })
  mkdirSync(join(vault, "00_Rascunhos"), { recursive: true })
  mkdirSync(join(vault, "_anexos"), { recursive: true })

  writeFileSync(
    join(vault, "01_Oficial", "index.md"),
    "---\ntitle: Inicio\ndescription: Portal\n---\n",
  )
  writeFileSync(
    join(vault, "01_Oficial", "02-Guias-Tecnicos", "como-usar-software-1.md"),
    [
      "---",
      "title: Software 1 — Como usar",
      "description: Guia do Software 1.",
      "tags:",
      "  - software",
      "  - operacao",
      "nivel: N1",
      "responsavel: Equipe",
      "ultima_revisao: 2026-12-10",
      "---",
      "",
      "## Objetivo",
      "Usar o Software 1.",
      "",
    ].join("\n"),
  )

  const db = openDb(join(dir, "test.db"), "admin-senha-123")
  const user = db.prepare("SELECT * FROM users WHERE username = 'admin'").get()
  const importer = createImporter({ db, vaultPath: vault, publisher: { busy: false } })
  return { dir, vault, db, user, importer }
}

test("catálogo lista tags e guias oficiais existentes para sugerir conexões", () => {
  const { dir, db, importer } = setupVault()
  try {
    const cat = importer.catalog()
    assert.deepEqual(cat.tags, ["operacao", "software"])
    assert.equal(cat.guides.length, 1)
    assert.equal(cat.guides[0].slug, "como-usar-software-1")
    assert.equal(cat.aiEnabled, false)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("importa Markdown sem YAML, extrai base64, conecta guia relacionado e salva só em 00_Rascunhos", () => {
  const { dir, vault, db, user, importer } = setupVault()
  try {
    const rawMd = [
      "# Como usar o Software 2 {#ancora-gdocs}",
      "",
      "## Passo a Passo",
      "1. Abra a tela inicial.",
      "",
      "![Tela inicial][image1]",
      "",
      `[image1]: <data:image/png;base64,${PNG_1X1_B64}>`,
    ].join("\n")

    const preview = importer.preview(
      {
        markdown: rawMd,
        description: "Passo a passo do Software 2.",
        tags: ["Software", "Novo Guia"],
        nivel: "N1",
        related: ["como-usar-software-1"],
      },
      user,
    )

    assert.equal(preview.slug, "001-usar-software-2")
    assert.equal(preview.targetPath, "00_Rascunhos/001-usar-software-2.md")
    assert.equal(preview.validation.blocking.length, 0)
    assert.equal(preview.images.length, 1)
    assert.match(preview.markdown, /title: Como usar o Software 2/)
    assert.match(preview.markdown, /  - software\n  - novo-guia/)
    assert.match(preview.markdown, /!\[\[001-usar-software-2-01\.png\|Tela inicial\|560\]\]/)
    assert.match(preview.markdown, /\[\[como-usar-software-1\]\]/)
    assert.ok(!preview.markdown.includes("{#ancora-gdocs}"))
    assert.ok(!existsSync(join(vault, "00_Rascunhos", "001-usar-software-2.md")), "prévia nunca grava no disco")

    const saved = importer.commit(
      {
        markdown: rawMd,
        description: "Passo a passo do Software 2.",
        tags: ["Software", "Novo Guia"],
        nivel: "N1",
        related: ["como-usar-software-1"],
      },
      user,
    )

    assert.equal(saved.ok, true)
    assert.ok(existsSync(join(vault, "00_Rascunhos", "001-usar-software-2.md")))
    assert.ok(existsSync(join(vault, "_anexos", "001-usar-software-2-01.png")))
    assert.ok(!existsSync(join(vault, "01_Oficial", "001-usar-software-2.md")), "nunca publica automaticamente")

    const row = db.prepare("SELECT * FROM imports ORDER BY id DESC LIMIT 1").get()
    assert.equal(row.slug, "001-usar-software-2")
    assert.equal(row.images_count, 1)
    assert.equal(row.status, "success")
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("bloqueia sobrescrita silenciosa de nome duplicado e recusa imagem falsa/inválida", () => {
  const { dir, db, user, importer } = setupVault()
  try {
    // Colisão com guia já oficial
    assert.throws(
      () =>
        importer.commit(
          {
            markdown: "## Teste\nConteúdo.",
            title: "Como usar software 1",
            slug: "como-usar-software-1",
          },
          user,
        ),
      (err) => err.status === 409,
    )

    // Imagem com bytes inválidos (falso PNG)
    assert.throws(
      () =>
        importer.preview(
          {
            markdown: "## Teste\n![Print](falso.png)",
            title: "Teste Imagem",
            images: [{ name: "falso.png", dataBase64: Buffer.from("nao sou png").toString("base64") }],
          },
          user,
        ),
      (err) => err.status === 400,
    )
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("auditVault bloqueia documento oficial linkando rascunho mas trata aviso menor sem bloquear", () => {
  const { dir, db, vault } = setupVault()
  try {
    writeFileSync(
      join(vault, "00_Rascunhos", "em-producao.md"),
      "---\ntitle: Rascunho\ndescription: x\ntags:\n  - teste\nnivel: N1\nresponsavel: Equipe\nultima_revisao: 2026-12-10\n---\n\n## Texto\nOk.\n",
    )
    writeFileSync(
      join(vault, "01_Oficial", "02-Guias-Tecnicos", "vazamento.md"),
      "---\ntitle: Oficial\ndescription: x\ntags:\n  - teste\nnivel: N1\nresponsavel: Equipe\nultima_revisao: 2026-12-10\n---\n\n## Texto\nVeja [[em-producao]].\n",
    )
    const audit = auditVault(vault)
    assert.ok(audit.blockingCount >= 1)
    assert.ok(audit.files.some((f) => f.path.includes("vazamento.md") && f.blocking.length > 0))
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("preserva tags/nivel do YAML quando formulário envia vazio, sugere slug livre e promove rascunho", () => {
  const { dir, vault, db, user, importer } = setupVault()
  try {
    const mdComYaml = [
      "---",
      "title: Guia Administrativo Completo",
      "description: Manual interno do painel.",
      "tags:",
      "  - admin",
      "  - governanca",
      "nivel: Admin",
      "responsavel: Equipe Interna",
      "ultima_revisao: 2026-12-01",
      "---",
      "",
      "## Objetivo",
      "Explicar o painel.",
    ].join("\n")

    const prev = importer.preview({ markdown: mdComYaml, tags: "" }, user)
    assert.deepEqual(prev.frontmatter.tags, ["admin", "governanca"])
    assert.equal(prev.frontmatter.nivel, "Admin")
    assert.equal(prev.frontmatter.title, "Guia Administrativo Completo")

    // Colisão com guia oficial devolve suggestedSlug livre
    const col = importer.preview(
      { markdown: "## Teste\nTexto.", title: "Como usar software 1", slug: "como-usar-software-1" },
      user,
    )
    assert.equal(col.collision.exists, true)
    assert.equal(col.suggestedSlug, "como-usar-software-1-v2")

    // Salva rascunho Admin: promove para 01_Oficial deve ser bloqueado (422); para 02_Restrito_Admin funciona
    const saved = importer.commit({ markdown: mdComYaml, tags: "" }, user)
    assert.equal(saved.slug, "001-administrativo-completo")
    assert.equal(saved.suggestedShelf.id, "02_Restrito_Admin")
    const lido = importer.readDraft(saved.slug)
    assert.equal(lido.frontmatter.nivel, "Admin")

    assert.throws(
      () => importer.promoteDraft({ slug: saved.slug, destination: "01_Oficial/02-Guias-Tecnicos" }),
      (err) => err.status === 422,
    )

    const promoted = importer.promoteDraft({ slug: saved.slug, destination: "02_Restrito_Admin" })
    assert.equal(promoted.to, "02_Restrito_Admin/001-administrativo-completo.md")
    assert.ok(!existsSync(join(vault, "00_Rascunhos", "001-administrativo-completo.md")))
    assert.ok(existsSync(join(vault, "02_Restrito_Admin", "001-administrativo-completo.md")))
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("numeração sequencial global, nome resumido, resumo automático e sugestão de estante", () => {
  const { dir, vault, db, user, importer } = setupVault()
  try {
    mkdirSync(join(vault, "01_Oficial", "04-Procedimentos-POPs"), { recursive: true })
    mkdirSync(join(vault, "02_Restrito_Admin"), { recursive: true })
    // Arquivos numerados espalhados por pastas diferentes
    writeFileSync(
      join(vault, "01_Oficial", "04-Procedimentos-POPs", "003-outro-pop.md"),
      "---\ntitle: Outro POP\ndescription: x\ntags:\n  - pop\nnivel: N1\nresponsavel: Equipe\nultima_revisao: 2026-12-10\n---\n",
    )
    writeFileSync(
      join(vault, "02_Restrito_Admin", "007-rotina-interna.md"),
      "---\ntitle: Rotina Interna\ndescription: x\ntags:\n  - admin\nnivel: Admin\nresponsavel: Equipe\nultima_revisao: 2026-12-10\n---\n",
    )

    const cat = importer.catalog()
    assert.equal(cat.nextNumber, 8)
    assert.equal(cat.nextPrefix, "008")

    const mdSemDescricao = [
      "# E-mail Corporativo — Configurar assinatura padrão no Outlook Web",
      "",
      "## Objetivo",
      "Padronizar a assinatura de **e-mail** de todos os colaboradores com cargo e ramal. Passo extra que não precisa entrar.",
      "",
      "## Passo a Passo",
      "1. Abra as configurações.",
    ].join("\n")

    const prev = importer.preview({ markdown: mdSemDescricao, tags: ["pop"] }, user)
    assert.equal(prev.slug, "008-email-corporativo-configurar-assinatura")
    assert.equal(
      prev.frontmatter.description,
      "Padronizar a assinatura de e-mail de todos os colaboradores com cargo e ramal.",
    )
    assert.equal(prev.suggestedShelf.id, "01_Oficial/04-Procedimentos-POPs")
    assert.match(prev.suggestedShelf.reason, /#pop/)

    // Ao editar mantendo o slug explícito já numerado, preserva 003-... sem renumerar
    const editPrev = importer.preview(
      { markdown: "## Objetivo\nAtualizado.", title: "Outro POP revisado", slug: "003-outro-pop" },
      user,
    )
    assert.equal(editPrev.slug, "003-outro-pop")
    assert.equal(editPrev.collision.exists, true)
    assert.equal(editPrev.suggestedSlug, "008-outro-pop")
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("protege código com #, base64 no resumo, slug index, aspas YAML, embed Obsidian e rascunhos com underscore", () => {
  const { dir, vault, db, user, importer } = setupVault()
  try {
    // 1. Comentário # dentro de bloco de código não vira título nem é removido
    const mdCodigo = [
      "## Comandos",
      "```bash",
      "# comentario que deve ficar intacto",
      "echo ok",
      "```",
    ].join("\n")
    const pCod = importer.preview({ markdown: mdCodigo, title: 'Erro: "Acesso" #1' }, user)
    assert.match(pCod.markdown, /# comentario que deve ficar intacto/)
    assert.equal(pCod.frontmatter.title, 'Erro: "Acesso" #1')
    // Reimportar o próprio Markdown gerado não duplica barras nas aspas
    const pRe = importer.preview({ markdown: pCod.markdown }, user)
    assert.equal(pRe.frontmatter.title, 'Erro: "Acesso" #1')

    // 2. Documento visual só com base64 no rodapé não contamina description e não engole texto seguinte
    const mdB64 = [
      "## Passos",
      "1. Veja o print:",
      "![Print][image1]",
      `[image1]: <data:image/png;base64,${PNG_1X1_B64}>`,
      "",
      "Paragrafo final preservado.",
    ].join("\n")
    const pB64 = importer.preview({ markdown: mdB64, title: "Visual" }, user)
    assert.ok(!pB64.frontmatter.description.includes("data:image"))
    assert.equal(pB64.validation.blocking.length, 0)
    assert.match(pB64.markdown, /Paragrafo final preservado\./)

    // 3. Slug "index" é bloqueado no preview/commit
    assert.throws(
      () => importer.preview({ markdown: "## Oi\nTexto.", slug: "index" }, user),
      (err) => err.status === 400,
    )

    // 4. Embed Obsidian ![[foto.png]] enviado por upload é renomeado sem duplicar em Imagens Anexadas
    const pObs = importer.preview(
      {
        markdown: "## Tela\n![[foto.png|Minha tela|500]]",
        title: "Obsidian Embed",
        images: [{ name: "foto.png", dataBase64: PNG_1X1_B64, alt: "foto", altEdited: false }],
      },
      user,
    )
    assert.match(pObs.markdown, /!\[\[001-obsidian-embed-01\.png\|Minha tela\|500\]\]/)
    assert.ok(!pObs.markdown.includes("## Imagens Anexadas"))

    // 5. Rascunho com underscore não deleta o arquivo com hífen
    writeFileSync(join(vault, "00_Rascunhos", "guia_vpn.md"), "---\ntitle: Com underscore\n---\n")
    writeFileSync(join(vault, "00_Rascunhos", "guia-vpn.md"), "---\ntitle: Com hifen\n---\n")
    assert.equal(importer.readDraft("guia_vpn").frontmatter.title, "Com underscore")
    importer.deleteDraft("guia_vpn")
    assert.ok(!existsSync(join(vault, "00_Rascunhos", "guia_vpn.md")))
    assert.ok(existsSync(join(vault, "00_Rascunhos", "guia-vpn.md")))
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
