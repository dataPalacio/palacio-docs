import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openDb } from "../server/db.js"
import { createPublisher } from "../server/services/publisher.js"

function setup({ build = async () => ({ ok: true, log: "ok" }) } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "palacio-docs-pub-"))
  const vault = join(dir, "vault")
  mkdirSync(join(vault, "01_Oficial"), { recursive: true })
  writeFileSync(join(vault, "01_Oficial", "index.md"), "v1")
  const db = openDb(join(dir, "test.db"), "admin-senha-123")
  const gitDir = join(dir, "vault.git")
  const user = db.prepare("SELECT * FROM users WHERE username = 'admin'").get()
  const publisher = createPublisher({ db, vaultPath: vault, gitDir, runBuild: build })
  const log = () => execFileSync("git", [`--git-dir=${gitDir}`, "log", "--format=%s"], { encoding: "utf8" }).trim().split("\n")
  return { vault, db, gitDir, user, publisher, log }
}

test("publicar cria repositório fora do vault, commita e registra a publicação", async () => {
  const { vault, gitDir, user, publisher, log, db } = setup()
  const d = await publisher.publish(user)
  assert.equal(d.status, "success")
  assert.match(d.git_commit, /^[0-9a-f]{40}$/)
  assert.ok(existsSync(join(gitDir, "HEAD")))
  assert.ok(!existsSync(join(vault, ".git")), "nunca cria .git dentro do vault sincronizado")

  // Sem mudanças: reaproveita o HEAD, não cria commit vazio.
  const again = await publisher.publish(user)
  assert.equal(again.git_commit, d.git_commit)
  assert.equal(log().length, 1)
  assert.equal(db.prepare("SELECT COUNT(*) n FROM deployments").get().n, 2)
})

test("reverter restaura conteúdo, apaga arquivos criados depois e preserva o estado anterior no histórico", async () => {
  const { vault, user, publisher, log, db } = setup()
  const first = await publisher.publish(user)

  writeFileSync(join(vault, "01_Oficial", "index.md"), "v2")
  writeFileSync(join(vault, "01_Oficial", "novo.md"), "novo")
  const second = await publisher.publish(user)
  writeFileSync(join(vault, "01_Oficial", "index.md"), "v3 não publicado")

  const back = await publisher.rollback(first.id, user)
  assert.equal(readFileSync(join(vault, "01_Oficial", "index.md"), "utf8"), "v1")
  assert.ok(!existsSync(join(vault, "01_Oficial", "novo.md")))
  assert.equal(back.status, "success")
  assert.equal(db.prepare("SELECT status FROM deployments WHERE id = ?").get(second.id).status, "rolled_back")
  assert.match(log()[0], /^Reversao para/)
  assert.match(log()[1], /^Estado antes da reversao/, "trabalho não publicado (v3) fica salvo no histórico")
})

test("lock: segunda publicação simultânea recebe 409", async () => {
  let release
  const { user, publisher } = setup({ build: () => new Promise((r) => (release = () => r({ ok: true, log: "" }))) })
  const running = publisher.publish(user)
  while (!release) await new Promise((r) => setTimeout(r, 20)) // espera o snapshot Git chegar ao build
  assert.ok(publisher.busy)
  await assert.rejects(publisher.publish(user), { status: 409 })
  release()
  await running
  assert.ok(!publisher.busy)
})

test("build com erro é registrado como failed e libera o lock", async () => {
  const { user, publisher, db } = setup({ build: async () => ({ ok: false, log: "erro de compilação" }) })
  await assert.rejects(publisher.publish(user), { status: 500 })
  const row = db.prepare("SELECT * FROM deployments ORDER BY id DESC").get()
  assert.equal(row.status, "failed")
  assert.equal(row.log_output, "erro de compilação")
  assert.ok(!publisher.busy)
  await assert.rejects(publisher.rollback(row.id, user), { status: 422 })
})

test("arquivo temporário de sincronização bloqueia a publicação", async () => {
  const { vault, user, publisher } = setup()
  writeFileSync(join(vault, "01_Oficial", "~$planilha.xlsx"), "")
  await assert.rejects(publisher.publish(user), { status: 409 })
  rmSync(join(vault, "01_Oficial", "~$planilha.xlsx"))
  await publisher.publish(user)
})

test("build recebe a cópia do commit publicado, não a pasta ao vivo, e a cópia é apagada", async () => {
  let vaultRef, seen, srcDir
  const { vault, user, publisher } = setup({
    build: async (src) => {
      // Simula o Drive gravando no vault depois do snapshot e antes do build.
      writeFileSync(join(vaultRef, "01_Oficial", "index.md"), "editado durante o build")
      srcDir = src
      seen = readFileSync(join(src, "01_Oficial", "index.md"), "utf8")
      return { ok: true, log: "" }
    },
  })
  vaultRef = vault
  await publisher.publish(user)
  assert.equal(seen, "v1")
  assert.ok(!existsSync(srcDir), "pasta temporária removida")
})

test("cópia temporária é removida mesmo com build falhando", async () => {
  let srcDir
  const { user, publisher } = setup({ build: async (src) => ((srcDir = src), { ok: false, log: "x" }) })
  await assert.rejects(publisher.publish(user), { status: 500 })
  assert.ok(!existsSync(srcDir))
})

test("prévia lista inclusão, edição, remoção e movimentação sem criar commit nem publicação", async () => {
  const { vault, user, publisher, log, db } = setup()
  mkdirSync(join(vault, "00_Rascunhos"))
  writeFileSync(join(vault, "00_Rascunhos", "guia.md"), "conteúdo do guia de teste\n".repeat(5))
  writeFileSync(join(vault, "01_Oficial", "velho.md"), "velho")
  await publisher.publish(user)

  writeFileSync(join(vault, "01_Oficial", "index.md"), "v2")
  writeFileSync(join(vault, "01_Oficial", "novo.md"), "novo")
  rmSync(join(vault, "01_Oficial", "velho.md"))
  mkdirSync(join(vault, "01_Oficial", "05-POPs"))
  renameSync(join(vault, "00_Rascunhos", "guia.md"), join(vault, "01_Oficial", "05-POPs", "guia.md"))

  const commits = log().length
  const deployments = db.prepare("SELECT COUNT(*) n FROM deployments").get().n
  const { changes } = await publisher.preview()
  const by = Object.fromEntries(changes.map((c) => [c.path, c]))
  assert.equal(by["01_Oficial/index.md"].status, "M")
  assert.equal(by["01_Oficial/novo.md"].status, "A")
  assert.equal(by["01_Oficial/velho.md"].status, "D")
  assert.deepEqual(by["01_Oficial/05-POPs/guia.md"], { status: "R", from: "00_Rascunhos/guia.md", path: "01_Oficial/05-POPs/guia.md" })
  assert.equal(log().length, commits)
  assert.equal(db.prepare("SELECT COUNT(*) n FROM deployments").get().n, deployments)
})

test("prévia sem mudanças devolve lista vazia; antes da primeira publicação lista tudo como novo", async () => {
  const { user, publisher } = setup()
  const first = await publisher.preview()
  assert.equal(first.base, null)
  assert.deepEqual(first.changes, [{ status: "A", path: "01_Oficial/index.md" }])
  await publisher.publish(user)
  assert.deepEqual((await publisher.preview()).changes, [])
})
