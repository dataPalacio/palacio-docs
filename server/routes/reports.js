import { Router } from "express"

// Motivos do botão global. "outro", "melhoria" e "comentario" exigem texto; os demais enviam em 1 clique.
export const REASONS = ["passo", "tela", "link", "outro", "melhoria", "comentario"]
const COMMENT_REQUIRED_MSG = {
  outro: "Descreva o que está desatualizado (até 1000 caracteres)",
  melhoria: "Descreva sua sugestão de melhoria (até 1000 caracteres)",
  comentario: "Escreva seu comentário sobre o tópico (até 1000 caracteres)",
}

const text = (v, max) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null)

export function reportRoutes(db) {
  const router = Router()
  const insert = db.prepare("INSERT INTO reports (page_path, page_title, comment, reason, reported_by) VALUES (?, ?, ?, ?, ?)")
  // Mesmo técnico, mesma página, mesmo motivo e mesmo texto ainda em aberto: é repetição, não um reporte novo.
  const findOpen = db.prepare(
    "SELECT id FROM reports WHERE status = 'open' AND reported_by = ? AND page_path = ? AND comment = ? AND IFNULL(reason, '') = ?",
  )

  router.post("/api/reports", (req, res) => {
    // Só JSON: um formulário de outro site não consegue enviar esse Content-Type sem preflight CORS.
    if (!req.is("application/json")) return res.status(415).json({ error: "Envie JSON" })
    const pagePath = text(req.body?.page_path, 300)
    const pageTitle = text(req.body?.page_title, 300)
    const reason = REASONS.includes(req.body?.reason) ? req.body.reason : null
    const comment = text(req.body?.comment, 1000) ?? ""
    // Caminho interno: "//host" ou "/\host" virariam link externo no painel Admin.
    if (!pagePath || !/^\/(?![/\\])/.test(pagePath) || !pageTitle) return res.status(400).json({ error: "Página inválida" })
    if (!reason && !comment) return res.status(400).json({ error: "Escolha o motivo ou escreva uma mensagem" })
    if (reason && COMMENT_REQUIRED_MSG[reason] && !comment) {
      return res.status(400).json({ error: COMMENT_REQUIRED_MSG[reason] })
    }
    const repeated = findOpen.get(req.user.id, pagePath, comment, reason ?? "")
    if (repeated) return res.json({ id: repeated.id, duplicate: true })
    const { lastInsertRowid } = insert.run(pagePath, pageTitle, comment, reason, req.user.id)
    res.status(201).json({ id: Number(lastInsertRowid) })
  })

  return router
}
