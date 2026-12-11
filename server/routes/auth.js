import { Router } from "express"
import { readFileSync } from "node:fs"
import { hashPassword, verifyPassword } from "../services/auth.js"

const LOGIN_HTML = readFileSync(new URL("../views/login.html", import.meta.url), "utf8")
const ERRORS = {
  credenciais: "Usuário ou senha inválidos.",
  bloqueado: "Muitas tentativas. Aguarde 15 minutos e tente novamente.",
}
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
// Usuário inexistente também paga o custo do scrypt: o tempo de resposta não revela quem existe.
const DUMMY_HASH = hashPassword("palacio-docs-dummy")
const MAX_FAILURES = 10
const WINDOW_MS = 15 * 60 * 1000

// Só aceita caminho interno relativo: evita open redirect via ?next=https://...
const safeNext = (next) => (typeof next === "string" && /^\/(?![\/\\])/.test(next) ? next : "/")

export function authRoutes(db, requireAuth) {
  const router = Router()
  const findUser = db.prepare("SELECT id, password_hash FROM users WHERE username = ? AND active = 1")
  // shortcut: limite de tentativas em memória por IP, zera ao reiniciar o serviço; migrar para o SQLite se houver mais de uma instância.
  const failures = new Map()

  router.get("/login", (req, res) => {
    if (req.user) return res.redirect("/")
    const error = ERRORS[req.query.erro]
    res.type("html").send(
      LOGIN_HTML.replace("{{next}}", () => escapeHtml(safeNext(req.query.next))).replace(
        "{{erro}}",
        () => error ? `<p class="login-error" role="alert">${error}</p>` : "",
      ),
    )
  })

  router.post("/api/auth/login", (req, res, next) => {
    const wantsJson = req.is("application/json")
    const fail = (status, error) => {
      if (wantsJson) return res.status(status).json({ error })
      const params = new URLSearchParams({ erro: status === 429 ? "bloqueado" : "credenciais" })
      if (req.body?.next) params.set("next", safeNext(req.body.next))
      res.redirect(303, `/login?${params}`)
    }

    const now = Date.now()
    const entry = failures.get(req.ip)
    if (entry && now - entry.since < WINDOW_MS && entry.count >= MAX_FAILURES) {
      return fail(429, "Muitas tentativas. Aguarde 15 minutos.")
    }

    const { username, password } = req.body ?? {}
    if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
      return fail(400, "Informe usuário e senha")
    }
    const user = findUser.get(username.trim().toLowerCase())
    const valid = verifyPassword(password, user?.password_hash ?? DUMMY_HASH)
    if (!user || !valid) {
      const fresh = !entry || now - entry.since >= WINDOW_MS
      failures.set(req.ip, { since: fresh ? now : entry.since, count: fresh ? 1 : entry.count + 1 })
      return fail(401, "Usuário ou senha inválidos")
    }

    failures.delete(req.ip)
    // Nova sessão a cada login: impede fixação de sessão.
    req.session.regenerate((err) => {
      if (err) return next(err)
      req.session.userId = user.id
      req.session.save((err) => {
        if (err) return next(err)
        wantsJson ? res.json({ ok: true }) : res.redirect(303, safeNext(req.body.next))
      })
    })
  })

  router.post("/api/auth/logout", requireAuth, (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err)
      res.clearCookie("palacio.sid")
      req.is("application/json") ? res.json({ ok: true }) : res.redirect(303, "/login")
    })
  })

  router.get("/api/auth/me", requireAuth, (req, res) => {
    const { username, full_name, role } = req.user
    res.json({ username, full_name, role })
  })

  return router
}
