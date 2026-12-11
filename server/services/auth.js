import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto"

// scrypt nativo do Node (sem dependência nativa extra). Formato: scrypt$<salt>$<hash>, ambos em hex.
export function hashPassword(password) {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString("hex")}$${scryptSync(password, salt, 64).toString("hex")}`
}

export function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored).split("$")
  if (scheme !== "scrypt" || !salt || !hash) return false
  const expected = Buffer.from(hash, "hex")
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, "hex"), expected.length), expected)
}

// Relê o usuário no banco a cada requisição: desativar ou trocar o perfil vale na hora, sem esperar a sessão expirar.
export function loadUser(db) {
  const stmt = db.prepare("SELECT id, username, full_name, role FROM users WHERE id = ? AND active = 1")
  return (req, _res, next) => {
    const id = req.session.userId
    req.user = id ? stmt.get(id) : undefined
    if (id && !req.user) delete req.session.userId
    next()
  }
}

export function requireAuth(req, res, next) {
  if (req.user) return next()
  if (req.originalUrl.startsWith("/api/")) return res.status(401).json({ error: "Não autenticado" })
  res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`)
}

export function requireAdmin(req, res, next) {
  if (req.user?.role === "admin") return next()
  res.status(403).json({ error: "Acesso restrito ao perfil Admin" })
}
