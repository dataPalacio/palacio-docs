// Renderizador visual seguro (sem innerHTML) para prévia fiel ao Palacio Docs no Painel Admin.

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v !== false && v != null) node.setAttribute(k, v === true ? "" : String(v))
  }
  node.append(...children.filter((c) => c != null && c !== false))
  return node
}

function unescapeYamlScalar(value) {
  const clean = String(value ?? "").trim()
  if (clean.length >= 2 && clean.startsWith('"') && clean.endsWith('"')) {
    try {
      return JSON.parse(clean)
    } catch {
      return clean.slice(1, -1)
    }
  }
  if (clean.length >= 2 && clean.startsWith("'") && clean.endsWith("'")) {
    return clean.slice(1, -1).replace(/''/g, "'")
  }
  return clean
}

export function parseFrontmatterClient(raw) {
  const text = String(raw ?? "")
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!m) return { hasFm: false, title: "", description: "", tags: [], nivel: "", responsavel: "", body: text }
  const fm = m[1]
  const body = text.slice(m[0].length)
  const scalar = (k) => {
    const found = fm.match(new RegExp(`^${k}:[ \\t]*(.*)$`, "m"))
    return found ? unescapeYamlScalar(found[1]) : ""
  }
  const tags = []
  const block = fm.match(/^tags:\s*\r?\n((?:[ \t]+-\s+.+\r?\n?)*)/m)
  if (block) {
    for (const item of block[1].matchAll(/^[ \t]+-\s+(.+)$/gm)) {
      const clean = unescapeYamlScalar(item[1])
      if (clean) tags.push(clean)
    }
  } else {
    const inline = fm.match(/^tags:\s*\[([^\]]*)\]/m)
    if (inline) {
      for (const item of inline[1].split(",")) {
        const clean = unescapeYamlScalar(item)
        if (clean) tags.push(clean)
      }
    }
  }
  return {
    hasFm: true,
    title: scalar("title"),
    description: scalar("description"),
    tags,
    nivel: scalar("nivel"),
    responsavel: scalar("responsavel"),
    body,
  }
}

const STOPWORDS_SLUG = new Set([
  "a", "o", "as", "os", "um", "uma", "uns", "umas",
  "de", "da", "do", "das", "dos", "em", "no", "na", "nos", "nas",
  "para", "pra", "por", "pelo", "pela", "pelos", "pelas", "com", "sem",
  "e", "ou", "ao", "aos", "que", "se", "como", "sobre", "seu", "sua", "seus", "suas",
  "guia", "manual", "passo", "rapido", "novo", "nova",
])

export function slugifyClient(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
}

export function resumirSlugClient(text, maxPalavras = 4, maxChars = 48) {
  const limpo = String(text ?? "")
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

export function extractFirstHeadingOutsideCode(body) {
  const lines = String(body ?? "").replace(/\r\n/g, "\n").split("\n")
  let char = null
  let len = 0
  for (const line of lines) {
    const m = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/)
    if (char === null) {
      if (m) {
        char = m[2][0]
        len = m[2].length
        continue
      }
      const h1 = line.match(/^\s*#\s+(.+?)\s*$/)
      if (h1) return h1[1].replace(/\s*\{#[^}]*\}/g, "").trim()
    } else if (m && m[2][0] === char && m[2].length >= len && !m[3].trim()) {
      char = null
      len = 0
    }
  }
  return ""
}

export function extrairResumoClient(markdown) {
  const { body } = parseFrontmatterClient(markdown)
  const lines = String(body ?? "").replace(/\r\n/g, "\n").split("\n")
  const limpar = (s) =>
    String(s ?? "")
      .replace(/\s*\{#[^}]*\}/g, "")
      .replace(/!\[\[[^\]]+\]\]/g, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\\?\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\]\]/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
  const truncar = (s) => {
    const t = limpar(s)
    if (!t) return ""
    const m = t.match(/^(.+?[.!?])(?:\s+|$)/)
    const cand = m && m[1].length >= 25 ? m[1] : t
    if (cand.length <= 160) return cand
    const corte = cand.slice(0, 159)
    const sp = corte.lastIndexOf(" ")
    return `${(sp > 60 ? corte.slice(0, sp) : corte).replace(/[,;:\s]+$/, "")}…`
  }
  const coletar = (inicio) => {
    let code = false
    const buf = []
    for (let i = inicio; i < lines.length; i += 1) {
      const l = lines[i]
      if (/^\s*(`{3,}|~{3,})/.test(l)) {
        code = !code
        continue
      }
      if (code) continue
      const t = l.trim()
      if (!t) {
        if (buf.length) return buf.join(" ")
        continue
      }
      if (/^(#{1,6}\s+|>|[-*]\s+|\d+\.\s+|\||!\[|\[[^\]]+\]:|---+$|\[PENDENTE|\bTODO\b|\bTBD\b)/i.test(t)) {
        if (buf.length) return buf.join(" ")
        continue
      }
      buf.push(t)
    }
    return buf.join(" ")
  }
  const idx = lines.findIndex((l) => /^##\s+(objetivo|vis[aã]o\s+geral|sobre|resumo|introdu[cç][aã]o)\s*(\{#[^}]*\})?\s*$/i.test(l.trim()))
  if (idx >= 0) {
    const r = truncar(coletar(idx + 1))
    if (r.length >= 15) return r
  }
  const r = truncar(coletar(0))
  return r.length >= 15 ? r : ""
}

function resolveImageInfo(name, imageMap, base64Refs, fallbackAlt) {
  const clean = String(name ?? "").trim()
  if (/^data:image\//i.test(clean)) return { src: clean, alt: fallbackAlt }
  const ref = base64Refs.get(clean.toLowerCase())
  if (ref) return { src: ref, alt: fallbackAlt }
  const norm = clean.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^_anexos\//i, "")
  const base = norm.split("/").pop().toLowerCase()
  const entry = imageMap.get(base) || imageMap.get(norm.toLowerCase())
  if (entry) {
    const src = typeof entry === "string" ? entry : entry.src
    const alt = typeof entry === "object" && entry.altEdited && entry.alt ? entry.alt : fallbackAlt || entry.alt || ""
    return { src, alt, matchedKey: base }
  }
  if (/^https?:\/\//i.test(clean)) return { src: clean, alt: fallbackAlt }
  const encodedPath = norm
    .split("/")
    .map((p) => encodeURIComponent(p))
    .join("/")
  return { src: `/api/admin/anexo/${encodedPath}`, alt: fallbackAlt }
}

function renderFigure(rawName, alt, width, imageMap, base64Refs, usedUploadKeys) {
  const info = resolveImageInfo(rawName, imageMap, base64Refs, alt)
  if (info.matchedKey) usedUploadKeys.add(info.matchedKey)
  const caption = info.alt || alt
  const img = el("img", {
    src: info.src,
    alt: caption || rawName,
    class: "pv-img",
    style: width ? `max-width:min(100%, ${Number(width)}px)` : false,
  })
  const fallback = el("span", { class: "pv-img-missing", hidden: true }, `Imagem não encontrada na prévia: ${rawName}`)
  img.addEventListener("error", () => {
    img.hidden = true
    fallback.hidden = false
  })
  return el(
    "figure",
    { class: "pv-figure" },
    img,
    fallback,
    caption ? el("figcaption", { class: "pv-caption" }, caption) : null,
  )
}

function renderInline(text, imageMap, base64Refs, usedUploadKeys) {
  const nodes = []
  const tokenRe =
    /(!\[\[([^|\]]+)(?:\|([^|\]]*))?(?:\|(\d+))?\]\]|!\[([^\]]*)\]\[([^\]]+)\]|!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)|\[\[([^\]\n]+)\]\]|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*)/g
  let last = 0
  let m
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index))
    if (m[2]) {
      nodes.push(renderFigure(m[2], (m[3] ?? "").trim(), m[4], imageMap, base64Refs, usedUploadKeys))
    } else if (m[6]) {
      nodes.push(renderFigure(m[6].trim(), (m[5] ?? "").trim(), null, imageMap, base64Refs, usedUploadKeys))
    } else if (m[8]) {
      nodes.push(renderFigure(m[8].trim(), (m[7] ?? "").trim(), null, imageMap, base64Refs, usedUploadKeys))
    } else if (m[9]) {
      const [alvo, alias] = m[9].split(/\\?\|/)
      nodes.push(el("span", { class: "pv-wikilink", title: `Link interno: ${alvo.trim()}` }, (alias || alvo).trim()))
    } else if (m[10] && m[11]) {
      nodes.push(el("a", { href: m[11], target: "_blank", rel: "noopener noreferrer", class: "pv-extlink" }, m[10]))
    } else if (m[12]) {
      nodes.push(el("code", { class: "pv-code-inline" }, m[12]))
    } else if (m[13]) {
      nodes.push(el("strong", {}, m[13]))
    } else if (m[14]) {
      nodes.push(el("em", {}, m[14]))
    }
    last = tokenRe.lastIndex
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

function preprocessBodyOutsideCode(rawBody) {
  const base64Refs = new Map()
  const lines = String(rawBody ?? "").replace(/\r\n/g, "\n").split("\n")
  let char = null
  let len = 0
  let h1Title = ""
  let removedH1 = false
  const out = []

  for (const line of lines) {
    const mFence = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/)
    if (char === null) {
      if (mFence) {
        char = mFence[2][0]
        len = mFence[2].length
        out.push(line)
        continue
      }
      const b64 = line.match(/^\[([^\]]+)\]:[ \t]*<?(data:image\/[a-z0-9+.-]+;base64,[A-Za-z0-9+/= \t]+)>?[ \t]*$/i)
      if (b64) {
        base64Refs.set(b64[1].trim().toLowerCase(), b64[2].replace(/\s+/g, ""))
        continue
      }
      const cleaned = line.replace(/\s*\{#[^}]*\}/g, "")
      if (!removedH1) {
        const h1 = cleaned.match(/^\s*#\s+(.+?)\s*$/)
        if (h1) {
          h1Title = h1[1].trim()
          removedH1 = true
          continue
        }
      }
      out.push(cleaned)
    } else {
      if (mFence && mFence[2][0] === char && mFence[2].length >= len && !mFence[3].trim()) {
        char = null
        len = 0
      }
      out.push(line)
    }
  }
  return { lines: out, h1Title, base64Refs }
}

const CALLOUT_LABELS = {
  tip: ["Dica", "tip"],
  info: ["Informação", "info"],
  note: ["Nota", "info"],
  warning: ["Atenção", "warning"],
  danger: ["Perigo", "danger"],
  interno: ["Uso interno", "interno"],
  faq: ["Dúvida frequente", "info"],
}

export function renderPortalPreview({
  title,
  description,
  tags = [],
  nivel = "N1",
  responsavel = "",
  markdown = "",
  relatedItems = [], // [{ slug, title }]
  imageMap = new Map(),
}) {
  const parsed = parseFrontmatterClient(markdown)
  const { lines, h1Title, base64Refs } = preprocessBodyOutsideCode(parsed.body)
  const usedUploadKeys = new Set()

  const displayTitle = title || parsed.title || h1Title || "Sem título ainda"
  const displayDesc = description || parsed.description || extrairResumoClient(markdown) || ""
  const displayTags = tags.length ? tags : parsed.tags
  const displayNivel = nivel || parsed.nivel || "N1"
  const displayResp = responsavel || parsed.responsavel || "Equipe de Documentação"

  const contentEl = el("div", { class: "pv-body" })
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i += 1
      continue
    }

    // Bloco de código cercado
    const fence = line.match(/^(`{3,}|~{3,})(.*)$/)
    if (fence) {
      const char = fence[1][0]
      const len = fence[1].length
      const buf = []
      i += 1
      while (i < lines.length && !new RegExp(`^${char}{${len},}\\s*$`).test(lines[i])) {
        buf.push(lines[i])
        i += 1
      }
      i += 1
      contentEl.append(el("pre", { class: "pv-pre" }, el("code", {}, buf.join("\n"))))
      continue
    }

    // Títulos ##..#### (aceita também linha recém-digitada como "## " sem travar em loop)
    const heading = line.match(/^(#{2,4})(?:\s+(.*))?$/)
    if (heading) {
      const headingText = (heading[2] ?? "").trim()
      if (headingText) {
        const tag = `h${heading[1].length}`
        contentEl.append(el(tag, { class: `pv-${tag}` }, ...renderInline(headingText, imageMap, base64Refs, usedUploadKeys)))
      }
      i += 1
      continue
    }

    // Callout Obsidian ou citação
    const callout = line.match(/^>\s*\[!([a-zA-Z]+)\][+-]?\s*(.*)$/)
    if (callout) {
      const key = callout[1].toLowerCase()
      const [defaultLabel, tone] = CALLOUT_LABELS[key] ?? [callout[1], "info"]
      const customTitle = callout[2].trim() || defaultLabel
      const quoteLines = []
      i += 1
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""))
        i += 1
      }
      contentEl.append(
        el(
          "aside",
          { class: `pv-callout pv-callout-${tone}` },
          el("p", { class: "pv-callout-title" }, customTitle),
          el("p", { class: "pv-callout-body" }, ...renderInline(quoteLines.join(" ").trim(), imageMap, base64Refs, usedUploadKeys)),
        ),
      )
      continue
    }

    if (/^>\s?/.test(line)) {
      const q = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        q.push(lines[i].replace(/^>\s?/, ""))
        i += 1
      }
      contentEl.append(el("blockquote", { class: "pv-quote" }, ...renderInline(q.join(" "), imageMap, base64Refs, usedUploadKeys)))
      continue
    }

    // Tabela Markdown
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const splitRow = (r) =>
        r
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim())
      const headers = splitRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitRow(lines[i]))
        i += 1
      }
      contentEl.append(
        el(
          "div",
          { class: "pv-table-wrap" },
          el(
            "table",
            { class: "pv-table" },
            el("thead", {}, el("tr", {}, ...headers.map((hText) => el("th", {}, ...renderInline(hText, imageMap, base64Refs, usedUploadKeys))))),
            el(
              "tbody",
              {},
              ...rows.map((r) => el("tr", {}, ...r.map((cell) => el("td", {}, ...renderInline(cell, imageMap, base64Refs, usedUploadKeys))))),
            ),
          ),
        ),
      )
      continue
    }

    // Listas ordenadas / não ordenadas
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""))
        i += 1
      }
      contentEl.append(el("ol", { class: "pv-list" }, ...items.map((it) => el("li", {}, ...renderInline(it, imageMap, base64Refs, usedUploadKeys)))))
      continue
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""))
        i += 1
      }
      contentEl.append(el("ul", { class: "pv-list" }, ...items.map((it) => el("li", {}, ...renderInline(it, imageMap, base64Refs, usedUploadKeys)))))
      continue
    }

    // Parágrafo comum (garante avanço de ao menos 1 linha para impedir qualquer loop infinito)
    const para = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      (para.length === 0 || !/^(#{2,4}(?:\s|$)|`{3,}|~{3,}|>\s?|\s*\d+\.\s+|\s*[-*]\s+)/.test(lines[i]))
    ) {
      para.push(lines[i])
      i += 1
    }
    contentEl.append(el("p", { class: "pv-p" }, ...renderInline(para.join(" "), imageMap, base64Refs, usedUploadKeys)))
  }

  // Imagens anexadas no upload que ainda não foram citadas no corpo aparecem ao final (igual ao backend)
  const soltas = []
  for (const [key, entry] of imageMap.entries()) {
    if (!usedUploadKeys.has(key)) soltas.push({ key, entry })
  }
  if (soltas.length > 0) {
    contentEl.append(
      el("h2", { class: "pv-h2" }, "Imagens Anexadas"),
      ...soltas.map(({ key, entry }) =>
        renderFigure(
          key,
          typeof entry === "object" ? entry.alt || entry.name : key,
          "560",
          imageMap,
          base64Refs,
          usedUploadKeys,
        ),
      ),
    )
  }

  // Mostra prévia dos documentos semelhantes selecionados que ainda não estejam linkados no corpo
  const bodyJoined = lines.join("\n")
  const existingLinks = new Set([...bodyJoined.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim().split("/").pop().toLowerCase()))
  const novosRelacionados = relatedItems.filter((item) => !existingLinks.has(item.slug.toLowerCase()))
  if (novosRelacionados.length > 0) {
    if (!/^##\s+Links Relacionados\s*$/im.test(bodyJoined)) {
      contentEl.append(el("h2", { class: "pv-h2" }, "Links Relacionados"))
    }
    contentEl.append(
      el(
        "ul",
        { class: "pv-list" },
        ...novosRelacionados.map((item) => el("li", {}, el("span", { class: "pv-wikilink" }, item.title))),
      ),
    )
  }

  if (!contentEl.childNodes.length) {
    contentEl.append(
      el("p", { class: "pv-empty" }, "Arraste um arquivo .md, escolha um modelo ou cole seu texto para visualizar aqui como ele aparecerá no portal."),
    )
  }

  const hoje = new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })

  return el(
    "article",
    { class: "portal-preview" },
    el(
      "div",
      { class: "pv-top-meta" },
      el(
        "div",
        { class: "pv-tags" },
        ...(displayTags.length ? displayTags.map((t) => el("span", { class: "pv-tag" }, `#${t}`)) : [el("span", { class: "pv-tag is-muted" }, "#geral")]),
      ),
      el(
        "span",
        { class: displayNivel === "Admin" ? "badge badge-warning" : "badge badge-success" },
        displayNivel === "Admin" ? "Restrito Admin · invisível para N1" : "Público Leitor (N1)",
      ),
    ),
    el("h1", { class: "pv-title" }, displayTitle),
    displayDesc ? el("p", { class: "pv-desc" }, displayDesc) : null,
    contentEl,
    el(
      "footer",
      { class: "pv-footer" },
      el("div", {}, el("span", { class: "pv-meta-label" }, "Última revisão"), el("strong", {}, hoje)),
      el("div", {}, el("span", { class: "pv-meta-label" }, "Responsável"), el("strong", {}, displayResp)),
      el("div", {}, el("span", { class: "pv-meta-label" }, "Nível"), el("strong", {}, displayNivel)),
    ),
  )
}
