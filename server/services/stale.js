import { readdirSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"

export const STALE_MONTHS = 12

// Só os 3 campos usados; o cabeçalho segue o guia do autor (chave: valor numa linha).
function readHeader(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const field = (key) => {
    const v = m && new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(m[1])?.[1].trim()
    return v ? v.replace(/^(["'])(.*)\1$/, "$2") : null
  }
  return { title: field("title"), responsavel: field("responsavel"), ultima_revisao: field("ultima_revisao") }
}

function listGuides(dir, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) listGuides(full, found)
    // index.md é a página da estante (ou a Home), não um guia.
    else if (entry.name.endsWith(".md") && entry.name !== "index.md") found.push(full)
  }
  return found
}

/** Guias de 01_Oficial sem revisão há mais de STALE_MONTHS meses (ou sem data válida), do mais antigo ao mais novo. */
export function findStaleGuides(vaultPath, now = new Date()) {
  const root = join(vaultPath, "01_Oficial")
  const limit = new Date(now)
  limit.setMonth(limit.getMonth() - STALE_MONTHS)
  const cutoff = limit.toISOString().slice(0, 10)

  return listGuides(root)
    .map((file) => {
      const rel = relative(root, file).split(sep).join("/")
      const h = readHeader(readFileSync(file, "utf8"))
      const valid = /^\d{4}-\d{2}-\d{2}$/.test(h.ultima_revisao ?? "") && !Number.isNaN(Date.parse(h.ultima_revisao))
      return {
        path: `01_Oficial/${rel}`,
        url: `/${rel.replace(/\.md$/, "")}`,
        title: h.title ?? rel,
        responsavel: h.responsavel,
        ultima_revisao: valid ? h.ultima_revisao : null,
      }
    })
    .filter((g) => g.ultima_revisao === null || g.ultima_revisao < cutoff)
    .sort((a, b) => (a.ultima_revisao ?? "").localeCompare(b.ultima_revisao ?? "") || a.title.localeCompare(b.title, "pt-BR"))
}
