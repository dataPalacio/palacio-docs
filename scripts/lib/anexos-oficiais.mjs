import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { basename, extname, join, relative, resolve, sep } from "node:path"

const WIKI_REF = /!?\[\[([^\]\n]+)\]\]/g
const MD_ANEXO_REF = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/
const INTERNO = /^>\s*\[!interno\][^\n]*\n(?:>[^\n]*(?:\n|$))*/gim
const PASTAS_RESTRITAS = new Set(["rascunhos", "restrito"])

function mascararBlocosCodigo(texto) {
  const linhas = texto.split(/\r?\n/)
  let char = null
  let len = 0
  return linhas
    .map((linha) => {
      const m = linha.match(FENCE)
      if (char === null) {
        if (m) {
          char = m[2][0]
          len = m[2].length
          return ""
        }
        return linha
      }
      if (m && m[2][0] === char && m[2].length >= len && !m[3].trim()) {
        char = null
        len = 0
      }
      return ""
    })
    .join("\n")
}

function decodificarSeguro(valor) {
  try {
    return decodeURIComponent(valor)
  } catch {
    return valor
  }
}

function normalizarAlvo(bruto) {
  const semAlias = decodificarSeguro(bruto.split(/\\?\||#/)[0].trim())
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
  if (!semAlias || /^https?:\/\//i.test(semAlias) || /^data:/i.test(semAlias)) return null
  const ext = extname(semAlias).toLowerCase()
  if (!ext || ext === ".md") return null
  return semAlias.toLowerCase()
}

function coletarReferenciasOficiais(dir, refsRel = new Set(), refsBase = new Set()) {
  if (!existsSync(dir)) return { refsRel, refsBase }
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      coletarReferenciasOficiais(full, refsRel, refsBase)
      continue
    }
    if (!e.name.endsWith(".md")) continue
    // Remove blocos de código e blocos > [!interno] (restritos ao Admin) antes de coletar anexos oficiais.
    const textoVisivel = mascararBlocosCodigo(readFileSync(full, "utf8")).replace(INTERNO, "")
    for (const m of textoVisivel.matchAll(WIKI_REF)) {
      const alvo = normalizarAlvo(m[1])
      if (!alvo) continue
      const semPrefixo = alvo.replace(/^_anexos\//, "")
      refsRel.add(semPrefixo)
      if (!semPrefixo.includes("/")) refsBase.add(semPrefixo)
    }
    for (const m of textoVisivel.matchAll(MD_ANEXO_REF)) {
      const bruto = m[1].replace(/\\/g, "/").replace(/^(?:\.\.\/)+/, "")
      // Para links sem "!", só considera se apontar explicitamente para _anexos/ ou arquivo não-.md local
      if (!m[0].startsWith("!") && !/^_anexos\//i.test(bruto)) continue
      const limpo = bruto.replace(/^_anexos\//i, "")
      const alvo = normalizarAlvo(limpo)
      if (!alvo) continue
      refsRel.add(alvo)
      if (!alvo.includes("/")) refsBase.add(alvo)
    }
  }
  return { refsRel, refsBase }
}

/**
 * Filtro do cpSync para `_anexos` no build N1.
 * Copia apenas arquivos referenciados em conteúdo visível de `01_Oficial/` (fora de `> [!interno]` e código),
 * ignora subpastas reservadas (`rascunhos/`, `restrito/`) e evita copiar subpastas vazias ou colisões por basename.
 */
export function filtroAnexosOficiais(vault) {
  const raiz = resolve(vault, "_anexos")
  const { refsRel, refsBase } = coletarReferenciasOficiais(join(vault, "01_Oficial"))

  const arquivoPermitido = (relLower) => {
    if (refsRel.has(relLower)) return true
    // Match por basename só vale para arquivos diretamente na raiz de `_anexos/` (evita vazar `_anexos/interno/tela.png`).
    if (!relLower.includes("/") && refsBase.has(basename(relLower))) return true
    return false
  }

  const pastaTemPermitido = (dirAbs) => {
    for (const e of readdirSync(dirAbs, { withFileTypes: true })) {
      const full = join(dirAbs, e.name)
      const rel = relative(raiz, full).split(sep).join("/").toLowerCase()
      if (PASTAS_RESTRITAS.has(rel.split("/")[0])) continue
      if (e.isDirectory()) {
        if (pastaTemPermitido(full)) return true
      } else if (arquivoPermitido(rel)) {
        return true
      }
    }
    return false
  }

  return (origem) => {
    const caminho = resolve(origem)
    if (caminho === raiz) return true
    const rel = relative(raiz, caminho).split(sep).join("/").toLowerCase()
    const primeiraParte = rel.split("/")[0]
    if (PASTAS_RESTRITAS.has(primeiraParte)) return false
    if (statSync(caminho).isDirectory()) return pastaTemPermitido(caminho)
    return arquivoPermitido(rel)
  }
}
