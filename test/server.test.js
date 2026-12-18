import { test, before } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createApp } from "../server/app.js"

let base
let db

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), "palacio-docs-test-"))
  const dist = join(dir, "dist")
  for (const [build, body] of [["build-n1", "N1"], ["build-admin", "ADMIN"]]) {
    mkdirSync(join(dist, build), { recursive: true })
    writeFileSync(join(dist, build, "index.html"), `home ${body}`)
    writeFileSync(join(dist, build, "404.html"), "nao encontrado")
  }
  mkdirSync(join(dist, "build-admin", "00_Rascunhos"))
  writeFileSync(join(dist, "build-admin", "00_Rascunhos", "doc.html"), "rascunho")

  mkdirSync(join(dir, "vault", "01_Oficial"), { recursive: true })
  mkdirSync(join(dir, "vault", "_anexos"), { recursive: true })
  writeFileSync(join(dir, "vault", "01_Oficial", "index.md"), "---\ntitle: Início\ndescription: Portal\n---\n")
  writeFileSync(join(dir, "vault", "_anexos", "rascunho-preview.png"), Buffer.from("89504e470d0a1a0a", "hex"))

  const created = createApp({
    dbPath: join(dir, "test.db"),
    distDir: dist,
    sessionSecret: "x".repeat(32),
    initialAdminPassword: "admin-senha-123",
    vaultPath: join(dir, "vault"),
    gitDir: join(dir, "vault.git"),
    runBuild: async () => ({ ok: true, log: "" }),
  })
  db = created.db
  const { app } = created
  await new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      base = `http://127.0.0.1:${server.address().port}`
      server.unref()
      resolve()
    })
  })
})

const req = (path, { cookie, json, method = json ? "POST" : "GET" } = {}) =>
  fetch(base + path, {
    method,
    redirect: "manual",
    headers: { ...(cookie && { cookie }), ...(json && { "content-type": "application/json" }) },
    body: json && JSON.stringify(json),
  })

async function login(username, password) {
  const res = await req("/api/auth/login", { json: { username, password } })
  assert.equal(res.status, 200)
  return res.headers.get("set-cookie").split(";")[0]
}

test("sem sessão: HTML redireciona para /login e API retorna 401", async () => {
  const page = await req("/02-Guias-Tecnicos/boas-praticas-documentacao")
  assert.equal(page.status, 302)
  assert.match(page.headers.get("location"), /^\/login\?next=/)
  assert.equal((await req("/api/auth/me")).status, 401)
  assert.equal((await req("/admin")).status, 302)
})

test("senha errada é recusada", async () => {
  assert.equal((await req("/api/auth/login", { json: { username: "admin", password: "errada" } })).status, 401)
})

test("admin vê o build admin e cria um user; user fica isolado no build N1", async () => {
  const admin = await login("admin", "admin-senha-123")
  assert.equal(await (await req("/", { cookie: admin })).text(), "home ADMIN")
  assert.equal(await (await req("/00_Rascunhos/doc", { cookie: admin })).text(), "rascunho")
  assert.equal((await req("/admin", { cookie: admin })).status, 200)

  const created = await req("/api/admin/users", {
    cookie: admin,
    json: { username: "Tecnico.N1", full_name: "Técnico N1", password: "user-senha-123", role: "user" },
  })
  assert.equal(created.status, 201)

  const user = await login("tecnico.n1", "user-senha-123")
  assert.deepEqual(await (await req("/api/auth/me", { cookie: user })).json(), {
    username: "tecnico.n1",
    full_name: "Técnico N1",
    role: "user",
  })
  assert.equal(await (await req("/", { cookie: user })).text(), "home N1")
  assert.equal((await req("/00_Rascunhos/doc", { cookie: user })).status, 404)
  assert.equal((await req("/admin", { cookie: user })).status, 403)
  assert.equal((await req("/api/admin/users", { cookie: user })).status, 403)
})

test("logout invalida a sessão", async () => {
  const admin = await login("admin", "admin-senha-123")
  assert.equal((await req("/api/auth/logout", { cookie: admin, json: {} })).status, 200)
  assert.equal((await req("/api/auth/me", { cookie: admin })).status, 401)
})

test("?next externo não vira open redirect", async () => {
  const html = await (await req("/login?next=//evil.example")).text()
  assert.match(html, /name="next" value="\/"/)
})

test("reporte de desatualização: exige login e JSON, valida e grava no SQLite", async () => {
  const report = { page_path: "/02-Guias-Tecnicos/boas-praticas-documentacao", page_title: "Documentação — Boas práticas", comment: "Menu mudou" }
  assert.equal((await req("/api/reports", { json: report })).status, 401)

  const user = await login("tecnico.n1", "user-senha-123")
  assert.equal((await req("/api/reports", { cookie: user, json: { ...report, comment: "  " } })).status, 400)
  assert.equal((await req("/api/reports", { cookie: user, json: { ...report, page_path: "https://x" } })).status, 400)
  assert.equal((await req("/api/reports", { cookie: user, json: { ...report, page_path: "//evil.example" } })).status, 400)
  const form = await fetch(base + "/api/reports", {
    method: "POST",
    headers: { cookie: user, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(report),
  })
  assert.equal(form.status, 415)

  const ok = await req("/api/reports", { cookie: user, json: report })
  assert.equal(ok.status, 201)
  const row = db.prepare("SELECT r.*, u.username FROM reports r JOIN users u ON u.id = r.reported_by WHERE r.id = ?").get((await ok.json()).id)
  assert.equal(row.username, "tecnico.n1")
  assert.equal(row.comment, "Menu mudou")
  assert.equal(row.status, "open")
})

test("reporte com motivo: sem texto só para motivos fixos, e repetição não duplica", async () => {
  const user = await login("tecnico.n1", "user-senha-123")
  const page = { page_path: "/05-POPs/vpn-configurar-dispositivos-moveis", page_title: "VPN — Celular" }
  const total = () => db.prepare("SELECT COUNT(*) AS n FROM reports").get().n

  assert.equal((await req("/api/reports", { cookie: user, json: { ...page, reason: "outro" } })).status, 400)
  assert.equal((await req("/api/reports", { cookie: user, json: { ...page, reason: "inexistente" } })).status, 400)

  const before = total()
  const first = await req("/api/reports", { cookie: user, json: { ...page, reason: "tela" } })
  assert.equal(first.status, 201)
  const { id } = await first.json()
  const row = db.prepare("SELECT reason, comment, status FROM reports WHERE id = ?").get(id)
  assert.deepEqual({ ...row }, { reason: "tela", comment: "", status: "open" })

  const again = await req("/api/reports", { cookie: user, json: { ...page, reason: "tela" } })
  assert.equal(again.status, 200)
  assert.deepEqual(await again.json(), { id, duplicate: true })
  assert.equal(total(), before + 1)

  // Mesmo motivo com texto diferente é um reporte novo.
  assert.equal((await req("/api/reports", { cookie: user, json: { ...page, reason: "tela", comment: "Botão ADD sumiu" } })).status, 201)
  assert.equal(total(), before + 2)
})

test("painel admin: escrita exige JSON; admin não se desativa; reporte é resolvido", async () => {
  const admin = await login("admin", "admin-senha-123")
  const me = db.prepare("SELECT id FROM users WHERE username = 'admin'").get()

  const form = await fetch(base + "/api/admin/publish", { method: "POST", headers: { cookie: admin } })
  assert.equal(form.status, 415)

  const self = await req(`/api/admin/users/${me.id}`, { cookie: admin, method: "PATCH", json: { active: false } })
  assert.equal(self.status, 400)

  const tecnico = db.prepare("SELECT id FROM users WHERE username = 'tecnico.n1'").get()
  const off = await req(`/api/admin/users/${tecnico.id}`, { cookie: admin, method: "PATCH", json: { active: false } })
  assert.equal((await off.json()).active, 0)
  assert.equal((await req("/api/auth/login", { json: { username: "tecnico.n1", password: "user-senha-123" } })).status, 401)
  await req(`/api/admin/users/${tecnico.id}`, { cookie: admin, method: "PATCH", json: { active: true, password: "nova-senha-456" } })
  await login("tecnico.n1", "nova-senha-456")

  const [report] = await (await req("/api/admin/reports", { cookie: admin })).json()
  assert.equal(report.status, "open")
  assert.equal(report.page_open, 2) // a página com mais reportes abertos vem primeiro
  const done = await req(`/api/admin/reports/${report.id}`, { cookie: admin, method: "PATCH", json: { status: "resolved" } })
  assert.equal(done.status, 200)
  const again = await req(`/api/admin/reports/${report.id}`, { cookie: admin, method: "PATCH", json: { status: "resolved" } })
  assert.equal(again.status, 404)

  // Pendentes e tempo médio; depois de resolver um da página mais citada, sobra um aberto em cada página.
  const sum = await (await req("/api/admin/reports/summary", { cookie: admin })).json()
  assert.equal(sum.resolved, 1)
  assert.equal(sum.open, 2)
  assert.ok(sum.avg_days >= 0)
  const list = await (await req("/api/admin/reports", { cookie: admin })).json()
  assert.deepEqual(list.filter((r) => r.status === "open").map((r) => r.page_open), [1, 1])
})

test("sugestão de melhoria e comentário: exigem texto e separam no resumo do admin", async () => {
  const user = await login("tecnico.n1", "nova-senha-456")
  const admin = await login("admin", "admin-senha-123")
  const page = { page_path: "/05-POPs/limpar-cache-navegadores", page_title: "Limpar Cache" }

  assert.equal((await req("/api/reports", { cookie: user, json: { ...page, reason: "melhoria" } })).status, 400)
  assert.equal((await req("/api/reports", { cookie: user, json: { ...page, reason: "comentario", comment: "   " } })).status, 400)

  const sug = await req("/api/reports", { cookie: user, json: { ...page, reason: "melhoria", comment: "Incluir atalho do Edge" } })
  assert.equal(sug.status, 201)
  const com = await req("/api/reports", { cookie: user, json: { ...page, reason: "comentario", comment: "Funcionou bem no atendimento" } })
  assert.equal(com.status, 201)

  const sum = await (await req("/api/admin/reports/summary", { cookie: admin })).json()
  assert.equal(sum.open_suggestions, 2)
  assert.equal(sum.open_updates, 2)
})

test("importador web: restrito a admin, gera prévia sem gravar e salva rascunho em 00_Rascunhos", async () => {
  const user = await login("tecnico.n1", "nova-senha-456")
  const admin = await login("admin", "admin-senha-123")

  assert.equal((await req("/api/admin/import/catalog", { cookie: user })).status, 403)
  assert.equal((await req("/api/admin/import/preview", { cookie: user, json: { markdown: "## Oi" } })).status, 403)

  const cat = await req("/api/admin/import/catalog", { cookie: admin })
  assert.equal(cat.status, 200)
  assert.equal((await cat.json()).aiEnabled, false)
  assert.equal((await req("/api/admin/import/ai-adapt", { cookie: admin, json: { markdown: "## Oi" } })).status, 503)

  const prev = await req("/api/admin/import/preview", {
    cookie: admin,
    json: { markdown: "# Guia Rápido\n\n## Passos\n1. Abrir.", description: "Resumo", tags: "suporte" },
  })
  assert.equal(prev.status, 200)
  const prevData = await prev.json()
  assert.equal(prevData.targetPath, "00_Rascunhos/001-guia-rapido.md")

  const commit = await req("/api/admin/import/commit", {
    cookie: admin,
    json: { markdown: "# Guia Rápido\n\n## Passos\n1. Abrir.", description: "Resumo", tags: "suporte" },
  })
  assert.equal(commit.status, 200)
  assert.equal((await commit.json()).ok, true)

  const hist = await (await req("/api/admin/imports", { cookie: admin })).json()
  assert.equal(hist.length, 1)
  assert.equal(hist[0].slug, "001-guia-rapido")

  // Ler rascunho salvo, promover para 02_Restrito_Admin e testar exclusão em outro rascunho
  const lido = await req("/api/admin/drafts/001-guia-rapido", { cookie: admin })
  assert.equal(lido.status, 200)
  assert.equal((await lido.json()).slug, "001-guia-rapido")

  const promo = await req("/api/admin/drafts/001-guia-rapido/promote", {
    cookie: admin,
    json: { destination: "02_Restrito_Admin" },
  })
  assert.equal(promo.status, 200)
  assert.equal((await promo.json()).to, "02_Restrito_Admin/001-guia-rapido.md")

  // Criar e excluir outro rascunho (recebe numeração sequencial 002-)
  const second = await (
    await req("/api/admin/import/commit", {
      cookie: admin,
      json: { markdown: "# Rascunho Descartável\n\n## Teste\nOk.", description: "Temp", tags: "teste" },
    })
  ).json()
  assert.equal(second.slug, "002-rascunho-descartavel")
  const del = await req(`/api/admin/drafts/${second.slug}`, { cookie: admin, method: "DELETE", json: {} })
  assert.equal(del.status, 200)
  assert.equal((await req(`/api/admin/drafts/${second.slug}`, { cookie: admin })).status, 404)

  // Rota de prévia de anexos em vault/_anexos/ (restrita a admin, bloqueia path traversal e não-imagens)
  assert.equal((await req("/api/admin/anexo/rascunho-preview.png", { cookie: user })).status, 403)
  assert.equal((await req("/api/admin/anexo/rascunho-preview.png", { cookie: admin })).status, 200)
  assert.equal((await req("/api/admin/anexo/..%2F01_Oficial%2Findex.md", { cookie: admin })).status, 400)
  assert.equal((await req("/api/admin/anexo/teste.md", { cookie: admin })).status, 403)
})
