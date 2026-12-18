import express from "express"
import session from "express-session"
import makeSqliteStore from "better-sqlite3-session-store"
import { join } from "node:path"
import { openDb } from "./db.js"
import { loadUser, requireAdmin, requireAuth } from "./services/auth.js"
import { authRoutes } from "./routes/auth.js"
import { adminRoutes } from "./routes/admin.js"
import { reportRoutes } from "./routes/reports.js"
import { createPublisher } from "./services/publisher.js"
import { createImporter } from "./services/importer.js"
import { createAiAdapter } from "./services/ai-adapter.js"

const SqliteStore = makeSqliteStore(session)
const TWELVE_HOURS = 12 * 60 * 60 * 1000

export function createApp({ dbPath, distDir, sessionSecret, initialAdminPassword, vaultPath, gitDir, runBuild, aiConfig }) {
  const db = openDb(dbPath, initialAdminPassword)
  const publisher = createPublisher({ db, vaultPath, gitDir, runBuild })
  const importer = createImporter({ db, vaultPath, publisher })
  const aiAdapter = createAiAdapter(aiConfig)
  const app = express()
  app.disable("x-powered-by")

  app.use((_req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" })
    next()
  })
  // Único conteúdo público: CSS/imagens da tela de login. Nada de dist/ antes do requireAuth.
  app.use("/_assets", express.static(join(import.meta.dirname, "public")))

  // Limite global de 16kb; apenas a rota autenticada de importação Admin aceita payload maior para .md + imagens.
  const smallJson = express.json({ limit: "16kb" })
  app.use((req, res, next) => (req.path.startsWith("/api/admin/import") ? next() : smallJson(req, res, next)))
  app.use(express.urlencoded({ extended: false, limit: "16kb" }))
  app.use(
    session({
      name: "palacio.sid",
      secret: sessionSecret,
      store: new SqliteStore({ client: db }),
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: { httpOnly: true, sameSite: "lax", maxAge: TWELVE_HOURS },
    }),
  )
  app.use(loadUser(db))

  app.use(authRoutes(db, requireAuth))
  app.use(["/admin", "/api/admin"], requireAuth, requireAdmin)
  app.use(adminRoutes(db, publisher, vaultPath, importer, aiAdapter))
  app.use("/api/reports", requireAuth)
  app.use(reportRoutes(db))
  app.use("/api", (_req, res) => res.status(404).json({ error: "Rota inexistente" }))

  // Isolamento: cada perfil só enxerga a pasta do seu próprio build.
  const builds = { user: join(distDir, "build-n1"), admin: join(distDir, "build-admin") }
  const statics = Object.fromEntries(
    Object.entries(builds).map(([role, dir]) => [
      role,
      express.static(dir, { extensions: ["html"], setHeaders: (res) => res.set("Cache-Control", "private, no-cache") }),
    ]),
  )
  app.use(requireAuth, (req, res, next) => statics[req.user.role](req, res, next))
  app.use(requireAuth, (req, res) => {
    res.status(404).sendFile(join(builds[req.user.role], "404.html"), (err) => {
      if (err && !res.headersSent) res.type("text").send("Página não encontrada. O portal ainda não foi publicado?")
    })
  })

  app.use((err, _req, res, _next) => {
    if (res.headersSent) return
    if (err?.type === "entity.too.large" || err?.status === 413) {
      return res.status(413).json({ error: "Envio excede o limite permitido pelo servidor (20 MB)." })
    }
    if (err?.type === "entity.parse.failed" || err?.status === 400) {
      return res.status(400).json({ error: "Corpo JSON inválido." })
    }
    console.error(err)
    res.status(500).json({ error: "Erro interno" })
  })

  return { app, db }
}
