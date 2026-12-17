import { execFile } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { promisify } from "node:util"
import { auditVault } from "./validator.js"

const run = promisify(execFile)
const LOG_LIMIT = 20_000
// Arquivos de sync/edição em andamento (Google Drive, Office, LibreOffice, Obsidian).
const SYNC_TEMP = /^~\$|^\.~lock\.|\.tmp$|\.crdownload$|^\.goutputstream-/i
// O que não entra nos snapshots: estado local do Obsidian e lixeira.
const GIT_EXCLUDE = [".obsidian/workspace*.json", ".obsidian/cache", ".trash/", "desktop.ini", ".DS_Store"]
// Árvore vazia do Git: base de comparação quando ainda não houve publicação.
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

export class PublishError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/**
 * Snapshot Git do vault + build duplo, com lock de concorrência.
 * O repositório (gitDir) fica FORA do vault: um .git dentro da pasta do Google Drive é corrompido pela sincronização.
 */
export function createPublisher({ db, vaultPath, gitDir, runBuild }) {
  let busy = false

  const gitIn = async (env, ...args) => {
    const { stdout } = await run(
      "git",
      // safe.directory: o serviço Windows pode rodar com outra conta que não a dona da pasta.
      ["-c", "safe.directory=*", "-c", "core.autocrlf=false", "-c", "core.quotepath=false", `--git-dir=${gitDir}`, `--work-tree=${vaultPath}`, ...args],
      { cwd: vaultPath, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: { ...process.env, ...env } },
    )
    return stdout.trim()
  }
  const git = (...args) => gitIn({}, ...args)

  /** Extrai o commit para uma pasta temporária, com índice próprio: o índice do vault não é tocado. */
  async function exportCommit(commit) {
    const dir = mkdtempSync(join(tmpdir(), "palacio-docs-snap-"))
    const src = join(dir, "vault")
    const env = { GIT_INDEX_FILE: join(dir, "index") }
    await gitIn(env, "read-tree", commit)
    await gitIn(env, "checkout-index", "--all", "--force", `--prefix=${src}/`)
    mkdirSync(src, { recursive: true }) // commit sem arquivos ainda gera a pasta
    return { src, cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
  }

  const liveCommit = () =>
    db.prepare("SELECT git_commit FROM deployments WHERE status = 'success' ORDER BY id DESC LIMIT 1").get()?.git_commit

  async function ensureRepo() {
    if (existsSync(join(gitDir, "HEAD"))) return
    mkdirSync(gitDir, { recursive: true })
    await git("init", "--quiet")
    await git("config", "user.name", "Palacio Docs")
    await git("config", "user.email", "palacio-docs@localhost")
    writeFileSync(join(gitDir, "info", "exclude"), GIT_EXCLUDE.join("\n") + "\n")
  }

  function findSyncTemp(dir, found = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".obsidian" || entry.name === ".trash") continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) findSyncTemp(full, found)
      else if (SYNC_TEMP.test(entry.name)) found.push(relative(vaultPath, full))
    }
    return found
  }

  function validateVault() {
    if (!existsSync(join(vaultPath, "01_Oficial", "index.md"))) {
      throw new PublishError(422, `Vault inválido: falta 01_Oficial/index.md em ${vaultPath}`)
    }
    const temp = findSyncTemp(vaultPath)
    if (temp.length > 0) {
      throw new PublishError(409, `Sincronização/edição em andamento. Aguarde e tente de novo: ${temp.slice(0, 5).join(", ")}`)
    }
  }

  /** Commita o estado atual do vault (se mudou) e devolve o hash do HEAD. */
  async function snapshot(message, user) {
    await git("add", "-A")
    const hasHead = await git("rev-parse", "--verify", "--quiet", "HEAD").then(() => true, () => false)
    const changed = !hasHead || (await git("diff", "--cached", "--quiet").then(() => false, () => true))
    if (changed) {
      await git("commit", "--quiet", "--allow-empty", "-m", message, `--author=${user.full_name} <${user.username}@palacio-docs>`)
    }
    return git("rev-parse", "HEAD")
  }

  async function buildAndRecord({ commit, summary, user, status }) {
    // Compila o commit registrado, não a pasta ao vivo: o que vai ao ar é exatamente o que fica no histórico.
    const snap = await exportCommit(commit)
    let result
    try {
      result = await runBuild(snap.src)
    } finally {
      snap.cleanup()
    }
    const { ok, log } = result
    const { lastInsertRowid } = db
      .prepare("INSERT INTO deployments (git_commit, summary, triggered_by, status, log_output) VALUES (?, ?, ?, ?, ?)")
      .run(commit, summary, user.id, ok ? status : "failed", log.slice(-LOG_LIMIT))
    if (!ok) throw new PublishError(500, "O build falhou; o portal continua na versão anterior. Veja o log da publicação.")
    return db.prepare("SELECT * FROM deployments WHERE id = ?").get(lastInsertRowid)
  }

  async function withLock(fn) {
    if (busy) throw new PublishError(409, "Já existe uma publicação em andamento.")
    busy = true
    try {
      return await fn()
    } finally {
      busy = false
    }
  }

  return {
    get busy() {
      return busy
    },

    /** O que a próxima publicação muda em relação à versão no ar. Não cria commit nem publica. */
    preview: () =>
      withLock(async () => {
        validateVault()
        await ensureRepo()
        await git("add", "-A")
        const base = liveCommit() ?? EMPTY_TREE
        const out = await git("diff", "--cached", "--name-status", "-M", base)
        const changes = out
          ? out.split("\n").map((line) => {
              const [code, a, b] = line.split("\t")
              const status = code[0]
              return status === "R" ? { status, from: a, path: b } : { status, path: a }
            })
          : []
        const audit = auditVault(vaultPath)
        const officialBlockingCount = audit.files
          .filter((f) => f.area === "01_Oficial")
          .reduce((acc, f) => acc + f.blocking.length, 0)
        return { base: base === EMPTY_TREE ? null : base, changes, audit: { ...audit, officialBlockingCount } }
      }),

    publish: (user) =>
      withLock(async () => {
        validateVault()
        const audit = auditVault(vaultPath)
        const officialBlocking = audit.files.filter((f) => f.area === "01_Oficial" && f.blocking.length > 0)
        if (officialBlocking.length > 0) {
          const resumo = officialBlocking
            .slice(0, 3)
            .map((f) => `${f.path}: ${f.blocking[0]}`)
            .join(" | ")
          throw new PublishError(422, `Publicação bloqueada por erro grave em documento oficial: ${resumo}`)
        }
        await ensureRepo()
        const commit = await snapshot(`Publicacao Palacio Docs - ${new Date().toISOString()} por ${user.username}`, user)
        return buildAndRecord({ commit, summary: `Publicação por ${user.full_name}`, user, status: "success" })
      }),

    rollback: (deploymentId, user) =>
      withLock(async () => {
        const target = db.prepare("SELECT * FROM deployments WHERE id = ?").get(deploymentId)
        if (!target) throw new PublishError(404, "Publicação não encontrada.")
        if (target.status === "failed") throw new PublishError(422, "Não é possível reverter para uma publicação que falhou.")
        validateVault()
        await ensureRepo()
        // Guarda antes o estado atual (inclusive o que não foi publicado): a reversão nunca perde trabalho.
        await snapshot(`Estado antes da reversao para ${target.git_commit.slice(0, 8)} por ${user.username}`, user)
        // read-tree --reset -u: diferente de "checkout <commit> -- .", também apaga arquivos criados depois do commit alvo.
        await git("read-tree", "--reset", "-u", target.git_commit)
        const commit = await snapshot(`Reversao para ${target.git_commit.slice(0, 8)} por ${user.username}`, user)
        const deployment = await buildAndRecord({
          commit,
          summary: `Reversão para a publicação #${target.id} por ${user.full_name}`,
          user,
          status: "success",
        })
        db.prepare("UPDATE deployments SET status = 'rolled_back' WHERE id > ? AND id < ? AND status = 'success'").run(
          target.id,
          deployment.id,
        )
        return deployment
      }),
  }
}
