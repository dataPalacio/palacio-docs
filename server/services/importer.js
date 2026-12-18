import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, extname, join, relative, resolve } from "node:path"
import { extrairFrontmatter, indexarVault, lerCamposFrontmatter, listCatalog, validateNoteContent } from "./validator.js"

const SYNC_TEMP = /^~\$|^\.~lock\.|\.tmp$|\.crdownload$|^\.goutputstream-/i
const AREAS_COLISAO = ["00_Rascunhos", "01_Oficial", "02_Restrito_Admin"]
const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB por imagem
const MAX_TOTAL_IMAGES = 25
const EXT_PERMITIDAS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"])

export class ImportError extends Error {
  constructor(status, message, details = null) {
    super(message)
    this.status = status
    this.details = details
  }
}

const STOPWORDS_SLUG = new Set([
  "a", "o", "as", "os", "um", "uma", "uns", "umas",
  "de", "da", "do", "das", "dos", "em", "no", "na", "nos", "nas",
  "para", "pra", "por", "pelo", "pela", "pelos", "pelas", "com", "sem",
  "e", "ou", "ao", "aos", "que", "se", "como", "sobre", "seu", "sua", "seus", "suas",
  "guia", "manual", "passo", "rapido", "novo", "nova",
])

const REGRAS_ESTANTE = [
  { folder: /pop|procedimento/i, tags: ["pop", "pops", "procedimento", "procedimentos", "atendimento", "operacao"] },
  { folder: /primeiro|inicio|onboarding/i, tags: ["onboarding", "portal", "inicio", "primeiros-passos", "bem-vindo"] },
  { folder: /catalogo|ferramenta|software/i, tags: ["catalogo", "ferramentas", "software", "csv", "instalador"] },
  { folder: /guia|tecnic/i, tags: ["guia", "tecnico", "documentacao", "boas-praticas", "arquitetura", "configuracao"] },
]

export function normalizarSlug(texto) {
  return String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
}

export function resumirSlug(texto, maxPalavras = 4, maxChars = 48) {
  const limpo = String(texto ?? "")
    .replace(/\.md$/i, "")
    .replace(/^\d{1,6}[-_\s]+/, "")
    .replace(/\be-mail\b/gi, "email")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
  const todos = limpo.split(/[^a-z0-9]+/).filter(Boolean)
  if (todos.length === 0) return ""
  const filtrados = todos.filter((t) => !STOPWORDS_SLUG.has(t))
  const base = filtrados.length > 0 ? filtrados : todos
  const escolhidos = []
  let tamanho = 0
  for (const palavra of base) {
    if (escolhidos.length >= maxPalavras) break
    const extra = escolhidos.length === 0 ? palavra.length : palavra.length + 1
    if (escolhidos.length > 0 && tamanho + extra > maxChars) break
    escolhidos.push(palavra)
    tamanho += extra
  }
  return escolhidos.join("-").slice(0, maxChars).replace(/-+$/g, "")
}

export function formatarNumeroDoc(num) {
  return String(num).padStart(3, "0")
}

export function proximoNumeroGlobal(vaultPath) {
  let maior = 0
  const varrer = (dir) => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) varrer(full)
      else if (e.name.endsWith(".md") && e.name.toLowerCase() !== "index.md") {
        const m = e.name.match(/^(\d{1,6})-/)
        if (m) {
          const valor = Number(m[1])
          if (Number.isFinite(valor) && valor > maior) maior = valor
        }
      }
    }
  }
  for (const area of AREAS_COLISAO) varrer(join(vaultPath, area))
  return maior + 1
}

function limparMarkdownInline(linha) {
  return String(linha ?? "")
    .replace(/\s*\{#[^}]*\}/g, "")
    .replace(/!\[\[[^\]]+\]\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\\?\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]|#]+)(?:#[^\]]*)?\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

function truncarFrase(texto, maxChars = 160) {
  const limpo = limparMarkdownInline(texto)
  if (!limpo) return ""
  const primeiraFrase = limpo.match(/^(.+?[.!?])(?:\s+|$)/)
  let candidato = primeiraFrase && primeiraFrase[1].length >= 25 ? primeiraFrase[1] : limpo
  if (candidato.length <= maxChars) return candidato
  const corte = candidato.slice(0, maxChars - 1)
  const ultimoEspaco = corte.lastIndexOf(" ")
  return `${(ultimoEspaco > 60 ? corte.slice(0, ultimoEspaco) : corte).replace(/[,;:\s]+$/, "")}…`
}

export function extrairResumoAutomatico(corpo) {
  const linhas = String(corpo ?? "").replace(/\r\n/g, "\n").split("\n")
  const coletarParagrafo = (inicio) => {
    let emCodigo = false
    let buf = []
    for (let i = inicio; i < linhas.length; i += 1) {
      const linha = linhas[i]
      if (/^\s*(`{3,}|~{3,})/.test(linha)) {
        emCodigo = !emCodigo
        continue
      }
      if (emCodigo) continue
      const t = linha.trim()
      if (!t) {
        if (buf.length > 0) return buf.join(" ")
        continue
      }
      if (/^#{1,6}\s+/.test(t)) {
        if (buf.length > 0) return buf.join(" ")
        continue
      }
      if (/^(>|[-*]\s+|\d+\.\s+|\||!\[|\[[^\]]+\]:|---+$|\[PENDENTE|\bTODO\b|\bTBD\b)/i.test(t)) {
        if (buf.length > 0) return buf.join(" ")
        continue
      }
      buf.push(t)
    }
    return buf.join(" ")
  }

  // 1. Prioriza seções introdutórias comuns
  const idxSecao = linhas.findIndex((l) => /^##\s+(objetivo|vis[aã]o\s+geral|sobre|resumo|introdu[cç][aã]o)\s*(\{#[^}]*\})?\s*$/i.test(l.trim()))
  if (idxSecao >= 0) {
    const p = coletarParagrafo(idxSecao + 1)
    const resumo = truncarFrase(p)
    if (resumo.length >= 15) return resumo
  }

  // 2. Fallback: primeiro parágrafo útil do corpo
  const p = coletarParagrafo(0)
  const resumo = truncarFrase(p)
  return resumo.length >= 15 ? resumo : ""
}

function sugerirEstante({ nivel, tags = [], title = "" }, catalog) {
  const shelves = catalog?.shelves ?? []
  if (!shelves.length) return null
  if (nivel === "Admin") {
    const restrita = shelves.find((s) => s.id === "02_Restrito_Admin")
    if (restrita) return { id: restrita.id, label: restrita.label, reason: "Sugerida pelo público Restrito Admin" }
  }

  const tagsNorm = new Set((tags ?? []).map(normalizarTag).filter(Boolean))
  const oficiais = shelves.filter((s) => s.id.startsWith("01_Oficial/"))

  // 1. Regras diretas por tag (ex.: #pop -> 04-Procedimentos-POPs)
  for (const regra of REGRAS_ESTANTE) {
    const estante = oficiais.find((s) => regra.folder.test(s.folder) || regra.folder.test(s.label))
    if (!estante) continue
    const tagMatch = regra.tags.find((t) => tagsNorm.has(t))
    if (tagMatch) {
      return { id: estante.id, label: estante.label, reason: `Sugerida pela tag #${tagMatch}` }
    }
  }

  // 2. Pontuação por tags em comum com guias já publicados em cada estante
  if (tagsNorm.size > 0) {
    const pontos = new Map()
    for (const g of catalog.guides ?? []) {
      const estanteId = `01_Oficial/${g.shelf}`
      let comuns = 0
      for (const t of g.tags ?? []) {
        if (tagsNorm.has(normalizarTag(t))) comuns += 1
      }
      if (comuns > 0) pontos.set(estanteId, (pontos.get(estanteId) ?? 0) + comuns)
    }
    let melhor = null
    let maior = 0
    for (const [id, p] of pontos.entries()) {
      if (p > maior) {
        maior = p
        melhor = oficiais.find((s) => s.id === id)
      }
    }
    if (melhor) {
      return { id: melhor.id, label: melhor.label, reason: "Sugerida por guias com tags em comum" }
    }
  }

  // 3. Fallback por palavra-chave no título
  const titleNorm = normalizarSlug(title)
  if (/pop|procedimento|limpar|configurar|instalar|redefinir/.test(titleNorm)) {
    const popShelf = oficiais.find((s) => /pop|procedimento/i.test(s.folder))
    if (popShelf) return { id: popShelf.id, label: popShelf.label, reason: "Sugerida pelo tipo de procedimento no título" }
  }

  return oficiais[0] ? { id: oficiais[0].id, label: oficiais[0].label, reason: "Estante padrão" } : { id: shelves[0].id, label: shelves[0].label, reason: "Estante padrão" }
}

function normalizarTag(tag) {
  return String(tag ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function formatarValorYaml(valor) {
  const limpo = String(valor ?? "").replace(/\r?\n/g, " ").trim()
  if (!limpo) return '""'
  if (
    /^[\[{#:@&*!?|>'"%@`]/.test(limpo) ||
    /^[-?]\s/.test(limpo) ||
    limpo.includes(": ") ||
    limpo.includes(" #") ||
    limpo.endsWith(":") ||
    /^(true|false|null|yes|no|on|off|~|[-+]?\d+(?:\.\d+)?)$/i.test(limpo)
  ) {
    return JSON.stringify(limpo)
  }
  return limpo
}

function sanitizarAlt(texto, fallback) {
  const limpo = String(texto ?? "").replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim()
  return limpo || fallback
}

function validarNomeRascunho(rawSlug) {
  const nome = String(rawSlug ?? "").replace(/\.md$/i, "").trim()
  if (!nome || nome.toLowerCase() === "index" || /[\\/\0]/.test(nome) || nome === "." || nome === ".." || nome.includes("..")) {
    throw new ImportError(400, "Nome de rascunho inválido")
  }
  return nome
}

function buscarColisaoForaRascunhos(vaultPath, slug) {
  const alvo = `${slug}.md`.toLowerCase()
  const procurar = (dir, area) => {
    if (!existsSync(dir)) return null
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        const achado = procurar(full, area)
        if (achado) return achado
      } else if (e.name.toLowerCase() === alvo) {
        return { area, path: relative(vaultPath, full).replace(/\\/g, "/") }
      }
    }
    return null
  }
  for (const area of ["01_Oficial", "02_Restrito_Admin"]) {
    const achado = procurar(join(vaultPath, area), area)
    if (achado) return achado
  }
  return null
}

function encontrarAnexoExistente(dirAnexos, nomeBuscado) {
  if (!existsSync(dirAnexos)) return null
  const limpo = basename(String(nomeBuscado ?? "").replace(/\\/g, "/"))
  if (!limpo || limpo === "." || limpo === "..") return null
  const alvoLower = limpo.toLowerCase()
  for (const e of readdirSync(dirAnexos, { withFileTypes: true })) {
    if (e.isFile() && e.name.toLowerCase() === alvoLower) return e.name
  }
  return null
}

function detectarExtPorBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return ".png"
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg"
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return ".gif"
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp"
  }
  return null
}

function encontrarSyncTemp(dir, vaultPath, encontrados = []) {
  if (!existsSync(dir)) return encontrados
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === ".obsidian" || e.name === ".trash") continue
    const full = join(dir, e.name)
    if (e.isDirectory()) encontrarSyncTemp(full, vaultPath, encontrados)
    else if (SYNC_TEMP.test(e.name)) encontrados.push(relative(vaultPath, full))
  }
  return encontrados
}

function buscarColisao(vaultPath, slug) {
  const alvo = `${slug}.md`.toLowerCase()
  const procurar = (dir, area) => {
    if (!existsSync(dir)) return null
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        const achado = procurar(full, area)
        if (achado) return achado
      } else if (e.name.toLowerCase() === alvo) {
        return {
          exists: true,
          area,
          path: relative(vaultPath, full).replace(/\\/g, "/"),
          canOverwrite: area === "00_Rascunhos",
        }
      }
    }
    return null
  }
  for (const area of AREAS_COLISAO) {
    const achado = procurar(join(vaultPath, area), area)
    if (achado) return achado
  }
  return { exists: false, area: null, path: null, canOverwrite: false }
}

function sugerirSlugLivre(vaultPath, baseSlug) {
  if (/^\d{1,6}-/.test(baseSlug)) {
    const resto = baseSlug.replace(/^\d{1,6}-/, "")
    const prox = `${formatarNumeroDoc(proximoNumeroGlobal(vaultPath))}-${resto}`
    if (!buscarColisao(vaultPath, prox).exists) return prox
  }
  const limpo = baseSlug.replace(/-v\d+$/, "")
  for (let n = 2; n < 100; n += 1) {
    const cand = `${limpo}-v${n}`
    if (!buscarColisao(vaultPath, cand).exists) return cand
  }
  return `${limpo}-${Date.now().toString().slice(-4)}`
}

function listarRascunhos(vaultPath, catalog) {
  const dir = join(vaultPath, "00_Rascunhos")
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md") && e.name.toLowerCase() !== "index.md")
    .map((e) => {
      const full = join(dir, e.name)
      const content = readFileSync(full, "utf8")
      const { fm } = extrairFrontmatter(content)
      const campos = lerCamposFrontmatter(fm)
      const slug = basename(e.name, ".md")
      const tags = campos.tags ?? []
      const title = campos.title || slug
      const nivel = campos.nivel || "N1"
      return {
        slug,
        path: `00_Rascunhos/${e.name}`,
        title,
        description: campos.description || "",
        tags,
        nivel,
        responsavel: campos.responsavel || "",
        ultima_revisao: campos.ultima_revisao || "",
        suggestedShelf: sugerirEstante({ nivel, tags, title }, catalog),
      }
    })
    .sort((a, b) => (b.ultima_revisao || "").localeCompare(a.ultima_revisao || "") || a.title.localeCompare(b.title, "pt-BR"))
}

function listarTemplates(vaultPath) {
  const dir = join(vaultPath, "_templates")
  const defs = [
    { id: "pop", file: "template-pop.md", label: "Modelo POP (Procedimento)" },
    { id: "guia", file: "template-guia.md", label: "Modelo Guia Técnico" },
  ]
  return defs
    .filter((d) => existsSync(join(dir, d.file)))
    .map((d) => ({ id: d.id, label: d.label, markdown: readFileSync(join(dir, d.file), "utf8") }))
}

function garantirDentroDoVault(vaultPath, destino) {
  const base = resolve(vaultPath)
  const alvo = resolve(destino)
  if (!alvo.startsWith(`${base}\\`) && !alvo.startsWith(`${base}/`) && alvo !== base) {
    throw new ImportError(400, "Caminho de destino inválido")
  }
  return alvo
}

function processarImagens({ corpo, slug, uploadedImages, vaultPath, changes }) {
  const imagensExtraidas = []
  const mapaEnviadas = new Map()
  const missingImages = []
  const dirAnexos = join(vaultPath, "_anexos")
  const nomesUsados = new Set()

  const proximoNome = (ext) => {
    let idx = imagensExtraidas.length + 1
    let candidato = `${slug}-${String(idx).padStart(2, "0")}${ext}`
    while (nomesUsados.has(candidato.toLowerCase()) || existsSync(join(dirAnexos, candidato))) {
      idx += 1
      candidato = `${slug}-${String(idx).padStart(2, "0")}${ext}`
    }
    nomesUsados.add(candidato.toLowerCase())
    return candidato
  }

  // Valida imagens enviadas separadamente pelo formulário
  if (Array.isArray(uploadedImages)) {
    if (uploadedImages.length > MAX_TOTAL_IMAGES) {
      throw new ImportError(400, `Limite de ${MAX_TOTAL_IMAGES} imagens por importação`)
    }
    for (const item of uploadedImages) {
      const origName = basename(String(item?.name ?? "")).trim()
      const extDeclarada = extname(origName).toLowerCase()
      if (!origName || !EXT_PERMITIDAS.has(extDeclarada)) {
        throw new ImportError(400, `Formato de imagem não suportado: ${origName || "(sem nome)"} (use PNG, JPG, WebP ou GIF)`)
      }
      const b64 = String(item?.dataBase64 ?? "").replace(/^data:image\/[a-z0-9+.-]+;base64,/i, "").replace(/\s+/g, "")
      const buf = Buffer.from(b64, "base64")
      if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
        throw new ImportError(400, `Imagem \`${origName}\` vazia ou acima do limite de 5 MB`)
      }
      const extReal = detectarExtPorBytes(buf)
      if (!extReal) {
        throw new ImportError(400, `Arquivo \`${origName}\` não é uma imagem válida (PNG, JPG, WebP ou GIF)`)
      }
      const savedName = proximoNome(extReal)
      const alt = String(item?.alt ?? "").trim()
      const altEdited = Boolean(item?.altEdited)
      const registro = { originalName: origName, savedName, sizeBytes: buf.length, source: "upload", alt, altEdited, buffer: buf }
      imagensExtraidas.push(registro)
      mapaEnviadas.set(origName.toLowerCase(), registro)
    }
  }

  let texto = corpo

  // 1. Extrai referências base64 no rodapé (formato Google Docs: [image1]: <data:image/png;base64,...>)
  // Usa [ \t] (nunca \n) para não engolir parágrafos seguintes.
  const refsBase64 = new Map()
  texto = texto.replace(
    /^\[([^\]]+)\]:[ \t]*<?data:image\/([a-z0-9+.-]+);base64,([A-Za-z0-9+/= \t]+)>?[ \t]*$/gim,
    (full, id, _mime, b64) => {
      const buf = Buffer.from(b64.replace(/\s+/g, ""), "base64")
      const extReal = detectarExtPorBytes(buf)
      if (!extReal || buf.length > MAX_IMAGE_BYTES || imagensExtraidas.length >= MAX_TOTAL_IMAGES) {
        return full
      }
      const savedName = proximoNome(extReal)
      const reg = { originalName: id, savedName, sizeBytes: buf.length, source: "base64", buffer: buf }
      imagensExtraidas.push(reg)
      refsBase64.set(id.toLowerCase(), reg)
      return ""
    },
  )

  if (refsBase64.size > 0) {
    changes.push(`${refsBase64.size} imagem(ns) embutida(s) em base64 extraída(s) para _anexos/`)
  }

  // Substitui ![alt][image1]
  texto = texto.replace(/!\[([^\]]*)\]\[([^\]]+)\]/g, (full, alt, refId) => {
    const reg = refsBase64.get(refId.trim().toLowerCase())
    if (!reg) return full
    const desc = sanitizarAlt(alt, `Captura de tela ${reg.savedName}`)
    return `![[${reg.savedName}|${desc}|560]]`
  })

  // 2. Extrai data:image inline: ![alt](data:image/png;base64,...)
  let inlineBase64Count = 0
  texto = texto.replace(
    /!\[([^\]]*)\]\(data:image\/([a-z0-9+.-]+);base64,([A-Za-z0-9+/= \t]+)\)/gi,
    (full, alt, _mime, b64) => {
      const buf = Buffer.from(b64.replace(/\s+/g, ""), "base64")
      const extReal = detectarExtPorBytes(buf)
      if (!extReal || buf.length > MAX_IMAGE_BYTES || imagensExtraidas.length >= MAX_TOTAL_IMAGES) return full
      const savedName = proximoNome(extReal)
      imagensExtraidas.push({ originalName: savedName, savedName, sizeBytes: buf.length, source: "base64", buffer: buf })
      inlineBase64Count += 1
      const desc = sanitizarAlt(alt, `Captura de tela ${savedName}`)
      return `![[${savedName}|${desc}|560]]`
    },
  )
  if (inlineBase64Count > 0) {
    changes.push(`${inlineBase64Count} imagem(ns) inline em base64 extraída(s) para _anexos/`)
  }

  // 3. Atualiza ![[foto.png|alt|560]] se o arquivo foi enviado no upload
  let convertedLocalCount = 0
  texto = texto.replace(/!\[\[([^|\]]+)(?:\|([^|\]]*))?(?:\|(\d+))?\]\]/g, (full, rawName, alt, width) => {
    const cleanName = basename(rawName.trim().replace(/\\/g, "/")).toLowerCase()
    const reg = mapaEnviadas.get(cleanName)
    if (!reg) return full
    convertedLocalCount += 1
    const desc = sanitizarAlt(reg.altEdited ? reg.alt : alt || reg.alt, `Captura de tela ${reg.originalName}`)
    return `![[${reg.savedName}|${desc}|${width || "560"}]]`
  })

  // 4. Converte ![alt](caminho/local.png) para ![[savedName|alt|560]] quando enviada no upload ou já em _anexos/
  texto = texto.replace(/!\[([^\]]*)\]\((?!https?:\/\/|data:)([^)\s]+)(?:\s+["'][^"']*["'])?\)/gi, (full, alt, rawPath) => {
    let decodificado = rawPath
    try {
      decodificado = decodeURIComponent(rawPath)
    } catch {}
    const cleanName = basename(decodificado.replace(/\\/g, "/")).toLowerCase()
    const reg = mapaEnviadas.get(cleanName)
    if (reg) {
      convertedLocalCount += 1
      const desc = sanitizarAlt(reg.altEdited ? reg.alt : alt || reg.alt, `Captura de tela ${reg.originalName}`)
      return `![[${reg.savedName}|${desc}|560]]`
    }
    const existente = encontrarAnexoExistente(dirAnexos, cleanName)
    if (existente) {
      convertedLocalCount += 1
      const desc = sanitizarAlt(alt, `Captura de tela ${existente}`)
      return `![[${existente}|${desc}|560]]`
    }
    missingImages.push(rawPath)
    return full
  })
  if (convertedLocalCount > 0) {
    changes.push(`${convertedLocalCount} referência(s) de imagem convertida(s) para o formato do portal`)
  }

  // Se o autor enviou imagens avulsas que não estavam citadas no Markdown, insere ao final para revisão
  const usadasNoTexto = new Set(
    [...texto.matchAll(/!\[\[([^|\]]+)/g)].map((m) => basename(m[1].trim()).toLowerCase()),
  )
  const soltas = imagensExtraidas.filter((img) => img.source === "upload" && !usadasNoTexto.has(img.savedName.toLowerCase()))
  if (soltas.length > 0) {
    const bloco = soltas
      .map((img) => `![[${img.savedName}|${sanitizarAlt(img.alt, img.originalName.replace(/\.[^.]+$/, ""))}|560]]`)
      .join("\n\n")
    texto = `${texto.trimEnd()}\n\n## Imagens Anexadas\n\n${bloco}\n`
    changes.push(`${soltas.length} imagem(ns) enviada(s) sem referência no texto adicionada(s) ao final para posicionamento`)
  }

  return { corpo: texto, imagensExtraidas, missingImages }
}

function normalizarCorpo({ corpo, title, relatedSlugs, officialSlugs, changes }) {
  const linhas = corpo.replace(/\r\n/g, "\n").split("\n")
  let tituloExtraido = title
  let removeuAncora = false
  let removeuH1 = false
  let abertoChar = null
  let abertoLen = 0
  const saida = []

  // Processa linha a linha preservando blocos de código cercados intactos (nunca remove `#` nem `{#...}` de código).
  for (const linha of linhas) {
    const mFence = linha.match(/^(\s*)(`{3,}|~{3,})(.*)$/)
    if (abertoChar === null) {
      if (mFence) {
        abertoChar = mFence[2][0]
        abertoLen = mFence[2].length
        saida.push(linha)
        continue
      }
      let atual = linha
      if (/\{#[^}]*\}/.test(atual)) {
        atual = atual.replace(/\s*\{#[^}]*\}/g, "")
        removeuAncora = true
      }
      if (!removeuH1) {
        const h1Match = atual.match(/^\s*#\s+(.+?)\s*$/)
        if (h1Match) {
          if (!tituloExtraido) tituloExtraido = h1Match[1].trim()
          removeuH1 = true
          continue
        }
      }
      saida.push(atual)
    } else {
      if (mFence && mFence[2][0] === abertoChar && mFence[2].length >= abertoLen && !mFence[3].trim()) {
        abertoChar = null
        abertoLen = 0
      }
      saida.push(linha)
    }
  }

  if (removeuAncora) changes.push("Âncoras `{#...}` de exportação removidas")
  if (removeuH1) changes.push("Título `#` do corpo movido para o cabeçalho YAML (evita título duplicado)")

  let texto = saida.join("\n")

  // Adiciona/atualiza seção ## Links Relacionados com slugs oficiais válidos selecionados
  const validos = [...new Set((relatedSlugs ?? []).map((s) => String(s).trim()).filter((s) => officialSlugs.has(s)))]
  if (validos.length > 0) {
    const jaPresentes = new Set(
      [...texto.matchAll(/\[\[([^\]|#]+)/g)].map((m) => basename(m[1].trim()).toLowerCase()),
    )
    const novos = validos.filter((s) => !jaPresentes.has(s.toLowerCase()))
    if (novos.length > 0) {
      const linhasLinks = novos.map((s) => `- [[${s}]]`).join("\n")
      if (/^##\s+Links Relacionados\s*$/im.test(texto)) {
        texto = texto.replace(/(^##\s+Links Relacionados\s*$)(?:\n+)?/im, `$1\n\n${linhasLinks}\n`)
      } else {
        texto = `${texto.trimEnd()}\n\n## Links Relacionados\n\n${linhasLinks}\n`
      }
      changes.push(`${novos.length} documento(s) relacionado(s) conectado(s) em Links Relacionados`)
    }
  }

  return { corpo: `${texto.trim()}\n`, tituloExtraido }
}

function montarMarkdownFinal(frontmatter, corpo) {
  const tagsLinhas = frontmatter.tags.map((t) => `  - ${t}`).join("\n")
  const linhas = [
    "---",
    `title: ${formatarValorYaml(frontmatter.title)}`,
    `description: ${formatarValorYaml(frontmatter.description)}`,
    "tags:",
    tagsLinhas,
    `nivel: ${frontmatter.nivel}`,
    `responsavel: ${formatarValorYaml(frontmatter.responsavel)}`,
    `ultima_revisao: ${frontmatter.ultima_revisao}`,
  ]
  if (frontmatter.versao_usuario === "true" || frontmatter.versao_usuario === "false") {
    linhas.push(`versao_usuario: ${frontmatter.versao_usuario}`)
  }
  linhas.push("---", "", corpo)
  return linhas.join("\n")
}

/**
 * Motor de importação para `vault/00_Rascunhos/`.
 * Sempre separa prévia (sem efeitos colaterais) de gravação (atômica com rollback local).
 */
export function createImporter({ db, vaultPath, publisher }) {
  function montarPrevia(payload, user) {
    const rawMarkdown = typeof payload?.markdown === "string" ? payload.markdown : ""
    if (!rawMarkdown.trim()) {
      throw new ImportError(400, "Envie um arquivo Markdown ou cole o conteúdo do documento")
    }

    const changes = []
    const { fm, corpo: corpoOriginal } = extrairFrontmatter(rawMarkdown)
    const existentes = lerCamposFrontmatter(fm)

    const catalog = listCatalog(vaultPath)
    const officialSlugs = new Set(catalog.guides.map((g) => g.slug))

    const tituloInicial = String(payload?.title ?? "").trim() || existentes.title
    const { corpo: corpoSemH1, tituloExtraido } = normalizarCorpo({
      corpo: corpoOriginal,
      title: tituloInicial,
      relatedSlugs: Array.isArray(payload?.related) ? payload.related : [],
      officialSlugs,
      changes,
    })

    const title = tituloExtraido || String(payload?.filename ?? "").replace(/\.md$/i, "").trim() || "Novo Guia"
    // Slug explícito preserva nome (ex.: edição de rascunho ou ajuste manual).
    // Sem slug explícito, aplica automaticamente numeração sequencial global + nome resumido (ex.: 001-email-corporativo-assinatura).
    const slugInformado = String(payload?.slug ?? "").trim()
    let slug
    if (slugInformado) {
      slug = normalizarSlug(slugInformado)
    } else {
      const numero = formatarNumeroDoc(proximoNumeroGlobal(vaultPath))
      const resumo = resumirSlug(title) || "novo-guia"
      slug = `${numero}-${resumo}`
      changes.push(`Nome sequencial gerado automaticamente: \`${slug}.md\``)
    }
    if (!slug) throw new ImportError(400, "Não foi possível gerar um nome de arquivo válido a partir do título")
    if (slug === "index") {
      throw new ImportError(400, 'O nome "index" é reservado para a página índice da pasta. Escolha outro nome.')
    }

    // Processa imagens antes de extrair resumo automático (evita que `[image1]: <data:image/...>` entre no description).
    const { corpo: corpoComImagens, imagensExtraidas, missingImages } = processarImagens({
      corpo: corpoSemH1,
      slug,
      uploadedImages: payload?.images,
      vaultPath,
      changes,
    })

    let description = String(payload?.description ?? "").trim() || existentes.description
    if (!description) {
      const autoDesc = extrairResumoAutomatico(corpoComImagens)
      if (autoDesc) {
        description = autoDesc
        changes.push("Resumo em 1 linha extraído automaticamente do texto")
      } else {
        description = `Guia operacional sobre ${title}.`
      }
    }

    const tagsFornecidas = Array.isArray(payload?.tags)
      ? payload.tags
      : typeof payload?.tags === "string" && payload.tags.trim()
        ? payload.tags.split(",")
        : []
    const rawTags = tagsFornecidas.length > 0 ? tagsFornecidas : (existentes.tags ?? [])
    const tags = [...new Set(rawTags.map(normalizarTag).filter(Boolean))]
    if (tags.length === 0) tags.push("geral")

    const nivel = ["N1", "Admin"].includes(payload?.nivel)
      ? payload.nivel
      : ["N1", "Admin"].includes(existentes.nivel)
        ? existentes.nivel
        : "N1"

    const responsavel =
      String(payload?.responsavel ?? "").trim() ||
      existentes.responsavel ||
      user?.full_name ||
      "Equipe de Documentação"

    const hoje = new Date().toISOString().slice(0, 10)
    const frontmatter = {
      title,
      description,
      tags,
      nivel,
      responsavel,
      ultima_revisao: hoje,
      ...(existentes.versao_usuario ? { versao_usuario: existentes.versao_usuario } : {}),
    }
    changes.unshift(fm ? "Cabeçalho YAML padronizado e atualizado" : "Cabeçalho YAML completo gerado automaticamente")

    const markdownFinal = montarMarkdownFinal(frontmatter, corpoComImagens)
    const targetPath = `00_Rascunhos/${slug}.md`
    const collision = buscarColisao(vaultPath, slug)
    const suggestedSlug = collision.exists ? sugerirSlugLivre(vaultPath, slug) : slug
    const index = indexarVault(vaultPath)
    const validation = validateNoteContent({
      content: markdownFinal,
      relPath: targetPath,
      vaultPath,
      index,
      extraAttachments: imagensExtraidas.map((i) => i.savedName),
    })

    if (missingImages.length > 0) {
      for (const img of missingImages) {
        validation.warnings.push(`Imagem referenciada no texto não foi enviada: \`${img}\``)
      }
    }

    const suggestedShelf = sugerirEstante({ nivel, tags, title }, catalog)

    return {
      slug,
      suggestedSlug,
      suggestedShelf,
      targetPath,
      frontmatter,
      markdown: markdownFinal,
      changes,
      images: imagensExtraidas,
      missingImages,
      collision,
      validation,
    }
  }

  return {
    catalog: () => {
      const cat = listCatalog(vaultPath)
      const nextNumber = proximoNumeroGlobal(vaultPath)
      return {
        ...cat,
        nextNumber,
        nextPrefix: formatarNumeroDoc(nextNumber),
        drafts: listarRascunhos(vaultPath, cat),
        templates: listarTemplates(vaultPath),
        aiEnabled: false,
      }
    },

    readDraft: (rawSlug) => {
      const slug = validarNomeRascunho(rawSlug)
      const full = garantirDentroDoVault(vaultPath, join(vaultPath, "00_Rascunhos", `${slug}.md`))
      if (!existsSync(full)) throw new ImportError(404, "Rascunho não encontrado")
      const markdown = readFileSync(full, "utf8")
      const { fm } = extrairFrontmatter(markdown)
      return { slug, path: `00_Rascunhos/${slug}.md`, markdown, frontmatter: lerCamposFrontmatter(fm) }
    },

    deleteDraft: (rawSlug) => {
      if (publisher?.busy) throw new ImportError(409, "Há uma publicação em andamento. Aguarde concluir.")
      const syncTemp = encontrarSyncTemp(vaultPath, vaultPath)
      if (syncTemp.length > 0) throw new ImportError(409, "Sincronização em andamento no vault. Tente novamente.")
      const slug = validarNomeRascunho(rawSlug)
      const full = garantirDentroDoVault(vaultPath, join(vaultPath, "00_Rascunhos", `${slug}.md`))
      if (!existsSync(full)) throw new ImportError(404, "Rascunho não encontrado")
      rmSync(full)
      return { ok: true, slug }
    },

    promoteDraft: ({ slug: rawSlug, destination }) => {
      if (publisher?.busy) throw new ImportError(409, "Há uma publicação em andamento. Aguarde concluir.")
      const syncTemp = encontrarSyncTemp(vaultPath, vaultPath)
      if (syncTemp.length > 0) throw new ImportError(409, "Sincronização em andamento no vault. Tente novamente.")
      const slug = validarNomeRascunho(rawSlug)
      const origem = garantirDentroDoVault(vaultPath, join(vaultPath, "00_Rascunhos", `${slug}.md`))
      if (!existsSync(origem)) throw new ImportError(404, "Rascunho não encontrado")

      const catalog = listCatalog(vaultPath)
      const destinoValido = catalog.shelves.find((s) => s.id === destination)
      if (!destinoValido) throw new ImportError(400, "Estante de destino inválida")

      const destinoRel = `${destinoValido.id}/${slug}.md`
      const destinoAbs = garantirDentroDoVault(vaultPath, join(vaultPath, ...destinoRel.split("/")))
      const colisao = buscarColisaoForaRascunhos(vaultPath, slug)
      if (existsSync(destinoAbs) || colisao) {
        const conflitoPath = colisao?.path ?? destinoRel
        throw new ImportError(409, `Já existe um documento com esse nome em \`${conflitoPath}\`. Renomeie o rascunho antes de promover.`)
      }

      let content = readFileSync(origem, "utf8")
      // Se promovido para 02_Restrito_Admin, garante nivel: Admin somente dentro do cabeçalho YAML.
      if (destinoValido.id === "02_Restrito_Admin") {
        const { fm, corpo } = extrairFrontmatter(content)
        if (fm !== null) {
          const fmAtualizado = fm.replace(/^nivel:[ \t]*["']?N1["']?[ \t]*$/m, "nivel: Admin")
          content = `---\n${fmAtualizado}\n---\n${corpo}`
        }
      }

      const index = indexarVault(vaultPath)
      const validation = validateNoteContent({ content, relPath: destinoRel, vaultPath, index })
      if (validation.blocking.length > 0) {
        throw new ImportError(
          422,
          `Corrija os erros graves antes de promover: ${validation.blocking.join("; ")}`,
          { validation },
        )
      }

      mkdirSync(garantirDentroDoVault(vaultPath, join(vaultPath, ...destinoValido.id.split("/"))), { recursive: true })
      writeFileSync(destinoAbs, content, "utf8")
      rmSync(origem)
      return { ok: true, slug, from: `00_Rascunhos/${slug}.md`, to: destinoRel, warnings: validation.warnings }
    },

    preview: (payload, user) => {
      const res = montarPrevia(payload, user)
      return {
        ...res,
        images: res.images.map(({ originalName, savedName, sizeBytes, source }) => ({
          originalName,
          savedName,
          sizeBytes,
          source,
        })),
      }
    },

    commit: (payload, user) => {
      if (publisher?.busy) {
        throw new ImportError(409, "Há uma publicação em andamento. Aguarde concluir para importar.")
      }
      const syncTemp = encontrarSyncTemp(vaultPath, vaultPath)
      if (syncTemp.length > 0) {
        throw new ImportError(409, `Sincronização em andamento no vault (${syncTemp.slice(0, 3).join(", ")}). Tente novamente.`)
      }

      const res = montarPrevia(payload, user)
      if (res.collision.exists && !(res.collision.canOverwrite && payload?.overwriteDraft === true)) {
        throw new ImportError(
          409,
          res.collision.canOverwrite
            ? `Já existe um rascunho em \`${res.collision.path}\`. Marque a opção de substituir ou altere o nome do arquivo.`
            : `Já existe um documento com esse nome em \`${res.collision.path}\`. Escolha outro nome para evitar conflito.`,
          { collision: res.collision },
        )
      }
      if (res.validation.blocking.length > 0) {
        throw new ImportError(422, `Corrija os erros graves antes de salvar: ${res.validation.blocking.join("; ")}`, {
          validation: res.validation,
        })
      }

      const dirRascunhos = garantirDentroDoVault(vaultPath, join(vaultPath, "00_Rascunhos"))
      const dirAnexos = garantirDentroDoVault(vaultPath, join(vaultPath, "_anexos"))
      const destinoMd = garantirDentroDoVault(vaultPath, join(dirRascunhos, `${res.slug}.md`))

      // Staging em diretório temporário + rollback local (preservando rascunho anterior em sobrescrita)
      const staging = mkdtempSync(join(tmpdir(), "palacio-import-"))
      const criados = []
      const backupAnterior = existsSync(destinoMd) && statSync(destinoMd).isFile() ? readFileSync(destinoMd) : null
      try {
        const stagedMd = join(staging, `${res.slug}.md`)
        writeFileSync(stagedMd, res.markdown, "utf8")
        const stagedImgs = res.images.map((img) => {
          const src = join(staging, img.savedName)
          writeFileSync(src, img.buffer)
          const dst = garantirDentroDoVault(vaultPath, join(dirAnexos, img.savedName))
          return { src, dst, savedName: img.savedName }
        })

        mkdirSync(dirRascunhos, { recursive: true })
        if (stagedImgs.length > 0) mkdirSync(dirAnexos, { recursive: true })

        for (const img of stagedImgs) {
          copyFileSync(img.src, img.dst)
          criados.push(img.dst)
        }
        copyFileSync(stagedMd, destinoMd)
        if (backupAnterior === null) criados.push(destinoMd)

        if (db) {
          db.prepare(
            "INSERT INTO imports (slug, target_path, imported_by, images_count, warnings_count, status) VALUES (?, ?, ?, ?, ?, 'success')",
          ).run(res.slug, res.targetPath, user.id, stagedImgs.length, res.validation.warnings.length)
        }

        return {
          ok: true,
          slug: res.slug,
          title: res.frontmatter.title,
          description: res.frontmatter.description,
          tags: res.frontmatter.tags,
          nivel: res.frontmatter.nivel,
          responsavel: res.frontmatter.responsavel,
          targetPath: res.targetPath,
          suggestedShelf: res.suggestedShelf,
          imagesSaved: stagedImgs.map((i) => i.savedName),
          changes: res.changes,
          warnings: res.validation.warnings,
        }
      } catch (err) {
        if (backupAnterior !== null) {
          try {
            writeFileSync(destinoMd, backupAnterior)
          } catch {}
        }
        for (const arq of criados.reverse()) {
          try {
            rmSync(arq, { force: true })
          } catch {}
        }
        if (db && user?.id) {
          try {
            db.prepare(
              "INSERT INTO imports (slug, target_path, imported_by, images_count, warnings_count, status) VALUES (?, ?, ?, ?, ?, 'failed')",
            ).run(res.slug, res.targetPath, user.id, res.images.length, res.validation.warnings.length)
          } catch {}
        }
        throw err
      } finally {
        rmSync(staging, { recursive: true, force: true })
      }
    },
  }
}
