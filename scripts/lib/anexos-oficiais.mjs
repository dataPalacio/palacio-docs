import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { basename, extname, join, relative, resolve, sep } from "node:path"

const WIKI_REF = /!?\[\[([^\]\n]+)\]\]/g
const MD_ANEXO_REF = /!\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g
const PASTAS_RESTRITAS = new Set(["rascunhos", "restrito"])

function normalizarAlvo(bruto) {
  const semAlias = bruto.split(/\\?\||#/)[0].trim().replace(/\\/g, "/").replace(/^\/+/, "")
  if (!semAlias) return null
  const ext = extname(semAlias).toLowerCase()
  if (!ext || ext === ".md") return null
  return semAlias.toLowerCase()
}

function coletarReferenciasOficiais(dir, refs = new Set()) {
  if (!existsSync(dir)) return refs
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      coletarReferenciasOficiais(full, refs)
      continue
    }
    if (!e.name.endsWith(".md")) continue
    const texto = readFileSync(full, "utf8")
    for (const m of texto.matchAll(WIKI_REF)) {
      const alvo = normalizarAlvo(m[1])
      if (!alvo) continue
      refs.add(alvo)
      refs.add(basename(alvo))
    }
    for (const m of texto.matchAll(MD_ANEXO_REF)) {
      const limpo = m[1].replace(/\\/g, "/").replace(/^(?:\.\.\/)+/, "").replace(/^_anexos\//i, "")
      const alvo = normalizarAlvo(limpo)
      if (!alvo) continue
      refs.add(alvo)
      refs.add(basename(alvo))
    }
  }
  return refs
}

/**
 * Filtro do cpSync para `_anexos` no build N1.
 * Copia apenas arquivos referenciados por notas em `01_Oficial/` e ignora subpastas reservadas (`rascunhos/`, `restrito/`).
 */
export function filtroAnexosOficiais(vault) {
  const raiz = resolve(vault, "_anexos")
  const refs = coletarReferenciasOficiais(join(vault, "01_Oficial"))

  return (origem) => {
    const caminho = resolve(origem)
    if (caminho === raiz) return true
    const rel = relative(raiz, caminho).split(sep).join("/")
    const primeiraParte = rel.split("/")[0]?.toLowerCase()
    if (PASTAS_RESTRITAS.has(primeiraParte)) return false
    if (statSync(caminho).isDirectory()) return true
    const relLower = rel.toLowerCase()
    return refs.has(relLower) || refs.has(basename(relLower))
  }
}
