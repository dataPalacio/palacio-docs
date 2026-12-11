import { readdirSync } from "node:fs"
import { basename, join, resolve } from "node:path"

function slugsOficiais(dir, slugs = new Set()) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) slugsOficiais(join(dir, e.name), slugs)
    else if (e.name.endsWith(".md")) slugs.add(basename(e.name, ".md"))
  }
  return slugs
}

/**
 * Filtro do cpSync para `_pdf` no build N1. Só passa PDF que está direto em _pdf/ e cujo guia existe em 01_Oficial.
 * Subpastas (como _pdf/rascunhos/, onde o gerador grava PDF de rascunho) nunca chegam ao perfil N1.
 */
export function filtroPdfOficiais(vault) {
  const raiz = resolve(vault, "_pdf")
  const slugs = slugsOficiais(join(vault, "01_Oficial"))
  return (origem) => {
    const caminho = resolve(origem)
    if (caminho === raiz) return true
    if (resolve(caminho, "..") !== raiz || !caminho.toLowerCase().endsWith(".pdf")) return false
    const nome = basename(caminho, ".pdf")
    return slugs.has(nome) || slugs.has(nome.replace(/-usuario$/, ""))
  }
}
