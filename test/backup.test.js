import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Database from "better-sqlite3"
import { openDb } from "../server/db.js"
import { backup } from "../scripts/backup.mjs"

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "palacio-docs-bkp-"))
  const vaultPath = join(dir, "vault")
  mkdirSync(join(vaultPath, "01_Oficial"), { recursive: true })
  writeFileSync(join(vaultPath, "01_Oficial", "index.md"), "home")
  const dbPath = join(dir, "test.db")
  openDb(dbPath, "admin-senha-123") // banco aberto (WAL) durante o backup, como no servidor
  const gitDir = join(dir, "vault.git")
  const git = (...a) => execFileSync("git", [`--git-dir=${gitDir}`, `--work-tree=${vaultPath}`, ...a], { stdio: "pipe" })
  git("init", "--quiet")
  git("add", "-A")
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "v1")
  return { dir, vaultPath, dbPath, gitDir, dest: join(dir, "backup") }
}

test("backup restaura: banco abre com usuários, bundle Git válido e vault copiado", async () => {
  const s = setup()
  const target = await backup(s)

  const db = new Database(join(target, "palacio-docs.db"), { readonly: true })
  assert.equal(db.prepare("SELECT username FROM users").get().username, "admin")
  db.close()

  execFileSync("git", ["bundle", "verify", join(target, "vault.bundle")], { stdio: "pipe" })
  const restored = join(s.dir, "restaurado.git")
  execFileSync("git", ["clone", "--quiet", "--mirror", join(target, "vault.bundle"), restored], { stdio: "pipe" })
  assert.equal(execFileSync("git", [`--git-dir=${restored}`, "log", "--format=%s"], { encoding: "utf8" }).trim(), "v1")

  assert.equal(readFileSync(join(target, "vault", "01_Oficial", "index.md"), "utf8"), "home")
})

test("retenção mantém só os N backups mais recentes", async () => {
  const s = setup()
  for (let day = 1; day <= 4; day++) await backup({ ...s, keep: 2, now: new Date(`2026-12-0${day}T03:00:00Z`) })
  assert.deepEqual(readdirSync(s.dest), ["palacio-docs-2026-12-03-03-00-00", "palacio-docs-2026-12-04-03-00-00"])
  assert.ok(existsSync(join(s.dest, "palacio-docs-2026-12-04-03-00-00", "palacio-docs.db")))
})
