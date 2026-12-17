import { join, resolve } from "node:path"
import { mkdirSync } from "node:fs"
import { hostname } from "node:os"
import { execFile } from "node:child_process"
import { createApp } from "./app.js"

const ROOT = resolve(import.meta.dirname, "..")
try {
  process.loadEnvFile(join(ROOT, ".env"))
} catch (err) {
  if (err.code !== "ENOENT") throw err
}

const {
  PORT = "8080",
  HOST = "0.0.0.0",
  SESSION_SECRET,
  INITIAL_ADMIN_PASSWORD,
  OPENROUTER_ENABLED = "false",
  OPENROUTER_API_KEY = "",
  OPENROUTER_MODEL = "openai/gpt-4o-mini",
} = process.env
if (!SESSION_SECRET || SESSION_SECRET.length < 32 || SESSION_SECRET.startsWith("trocar")) {
  console.error("SESSION_SECRET ausente ou fraco no .env (mín. 32 caracteres aleatórios).")
  process.exit(1)
}

mkdirSync(join(ROOT, "server", "data"), { recursive: true })

const ANSI_COLORS = /\x1b\[[0-9;]*m/g

// Build em processo separado: o servidor continua atendendo enquanto o Quartz compila.
// sourcePath: cópia do commit publicado (o build.mjs lê VAULT_PATH).
const runBuild = (sourcePath) =>
  new Promise((done) => {
    execFile(
      process.execPath,
      [join(ROOT, "scripts", "build.mjs"), "n1", "admin"],
      { cwd: ROOT, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: { ...process.env, VAULT_PATH: sourcePath } },
      (err, stdout, stderr) => done({ ok: !err, log: `${stdout}${stderr}`.replace(ANSI_COLORS, "") }),
    )
  })

const { app } = createApp({
  dbPath: join(ROOT, "server", "data", "palacio-docs.db"),
  distDir: join(ROOT, "dist"),
  sessionSecret: SESSION_SECRET,
  initialAdminPassword: INITIAL_ADMIN_PASSWORD,
  vaultPath: resolve(ROOT, process.env.VAULT_PATH ?? "vault"),
  // Histórico Git do vault junto do banco (fora do Google Drive) — mesmo backup que o SQLite.
  gitDir: join(ROOT, "server", "data", "vault.git"),
  runBuild,
  aiConfig: {
    enabled: OPENROUTER_ENABLED.toLowerCase() === "true",
    apiKey: OPENROUTER_API_KEY,
    model: OPENROUTER_MODEL,
  },
})
app
  .listen(Number(PORT), HOST, () => console.log(`Palacio Docs em http://${HOST === "0.0.0.0" ? hostname() : HOST}:${PORT}`))
  .on("error", (err) => {
    // Porta ocupada por outro projeto: mensagem clara em vez de stack trace.
    if (err.code !== "EADDRINUSE") throw err
    console.error(`A porta ${PORT} já está em uso por outro programa. Troque PORT no .env.`)
    process.exit(1)
  })
