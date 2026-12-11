// Backup do Palacio Docs: banco SQLite (cópia consistente, com WAL), histórico Git do vault e a pasta do vault.
// Uso: node scripts/backup.mjs   (destino em BACKUP_DIR no .env; use OUTRO disco)
// Agende diariamente no Agendador de Tarefas do Windows — ver README, seção "Backup e restauração".
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import Database from "better-sqlite3"

const KEEP = 14 // backups diários mantidos

export async function backup({ dbPath, gitDir, vaultPath, dest, keep = KEEP, now = new Date() }) {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-")
  const target = join(dest, `palacio-docs-${stamp}`)
  mkdirSync(target, { recursive: true })

  // db.backup() usa a API de backup do SQLite: consistente mesmo com o servidor gravando (WAL).
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    await db.backup(join(target, "palacio-docs.db"))
  } finally {
    db.close()
  }

  if (existsSync(join(gitDir, "HEAD"))) {
    execFileSync("git", ["-c", "safe.directory=*", `--git-dir=${gitDir}`, "bundle", "create", join(target, "vault.bundle"), "--all"], {
      stdio: "pipe",
      windowsHide: true,
    })
  }

  cpSync(vaultPath, join(target, "vault"), {
    recursive: true,
    // Estado local do Obsidian não precisa de backup.
    filter: (src) => !/[\\/]\.obsidian[\\/](workspace.*\.json|cache)$/.test(src),
  })

  // Retenção: os nomes têm data ISO, então a ordem alfabética é a cronológica.
  const old = readdirSync(dest)
    .filter((n) => n.startsWith("palacio-docs-"))
    .sort()
    .slice(0, -keep)
  for (const name of old) rmSync(join(dest, name), { recursive: true, force: true, maxRetries: 5 })

  return target
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ROOT = resolve(import.meta.dirname, "..")
  try {
    process.loadEnvFile(join(ROOT, ".env"))
  } catch (err) {
    if (err.code !== "ENOENT") throw err
  }
  if (!process.env.BACKUP_DIR) {
    console.error("Defina BACKUP_DIR no .env (pasta em outro disco), ex.: BACKUP_DIR=D:\\Backup\\Palacio-Docs")
    process.exit(1)
  }
  const target = await backup({
    dbPath: join(ROOT, "server", "data", "palacio-docs.db"),
    gitDir: join(ROOT, "server", "data", "vault.git"),
    vaultPath: resolve(ROOT, process.env.VAULT_PATH ?? "vault"),
    dest: resolve(process.env.BACKUP_DIR),
  })
  console.log(`Backup gravado em ${target}`)
}
