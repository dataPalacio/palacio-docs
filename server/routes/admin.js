import express, { Router } from "express"
import { existsSync, readFileSync, statSync } from "node:fs"
import { extname, resolve } from "node:path"
import { hashPassword } from "../services/auth.js"
import { AiError } from "../services/ai-adapter.js"
import { ImportError } from "../services/importer.js"
import { PublishError } from "../services/publisher.js"
import { findStaleGuides } from "../services/stale.js"

const ADMIN_HTML = readFileSync(new URL("../views/admin.html", import.meta.url), "utf8")
const USERNAME = /^[a-z0-9._-]{3,32}$/
const validPassword = (p) => typeof p === "string" && p.length >= 8 && p.length <= 256
const id = (req) => (/^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN)

export function adminRoutes(db, publisher, vaultPath, importer, aiAdapter) {
  const router = Router()

  router.get("/admin", (_req, res) => res.type("html").send(ADMIN_HTML))

  // Escritas só com JSON: junto com SameSite=Lax, impede CSRF por formulário de outro site.
  router.use("/api/admin", (req, res, next) =>
    req.method === "GET" || req.is("application/json") ? next() : res.status(415).json({ error: "Envie JSON" }),
  )
  router.use("/api/admin/import", express.json({ limit: "20mb" }))

  /* ── Usuários ── */

  router.get("/api/admin/users", (_req, res) => {
    res.json(db.prepare("SELECT id, username, full_name, role, active, created_at FROM users ORDER BY username").all())
  })

  router.post("/api/admin/users", (req, res) => {
    const { username, full_name, password, role } = req.body ?? {}
    const name = typeof username === "string" ? username.trim().toLowerCase() : ""
    if (!USERNAME.test(name)) return res.status(400).json({ error: "Usuário: 3 a 32 caracteres (a-z, 0-9, . _ -)" })
    if (typeof full_name !== "string" || !full_name.trim() || full_name.length > 120) {
      return res.status(400).json({ error: "Nome completo obrigatório" })
    }
    if (!validPassword(password)) return res.status(400).json({ error: "Senha: mínimo de 8 caracteres" })
    if (role !== "user" && role !== "admin") return res.status(400).json({ error: "Perfil deve ser 'user' ou 'admin'" })
    try {
      const { lastInsertRowid } = db
        .prepare("INSERT INTO users (username, full_name, password_hash, role) VALUES (?, ?, ?, ?)")
        .run(name, full_name.trim(), hashPassword(password), role)
      res.status(201).json({ id: Number(lastInsertRowid), username: name, full_name: full_name.trim(), role })
    } catch (err) {
      if (err.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "Usuário já existe" })
      throw err
    }
  })

  router.patch("/api/admin/users/:id", (req, res) => {
    const userId = id(req)
    const { active, password } = req.body ?? {}
    if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId)) return res.status(404).json({ error: "Usuário não encontrado" })
    if (active === undefined && password === undefined) return res.status(400).json({ error: "Nada para alterar" })
    if (active !== undefined) {
      if (typeof active !== "boolean") return res.status(400).json({ error: "active deve ser true/false" })
      // Impede o admin de se trancar para fora do painel.
      if (!active && userId === req.user.id) return res.status(400).json({ error: "Você não pode desativar o próprio usuário" })
      db.prepare("UPDATE users SET active = ? WHERE id = ?").run(active ? 1 : 0, userId)
    }
    if (password !== undefined) {
      if (!validPassword(password)) return res.status(400).json({ error: "Senha: mínimo de 8 caracteres" })
      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(password), userId)
    }
    res.json(db.prepare("SELECT id, username, full_name, role, active, created_at FROM users WHERE id = ?").get(userId))
  })

  /* ── Reportes ── */

  router.get("/api/admin/reports", (_req, res) => {
    res.json(
      db
        .prepare(
          `SELECT r.id, r.page_path, r.page_title, r.comment, r.reason, r.status, r.created_at, r.resolved_at, u.full_name AS reported_by,
                  (SELECT COUNT(*) FROM reports o WHERE o.status = 'open' AND o.page_path = r.page_path) AS page_open
           FROM reports r JOIN users u ON u.id = r.reported_by
           ORDER BY r.status = 'resolved', page_open DESC, r.page_path, r.created_at DESC`,
        )
        .all(),
    )
  })

  // Quanto a base está em dia: pendentes (separando desatualizações de sugestões) e tempo médio até a correção.
  router.get("/api/admin/reports/summary", (_req, res) => {
    res.json(
      db
        .prepare(
          `SELECT COUNT(*) FILTER (WHERE status = 'open') AS open,
                  COUNT(*) FILTER (WHERE status = 'open' AND IFNULL(reason, '') NOT IN ('melhoria', 'comentario')) AS open_updates,
                  COUNT(*) FILTER (WHERE status = 'open' AND reason IN ('melhoria', 'comentario')) AS open_suggestions,
                  COUNT(*) FILTER (WHERE status = 'resolved') AS resolved,
                  AVG(julianday(resolved_at) - julianday(created_at)) FILTER (WHERE status = 'resolved') AS avg_days
           FROM reports`,
        )
        .get(),
    )
  })

  router.patch("/api/admin/reports/:id", (req, res) => {
    if (req.body?.status !== "resolved") return res.status(400).json({ error: "Só é possível marcar como 'resolved'" })
    const { changes } = db
      .prepare("UPDATE reports SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'open'")
      .run(id(req))
    if (!changes) return res.status(404).json({ error: "Reporte não encontrado ou já resolvido" })
    res.json({ ok: true })
  })

  /* ── Publicação ── */

  router.get("/api/admin/deployments", (_req, res) => {
    const deployments = db
      .prepare(
        `SELECT d.id, d.git_commit, d.summary, d.status, d.created_at, u.full_name AS triggered_by
         FROM deployments d JOIN users u ON u.id = d.triggered_by
         ORDER BY d.id DESC LIMIT 100`,
      )
      .all()
    res.json({ building: publisher.busy, deployments })
  })

  router.get("/api/admin/deployments/:id/log", (req, res) => {
    const row = db.prepare("SELECT log_output FROM deployments WHERE id = ?").get(id(req))
    if (!row) return res.status(404).json({ error: "Publicação não encontrada" })
    res.type("text").send(row.log_output ?? "")
  })

  const publishing = (action) => async (req, res, next) => {
    try {
      res.json(await action(req))
    } catch (err) {
      if (err instanceof PublishError) return res.status(err.status).json({ error: err.message })
      next(err)
    }
  }

  router.get("/api/admin/stale", (_req, res) => res.json(findStaleGuides(vaultPath)))
  router.get("/api/admin/publish/preview", publishing(() => publisher.preview()))
  router.post("/api/admin/publish", publishing((req) => publisher.publish(req.user)))
  router.post("/api/admin/rollback/:id", publishing((req) => publisher.rollback(id(req), req.user)))

  /* ── Importação para Rascunhos ── */

  const importing = (action) => (req, res, next) => {
    try {
      res.json(action(req))
    } catch (err) {
      if (err instanceof ImportError) return res.status(err.status).json({ error: err.message, details: err.details })
      next(err)
    }
  }

  if (importer) {
    router.get("/api/admin/import/catalog", importing(() => ({ ...importer.catalog(), aiEnabled: Boolean(aiAdapter?.enabled) })))
    router.get("/api/admin/imports", (_req, res) => {
      res.json(
        db
          .prepare(
            `SELECT i.id, i.slug, i.target_path, i.images_count, i.warnings_count, i.status, i.created_at, u.full_name AS imported_by
             FROM imports i JOIN users u ON u.id = i.imported_by
             ORDER BY i.id DESC LIMIT 30`,
          )
          .all(),
      )
    })
    router.post("/api/admin/import/preview", importing((req) => importer.preview(req.body, req.user)))
    router.post("/api/admin/import/commit", importing((req) => importer.commit(req.body, req.user)))
    router.get("/api/admin/drafts/:slug", importing((req) => importer.readDraft(req.params.slug)))
    router.delete("/api/admin/drafts/:slug", importing((req) => importer.deleteDraft(req.params.slug)))
    router.post(
      "/api/admin/drafts/:slug/promote",
      importing((req) => importer.promoteDraft({ slug: req.params.slug, destination: req.body?.destination })),
    )

    // Serve imagens de vault/_anexos/ ao vivo para a prévia visual de rascunhos ainda não publicados (restrito a Admin).
    const EXT_ANEXO_PREVIEW = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"])
    router.get("/api/admin/anexo/*path", (req, res) => {
      const partes = Array.isArray(req.params.path) ? req.params.path : [String(req.params.path ?? "")]
      const rel = partes.join("/").replace(/\\/g, "/").replace(/^\/+/, "")
      if (!rel || rel.includes("..")) return res.status(400).end()
      const baseDir = resolve(vaultPath, "_anexos")
      const alvo = resolve(baseDir, ...rel.split("/"))
      if (!alvo.startsWith(`${baseDir}\\`) && !alvo.startsWith(`${baseDir}/`)) return res.status(403).end()
      if (!EXT_ANEXO_PREVIEW.has(extname(alvo).toLowerCase())) return res.status(403).end()
      if (!existsSync(alvo) || !statSync(alvo).isFile()) return res.status(404).end()
      res.set("Cache-Control", "private, no-cache")
      res.sendFile(alvo)
    })
    router.post("/api/admin/import/ai-adapt", async (req, res, next) => {
      try {
        if (!aiAdapter?.enabled) {
          return res.status(503).json({ error: "Adaptação com IA está desligada no servidor." })
        }
        const adapted = await aiAdapter.adapt({
          markdown: req.body?.markdown,
          title: req.body?.title,
          nivel: req.body?.nivel,
          allowRestricted: req.body?.allowRestricted === true,
          catalog: importer.catalog(),
        })
        res.json(adapted)
      } catch (err) {
        if (err instanceof AiError) return res.status(err.status).json({ error: err.message })
        next(err)
      }
    })
  }

  return router
}
