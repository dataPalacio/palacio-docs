// Monta a fonte de cada perfil a partir do vault e compila com o Quartz.
// Uso: node scripts/build.mjs <n1|admin> [admin ...]   |   node scripts/build.mjs n1 --serve
// Com vários perfis, a troca em dist/ só acontece se TODOS compilarem: nunca fica um perfil novo e outro velho.
import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { filtroPdfOficiais } from "./lib/pdf-oficiais.mjs"
import { filtroAnexosOficiais } from "./lib/anexos-oficiais.mjs"

const ROOT = resolve(import.meta.dirname, "..")
const VAULT = resolve(ROOT, process.env.VAULT_PATH ?? "vault")
const QUARTZ = join(ROOT, "quartz")
// Isolamento: o perfil n1 NUNCA recebe 00_Rascunhos nem 02_Restrito_Admin.
const PROFILES = {
  n1: ["01_Oficial", "_anexos", "_pdf"],
  admin: ["01_Oficial", "00_Rascunhos", "02_Restrito_Admin", "_anexos", "_pdf"],
}

const args = process.argv.slice(2)
const serve = args.includes("--serve")
const profiles = args.filter((a) => a !== "--serve")
const invalid = profiles.filter((p) => !PROFILES[p])
if (profiles.length === 0 || invalid.length > 0 || (serve && profiles.length > 1)) {
  console.error(`Uso: node scripts/build.mjs <${Object.keys(PROFILES).join("|")}>... [--serve só com 1 perfil]`)
  process.exit(1)
}

const out = (p) => join(ROOT, "tmp", `build-${p}`)
const dist = (p) => join(ROOT, "dist", `build-${p}`)

for (const profile of profiles) {
  // Fonte fora do repositório: o Quartz respeita .gitignore e ignoraria tmp/.
  const src = join(tmpdir(), `palacio-docs-src-${profile}`)
  rmSync(src, { recursive: true, force: true })
  rmSync(out(profile), { recursive: true, force: true })
  for (const folder of PROFILES[profile]) {
    const from = join(VAULT, folder)
    // O snapshot Git não guarda pasta vazia: só 01_Oficial é obrigatória.
    if (!existsSync(from)) {
      if (folder === "01_Oficial") throw new Error(`Pasta ausente no vault: ${from}`)
      continue
    }
    // 01_Oficial vira a raiz do site (index.md = Home); as demais ficam como subpastas.
    // PDFs e anexos de rascunho/restrito nunca vazam para o perfil N1.
    const filter =
      profile === "n1" && folder === "_pdf"
        ? filtroPdfOficiais(VAULT)
        : profile === "n1" && folder === "_anexos"
          ? filtroAnexosOficiais(VAULT)
          : undefined
    cpSync(from, folder === "01_Oficial" ? src : join(src, folder), { recursive: true, filter })
  }

  console.log(`\n== Compilando perfil ${profile} ==`)
  const quartzArgs = [join("quartz", "bootstrap-cli.mjs"), "build", "-d", src, "-o", out(profile)]
  // Portas fora das usadas por outros projetos da máquina (8080, 8000, 5173).
  if (serve) quartzArgs.push("--serve", "--port", "8421", "--wsPort", "8422")
  const { status } = spawnSync(process.execPath, quartzArgs, { cwd: QUARTZ, stdio: "inherit" })
  if (status !== 0) {
    console.error(`Build ${profile} falhou (código ${status}). dist/ não foi alterado.`)
    process.exit(status ?? 1)
  }
}

// No Windows, renomear falha (EBUSY/EPERM) se o servidor estiver lendo um arquivo naquele instante: tenta de novo.
function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      return renameSync(from, to)
    } catch (err) {
      if (attempt >= 20 || !["EBUSY", "EPERM", "EACCES"].includes(err.code)) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}

mkdirSync(join(ROOT, "dist"), { recursive: true })
for (const profile of profiles) {
  const old = join(ROOT, "tmp", `old-${profile}`)
  rmSync(old, { recursive: true, force: true, maxRetries: 10 })
  if (existsSync(dist(profile))) renameWithRetry(dist(profile), old)
  renameWithRetry(out(profile), dist(profile))
  rmSync(old, { recursive: true, force: true, maxRetries: 10 })
  console.log(`Build ${profile} publicado em ${dist(profile)}`)
}
