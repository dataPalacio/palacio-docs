import { existsSync, readdirSync, readFileSync } from "node:fs"
import { basename, extname, join, relative, sep } from "node:path"

const AREAS_ORDEM = ["01_Oficial", "00_Rascunhos", "02_Restrito_Admin"]
const PASTAS_IGNORADAS = new Set(["_templates", "_anexos", "_pdf"])
const EXT_IMAGEM = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"])
const CAMPOS_NOTA = ["title", "description", "tags", "nivel", "responsavel", "ultima_revisao"]
const CAMPOS_INDEX = ["title", "description"]

const YAML_PERIGOSO = /^(title|description|responsavel):\s*[\[{#:@]/m
const EMBED = /!\[\[([^|\\\]]+(?:\\\|[^|\\\]]+)*?)(?:\\?\|([^|\]]*))?(?:\\?\|(\d+))?\]\]/g
const WIKILINK = /(?<!!)\[\[([^\]\n]+)\]\]/g
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/
const INLINE_CODE = /`[^`\n]+`/g
const INTERNO = /^>\s*\[!interno\][^\n]*\n(?:>[^\n]*(?:\n|$))*/gim
const PENDENTE_TAG = /\[PENDENTE[^\]]*\]/gi
const PENDENTE_MARCADOR = /\b(?:TODO|TBD|FIXME|XXX)\b/g
const NOME_VALIDO = /^[a-z0-9][a-z0-9-]*\.md$/
const CONFLITO_DRIVE = /\(\d+\)\.md$/
const SENSIVEL = [
  { nome: "endereço IP", regex: /\b(?:\d{1,3}\.){3}\d{1,3}\b/ },
  { nome: "caminho de rede", regex: /\\\\[\w.-]+\\/ },
]

export function extrairFrontmatter(texto) {
  const m = texto.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!m) return { fm: null, corpo: texto, offsetLinha: 1 }
  const offsetLinha = texto.slice(0, m[0].length).split("\n").length
  return { fm: m[1], corpo: texto.slice(m[0].length), offsetLinha }
}

function desescaparYaml(valor) {
  const limpo = String(valor ?? "").trim()
  if (limpo.length >= 2 && limpo.startsWith('"') && limpo.endsWith('"')) {
    try {
      return JSON.parse(limpo)
    } catch {
      return limpo.slice(1, -1)
    }
  }
  if (limpo.length >= 2 && limpo.startsWith("'") && limpo.endsWith("'")) {
    return limpo.slice(1, -1).replace(/''/g, "'")
  }
  return limpo
}

export function lerCamposFrontmatter(fm) {
  if (!fm) return {}
  const scalar = (chave) => {
    const m = fm.match(new RegExp(`^${chave}:[ \\t]*(.*)$`, "m"))
    if (!m) return ""
    return desescaparYaml(m[1])
  }
  const tags = []
  const blocoTags = fm.match(/^tags:\s*\r?\n((?:[ \t]+-\s+.+\r?\n?)*)/m)
  if (blocoTags) {
    for (const m of blocoTags[1].matchAll(/^[ \t]+-\s+(.+)$/gm)) {
      const limpo = desescaparYaml(m[1])
      if (limpo) tags.push(limpo)
    }
  } else {
    const inline = fm.match(/^tags:\s*\[([^\]]*)\]/m)
    if (inline) {
      for (const item of inline[1].split(",")) {
        const limpo = desescaparYaml(item)
        if (limpo) tags.push(limpo)
      }
    }
  }
  return {
    title: scalar("title"),
    description: scalar("description"),
    tags,
    nivel: scalar("nivel"),
    responsavel: scalar("responsavel"),
    ultima_revisao: scalar("ultima_revisao"),
    versao_usuario: scalar("versao_usuario"),
  }
}

function mascararCodigo(texto) {
  const linhas = texto.split(/\r?\n/)
  const saida = []
  let abertoChar = null
  let abertoLen = 0
  let temMermaid = false

  for (const linha of linhas) {
    const m = linha.match(FENCE)
    if (abertoChar === null) {
      if (m) {
        const cerca = m[2]
        const info = m[3].trim().toLowerCase()
        abertoChar = cerca[0]
        abertoLen = cerca.length
        if (info.startsWith("mermaid")) temMermaid = true
        saida.push("")
      } else {
        saida.push(linha)
      }
    } else {
      if (m && m[2][0] === abertoChar && m[2].length >= abertoLen && !m[3].trim()) {
        abertoChar = null
        abertoLen = 0
      }
      saida.push("")
    }
  }
  return { texto: saida.join("\n"), temMermaid }
}

function semInlineCode(texto) {
  return texto.replace(INLINE_CODE, "")
}

function dataIsoValida(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false
  const d = new Date(`${valor}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor
}

function caminharMd(dir, encontrados = []) {
  if (!existsSync(dir)) return encontrados
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (!PASTAS_IGNORADAS.has(e.name)) caminharMd(full, encontrados)
    } else if (e.name.endsWith(".md")) {
      encontrados.push(full)
    }
  }
  return encontrados
}

export function indexarVault(vaultPath) {
  const porCaminho = new Map()
  const porStem = new Map()
  const caminhosNotas = []

  const add = (mapa, chave, area) => {
    if (!mapa.has(chave)) mapa.set(chave, new Set())
    mapa.get(chave).add(area)
  }

  for (const area of AREAS_ORDEM) {
    const dirArea = join(vaultPath, area)
    for (const full of caminharMd(dirArea)) {
      const rel = relative(vaultPath, full).split(sep).join("/")
      const semExt = rel.replace(/\.md$/i, "").toLowerCase()
      add(porCaminho, semExt, area)
      caminhosNotas.push([semExt, area])
      const partes = semExt.split("/")
      if (partes.length > 1) add(porCaminho, partes.slice(1).join("/"), area)
      const stem = basename(semExt)
      add(porStem, stem, area)
    }
  }

  const anexos = new Set()
  const dirAnexos = join(vaultPath, "_anexos")
  if (existsSync(dirAnexos)) {
    const walkAnexos = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.name.startsWith(".")) continue
        const full = join(d, e.name)
        if (e.isDirectory()) walkAnexos(full)
        else {
          anexos.add(relative(dirAnexos, full).split(sep).join("/").toLowerCase())
          anexos.add(e.name.toLowerCase())
        }
      }
    }
    walkAnexos(dirAnexos)
  }

  return { porCaminho, porStem, caminhosNotas, anexos }
}

function resolverWikilink(alvoBruto, indice, extraAnexos) {
  const alvo = alvoBruto.split(/\\?\||#/)[0].trim()
  if (!alvo) return new Set(["_self"])

  let norm = alvo.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
  if (norm.startsWith("./")) norm = norm.slice(2)
  const normLower = norm.toLowerCase()

  const ext = extname(normLower)
  if (ext && ext !== ".md") {
    if (
      indice.anexos.has(normLower) ||
      indice.anexos.has(basename(normLower)) ||
      extraAnexos.has(normLower) ||
      extraAnexos.has(basename(normLower))
    ) {
      return new Set(["_anexo"])
    }
    return null
  }

  const semMd = normLower.endsWith(".md") ? normLower.slice(0, -3) : normLower
  if (indice.porCaminho.has(semMd)) return indice.porCaminho.get(semMd)
  if (!semMd.includes("/")) return indice.porStem.get(semMd) ?? null

  const sufixo = `/${semMd}`
  const areas = new Set()
  for (const [chave, area] of indice.caminhosNotas) {
    if (chave.endsWith(sufixo)) areas.add(area)
  }
  return areas.size > 0 ? areas : null
}

/**
 * Valida uma nota contra as convenções do Palacio Docs.
 * Separa erros graves (`blocking`, impedem gravação/publicação) de avisos (`warnings`, informativos).
 */
export function validateNoteContent({ content, relPath, vaultPath, index, extraAttachments = [] }) {
  const indice = index ?? indexarVault(vaultPath)
  const extraAnexos = new Set(extraAttachments.map((n) => String(n).toLowerCase()))
  const normRel = relPath.split(sep).join("/")
  const area = normRel.split("/")[0] ?? ""
  const nomeArquivo = basename(normRel)

  const blocking = []
  const warnings = []

  if (CONFLITO_DRIVE.test(nomeArquivo)) {
    blocking.push(`Nome \`${nomeArquivo}\` indica conflito de sincronização (ex.: Google Drive)`)
  } else if (!NOME_VALIDO.test(nomeArquivo)) {
    warnings.push(`Nome \`${nomeArquivo}\` fora do padrão (use minúsculas, sem acentos e hífens)`)
  }

  const { fm, corpo, offsetLinha } = extrairFrontmatter(content)
  if (fm === null) {
    blocking.push("Sem cabeçalho YAML (bloco --- no topo do arquivo)")
    return { blocking, warnings }
  }

  const campos = lerCamposFrontmatter(fm)
  const ehIndex = nomeArquivo.toLowerCase() === "index.md"
  const obrigatorios = ehIndex ? CAMPOS_INDEX : CAMPOS_NOTA
  for (const campo of obrigatorios) {
    if (!new RegExp(`^${campo}:`, "m").test(fm)) {
      blocking.push(`Cabeçalho YAML sem o campo obrigatório \`${campo}\``)
    } else if (campo === "tags") {
      if (campos.tags.length === 0) blocking.push("Campo `tags` não pode ficar vazio")
    } else if (!campos[campo]) {
      blocking.push(`Campo obrigatório \`${campo}\` está vazio`)
    }
  }
  if (YAML_PERIGOSO.test(fm)) {
    blocking.push("Valor no cabeçalho YAML começa com [ { # : @ sem aspas")
  }

  if (campos.ultima_revisao && !dataIsoValida(campos.ultima_revisao)) {
    blocking.push("Campo `ultima_revisao` fora do formato AAAA-MM-DD")
  }
  if (campos.nivel && !["N1", "Admin"].includes(campos.nivel)) {
    blocking.push("Campo `nivel` deve ser N1 ou Admin")
  }
  if (area === "01_Oficial" && campos.nivel === "Admin") {
    blocking.push("Documento em 01_Oficial/ está marcado com `nivel: Admin` (mova para 02_Restrito_Admin/ ou altere para N1)")
  }
  if (campos.versao_usuario && !["true", "false"].includes(campos.versao_usuario)) {
    blocking.push("Campo `versao_usuario` deve ser true ou false")
  }
  for (const tag of campos.tags) {
    if (tag !== tag.toLowerCase() || /[^a-z0-9-]/.test(tag)) {
      warnings.push(`Tag \`${tag}\` fora do padrão (use minúsculas, sem acento e hífen)`)
    }
  }

  const { texto: corpoSemBloco, temMermaid } = mascararCodigo(corpo)
  const corpoSemCodigo = semInlineCode(corpoSemBloco)

  if (`${fm}\n${corpoSemCodigo}`.includes("data:image")) {
    blocking.push("Imagem em base64 ainda presente no texto (deve ser salva em _anexos/)")
  }

  if (/\[[^\]\n]*(Seu Nome|Nome d|Resumo curto|ex:)[^\]\n]*\]/.test(`${fm}\n${corpoSemCodigo}`)) {
    warnings.push("Sobrou texto de exemplo do modelo entre colchetes")
  }
  if (`${fm}\n${corpoSemCodigo}`.includes("{{date}}")) {
    warnings.push("Sobrou marcador {{date}} do modelo")
  }
  if (/!\[[^\]]*\](\((?!https?:)|\[)/.test(corpoSemCodigo)) {
    warnings.push("Imagem em sintaxe Markdown ![](...): prefira ![[arquivo.png|descrição|largura]]")
  }
  if (/^#\s/m.test(corpoSemBloco)) {
    warnings.push("Título `#` no corpo do texto (o título principal já vem do campo `title`; comece em `##`)")
  }
  if (/\{#[^}]*\}/.test(corpoSemCodigo)) {
    warnings.push("Âncora `{#...}` (típica de exportação do Google Docs) sobrando no texto")
  }
  if (temMermaid) {
    warnings.push("Bloco Mermaid encontrado (não renderiza no portal)")
  }

  // Imagens embarcadas ![[...]] (suporta pipe escapado \| em tabelas)
  for (const m of corpoSemCodigo.matchAll(EMBED)) {
    const arq = m[1].replace(/\\\|/g, "|").split("|")[0].trim()
    const alt = (m[2] ?? "").replace(/\\$/g, "").trim()
    const ext = extname(arq).toLowerCase()
    if (EXT_IMAGEM.has(ext)) {
      const lower = arq.toLowerCase()
      const existe =
        indice.anexos.has(lower) ||
        indice.anexos.has(basename(lower)) ||
        extraAnexos.has(lower) ||
        extraAnexos.has(basename(lower))
      if (!existe) warnings.push(`Imagem \`${arq}\` não encontrada em _anexos/`)
      if (!alt) warnings.push(`Imagem \`${arq}\` sem descrição alternativa (alt)`)
    }
  }

  // Wikilinks internos [[...]]
  const linhas = corpoSemBloco.split(/\r?\n/)
  linhas.forEach((linha, i) => {
    const limpa = semInlineCode(linha)
    const numLinha = offsetLinha + i
    for (const m of limpa.matchAll(WIKILINK)) {
      const conteudo = m[1].trim()
      const exibicao = conteudo.split(/\\?\|/)[0].trim()
      const areas = resolverWikilink(conteudo, indice, extraAnexos)
      if (!areas) {
        warnings.push(`Linha ${numLinha}: link interno não encontrado \`[[${exibicao}]]\``)
      } else if (
        area === "01_Oficial" &&
        !areas.has("_self") &&
        !areas.has("_anexo") &&
        !areas.has("01_Oficial")
      ) {
        blocking.push(
          `Linha ${numLinha}: documento oficial aponta para rascunho/área restrita \`[[${exibicao}]]\` (link quebrado para leitores)`,
        )
      }
    }
    for (const m of limpa.matchAll(PENDENTE_TAG)) {
      warnings.push(`Linha ${numLinha}: pendência aberta ${m[0]}`)
    }
    for (const m of limpa.matchAll(PENDENTE_MARCADOR)) {
      warnings.push(`Linha ${numLinha}: marcador ${m[0]} pendente`)
    }
  })

  // Dados potencialmente sensíveis fora de > [!interno]
  const visivel = corpoSemCodigo.replace(INTERNO, "")
  for (const { nome, regex } of SENSIVEL) {
    if (regex.test(visivel)) {
      warnings.push(`Possível dado interno (${nome}) fora de bloco > [!interno]; revise antes de publicar`)
    }
  }

  return { blocking, warnings }
}

/** Audita todas as notas do vault, separando erros graves (bloqueantes) de avisos. */
export function auditVault(vaultPath) {
  const index = indexarVault(vaultPath)
  const files = []
  let blockingCount = 0
  let warningCount = 0

  for (const area of AREAS_ORDEM) {
    const dirArea = join(vaultPath, area)
    for (const full of caminharMd(dirArea).sort()) {
      const rel = relative(vaultPath, full).split(sep).join("/")
      const content = readFileSync(full, "utf8")
      const { blocking, warnings } = validateNoteContent({ content, relPath: rel, vaultPath, index })
      blockingCount += blocking.length
      warningCount += warnings.length
      if (blocking.length > 0 || warnings.length > 0) {
        files.push({ path: rel, area, blocking, warnings })
      }
    }
  }

  return { blockingCount, warningCount, files }
}

/** Lista tags, estantes e guias já publicados em 01_Oficial/ para sugestões no importador. */
export function listCatalog(vaultPath) {
  const dirOficial = join(vaultPath, "01_Oficial")
  const tagsSet = new Set()
  const guides = []
  const shelves = []

  if (existsSync(dirOficial)) {
    for (const e of readdirSync(dirOficial, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue
      const idxPath = join(dirOficial, e.name, "index.md")
      let label = e.name
      if (existsSync(idxPath)) {
        const { fm } = extrairFrontmatter(readFileSync(idxPath, "utf8"))
        const title = lerCamposFrontmatter(fm).title
        if (title) label = `${title} (${e.name})`
      }
      shelves.push({ id: `01_Oficial/${e.name}`, folder: e.name, label })
    }
  }
  shelves.push({ id: "02_Restrito_Admin", folder: "02_Restrito_Admin", label: "Área Restrita Admin (02_Restrito_Admin)" })

  for (const full of caminharMd(dirOficial).sort()) {
    const rel = relative(dirOficial, full).split(sep).join("/")
    const nome = basename(rel)
    if (nome.toLowerCase() === "index.md") continue
    const content = readFileSync(full, "utf8")
    const { fm } = extrairFrontmatter(content)
    const campos = lerCamposFrontmatter(fm)
    for (const t of campos.tags) {
      const norm = String(t ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
      if (norm) tagsSet.add(norm)
    }
    const partes = rel.split("/")
    guides.push({
      slug: basename(rel, ".md"),
      path: `01_Oficial/${rel}`,
      shelf: partes.length > 1 ? partes[0] : "",
      title: campos.title || basename(rel, ".md"),
      tags: campos.tags,
    })
  }

  return {
    tags: [...tagsSet].sort((a, b) => a.localeCompare(b, "pt-BR")),
    guides: guides.sort((a, b) => a.title.localeCompare(b.title, "pt-BR")),
    shelves,
  }
}
