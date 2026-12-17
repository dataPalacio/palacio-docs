import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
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
  if (/^[\[{#:@&*!?|>'"%@`]/.test(limpo) || limpo.includes(": ")) {
    return JSON.stringify(limpo)
  }
  return limpo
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
  const limpo = baseSlug.replace(/-v\d+$/, "")
  for (let n = 2; n < 100; n += 1) {
    const cand = `${limpo}-v${n}`
    if (!buscarColisao(vaultPath, cand).exists) return cand
  }
  return `${limpo}-${Date.now().toString().slice(-4)}`
}

function listarRascunhos(vaultPath) {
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
      return {
        slug,
        path: `00_Rascunhos/${e.name}`,
        title: campos.title || slug,
        description: campos.description || "",
        nivel: campos.nivel || "N1",
        responsavel: campos.responsavel || "",
        ultima_revisao: campos.ultima_revisao || "",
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
      const registro = { originalName: origName, savedName, sizeBytes: buf.length, source: "upload", alt, buffer: buf }
      imagensExtraidas.push(registro)
      mapaEnviadas.set(origName.toLowerCase(), registro)
    }
  }

  let texto = corpo

  // 1. Extrai referências base64 no rodapé (formato Google Docs: [image1]: <data:image/png;base64,...>)
  const refsBase64 = new Map()
  texto = texto.replace(
    /^\[([^\]]+)\]:\s*<?data:image\/([a-z0-9+.-]+);base64,([A-Za-z0-9+/=\s]+)>?\s*$/gim,
    (_m, id, _mime, b64) => {
      const buf = Buffer.from(b64.replace(/\s+/g, ""), "base64")
      const extReal = detectarExtPorBytes(buf)
      if (extReal && buf.length <= MAX_IMAGE_BYTES && imagensExtraidas.length < MAX_TOTAL_IMAGES) {
        const savedName = proximoNome(extReal)
        const reg = { originalName: id, savedName, sizeBytes: buf.length, source: "base64", buffer: buf }
        imagensExtraidas.push(reg)
        refsBase64.set(id.toLowerCase(), reg)
      }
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
    const desc = alt.trim() || `Captura de tela ${reg.savedName}`
    return `![[${reg.savedName}|${desc}|560]]`
  })

  // 2. Extrai data:image inline: ![alt](data:image/png;base64,...)
  let inlineBase64Count = 0
  texto = texto.replace(
    /!\[([^\]]*)\]\(data:image\/([a-z0-9+.-]+);base64,([A-Za-z0-9+/=\s]+)\)/gi,
    (full, alt, _mime, b64) => {
      const buf = Buffer.from(b64.replace(/\s+/g, ""), "base64")
      const extReal = detectarExtPorBytes(buf)
      if (!extReal || buf.length > MAX_IMAGE_BYTES || imagensExtraidas.length >= MAX_TOTAL_IMAGES) return full
      const savedName = proximoNome(extReal)
      imagensExtraidas.push({ originalName: savedName, savedName, sizeBytes: buf.length, source: "base64", buffer: buf })
      inlineBase64Count += 1
      const desc = alt.trim() || `Captura de tela ${savedName}`
      return `![[${savedName}|${desc}|560]]`
    },
  )
  if (inlineBase64Count > 0) {
    changes.push(`${inlineBase64Count} imagem(ns) inline em base64 extraída(s) para _anexos/`)
  }

  // 3. Converte ![alt](caminho/local.png) para ![[savedName|alt|560]] quando enviada no upload
  let convertedLocalCount = 0
  texto = texto.replace(/!\[([^\]]*)\]\((?!https?:\/\/)([^)\s]+)(?:\s+["'][^"']*["'])?\)/gi, (full, alt, rawPath) => {
    const cleanName = basename(rawPath.replace(/\\/g, "/")).toLowerCase()
    const reg = mapaEnviadas.get(cleanName)
    if (reg) {
      convertedLocalCount += 1
      const desc = reg.alt || alt.trim() || `Captura de tela ${reg.originalName}`
      return `![[${reg.savedName}|${desc}|560]]`
    }
    if (existsSync(join(dirAnexos, cleanName))) {
      convertedLocalCount += 1
      const desc = alt.trim() || `Captura de tela ${cleanName}`
      return `![[${cleanName}|${desc}|560]]`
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
      .map((img) => `![[${img.savedName}|${img.alt || img.originalName.replace(/\.[^.]+$/, "")}|560]]`)
      .join("\n\n")
    texto = `${texto.trimEnd()}\n\n## Imagens Anexadas\n\n${bloco}\n`
    changes.push(`${soltas.length} imagem(ns) enviada(s) sem referência no texto adicionada(s) ao final para posicionamento`)
  }

  return { corpo: texto, imagensExtraidas, missingImages }
}

function normalizarCorpo({ corpo, title, relatedSlugs, officialSlugs, changes }) {
  let texto = corpo.replace(/\r\n/g, "\n")
  let tituloExtraido = title

  // Remove âncoras {#...} de exportações do Google Docs
  if (/\{#[^}]*\}/.test(texto)) {
    texto = texto.replace(/\s*\{#[^}]*\}/g, "")
    changes.push("Âncoras `{#...}` de exportação removidas")
  }

  // Trata primeiro # H1 no corpo
  const h1Match = texto.match(/^\s*#\s+(.+?)\s*$/m)
  if (h1Match) {
    if (!tituloExtraido) tituloExtraido = h1Match[1].trim()
    texto = texto.replace(/^\s*#\s+.+?\s*\n?/, "")
    changes.push("Título `#` do corpo movido para o cabeçalho YAML (evita título duplicado)")
  }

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
        texto = texto.replace(/(^##\s+Links Relacionados\s*$)/im, `$1\n\n${linhasLinks}`)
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
  return [
    "---",
    `title: ${formatarValorYaml(frontmatter.title)}`,
    `description: ${formatarValorYaml(frontmatter.description)}`,
    "tags:",
    tagsLinhas,
    `nivel: ${frontmatter.nivel}`,
    `responsavel: ${formatarValorYaml(frontmatter.responsavel)}`,
    `ultima_revisao: ${frontmatter.ultima_revisao}`,
    "---",
    "",
    corpo,
  ].join("\n")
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
    // Prioridade: slug explícito > título > nome do arquivo enviado (permite resolver conflito mudando slug ou título)
    const slug = normalizarSlug(payload?.slug || title || payload?.filename)
    if (!slug) throw new ImportError(400, "Não foi possível gerar um nome de arquivo válido a partir do título")

    const description =
      String(payload?.description ?? "").trim() ||
      existentes.description ||
      `Guia operacional sobre ${title}.`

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
    const frontmatter = { title, description, tags, nivel, responsavel, ultima_revisao: hoje }
    changes.unshift(fm ? "Cabeçalho YAML padronizado e atualizado" : "Cabeçalho YAML completo gerado automaticamente")

    const { corpo: corpoComImagens, imagensExtraidas, missingImages } = processarImagens({
      corpo: corpoSemH1,
      slug,
      uploadedImages: payload?.images,
      vaultPath,
      changes,
    })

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

    return {
      slug,
      suggestedSlug,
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
    catalog: () => ({
      ...listCatalog(vaultPath),
      drafts: listarRascunhos(vaultPath),
      templates: listarTemplates(vaultPath),
      aiEnabled: false,
    }),

    readDraft: (rawSlug) => {
      const slug = normalizarSlug(rawSlug)
      if (!slug || slug === "index") throw new ImportError(400, "Nome de rascunho inválido")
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
      const slug = normalizarSlug(rawSlug)
      if (!slug || slug === "index") throw new ImportError(400, "Nome de rascunho inválido")
      const full = garantirDentroDoVault(vaultPath, join(vaultPath, "00_Rascunhos", `${slug}.md`))
      if (!existsSync(full)) throw new ImportError(404, "Rascunho não encontrado")
      rmSync(full)
      return { ok: true, slug }
    },

    promoteDraft: ({ slug: rawSlug, destination }) => {
      if (publisher?.busy) throw new ImportError(409, "Há uma publicação em andamento. Aguarde concluir.")
      const syncTemp = encontrarSyncTemp(vaultPath, vaultPath)
      if (syncTemp.length > 0) throw new ImportError(409, "Sincronização em andamento no vault. Tente novamente.")
      const slug = normalizarSlug(rawSlug)
      if (!slug || slug === "index") throw new ImportError(400, "Nome de rascunho inválido")
      const origem = garantirDentroDoVault(vaultPath, join(vaultPath, "00_Rascunhos", `${slug}.md`))
      if (!existsSync(origem)) throw new ImportError(404, "Rascunho não encontrado")

      const catalog = listCatalog(vaultPath)
      const destinoValido = catalog.shelves.find((s) => s.id === destination)
      if (!destinoValido) throw new ImportError(400, "Estante de destino inválida")

      const destinoRel = `${destinoValido.id}/${slug}.md`
      const destinoAbs = garantirDentroDoVault(vaultPath, join(vaultPath, ...destinoRel.split("/")))
      if (existsSync(destinoAbs)) {
        throw new ImportError(409, `Já existe um documento em \`${destinoRel}\`. Renomeie o rascunho antes de promover.`)
      }

      let content = readFileSync(origem, "utf8")
      // Se promovido para 02_Restrito_Admin, garante nivel: Admin no cabeçalho.
      if (destinoValido.id === "02_Restrito_Admin" && /^nivel:\s*N1\s*$/m.test(content)) {
        content = content.replace(/^nivel:\s*N1\s*$/m, "nivel: Admin")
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

      // Staging em diretório temporário + rollback local em caso de falha de I/O
      const staging = mkdtempSync(join(tmpdir(), "palacio-import-"))
      const criados = []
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
        criados.push(destinoMd)

        if (db) {
          db.prepare(
            "INSERT INTO imports (slug, target_path, imported_by, images_count, warnings_count, status) VALUES (?, ?, ?, ?, ?, 'success')",
          ).run(res.slug, res.targetPath, user.id, stagedImgs.length, res.validation.warnings.length)
        }

        return {
          ok: true,
          slug: res.slug,
          targetPath: res.targetPath,
          imagesSaved: stagedImgs.map((i) => i.savedName),
          changes: res.changes,
          warnings: res.validation.warnings,
        }
      } catch (err) {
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
