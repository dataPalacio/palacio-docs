import FlexSearch, { DefaultDocumentSearchResults } from "flexsearch"
import { ContentDetails } from "../../plugins/emitters/contentIndex"
import { registerEscapeHandler, removeAllChildren } from "./util"
import { FullSlug, normalizeRelativeURLs, resolveRelative } from "../../util/path"

interface Item {
  id: number
  slug: FullSlug
  title: string
  content: string
  tags: string[]
  [key: string]: any
}

type SearchType = "basic" | "tags"
let searchType: SearchType = "basic"
let currentSearchTerm: string = ""

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const stripAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")

// Encoder sem acentos: buscar "configuracao" ou "usuario" encontra "configuração" e "usuário".
const encoder = (str: string): string[] => {
  const tokens: string[] = []
  let bufferStart = -1
  let bufferEnd = -1
  const lower = stripAccents(str).toLowerCase()

  let i = 0
  for (const char of lower) {
    const code = char.codePointAt(0)!
    const isWhitespace = code === 32 || code === 9 || code === 10 || code === 13

    if (isWhitespace) {
      if (bufferStart !== -1) {
        tokens.push(lower.slice(bufferStart, bufferEnd))
        bufferStart = -1
      }
    } else {
      if (bufferStart === -1) bufferStart = i
      bufferEnd = i + char.length
    }

    i += char.length
  }

  if (bufferStart !== -1) {
    tokens.push(lower.slice(bufferStart))
  }

  return tokens
}

let index = new FlexSearch.Document<Item>({
  encode: encoder,
  document: {
    id: "id",
    tag: "tags",
    index: [
      { field: "title", tokenize: "forward" },
      { field: "content", tokenize: "forward" },
      { field: "tags", tokenize: "forward" },
    ],
  },
})

const p = new DOMParser()
const fetchContentCache: Map<FullSlug, Element[]> = new Map()
const contextWindowWords = 24
const numSearchResults = 10
const numTagResults = 5

const SHELF_LABELS: Record<string, { label: string; admin?: boolean }> = {
  "01-Primeiros-Passos": { label: "Primeiros Passos" },
  "02-Guias-Tecnicos": { label: "Guias Técnicos" },
  "03-Catalogo-Ferramentas": { label: "Catálogo de Ferramentas" },
  "04-Procedimentos-POPs": { label: "Procedimentos (POPs)" },
  "00_Rascunhos": { label: "Rascunho", admin: true },
  "02_Restrito_Admin": { label: "Restrito Admin", admin: true },
}

function shelfFromSlug(slug: string): { label: string; admin: boolean } {
  const folder = slug.split("/")[0] ?? ""
  if (SHELF_LABELS[folder]) {
    return { label: SHELF_LABELS[folder].label, admin: Boolean(SHELF_LABELS[folder].admin) }
  }
  if (!slug.includes("/")) return { label: "Início", admin: false }
  return {
    label: folder.replace(/^\d+[-_]/, "").replaceAll(/[-_]/g, " "),
    admin: /^\d+_/.test(folder),
  }
}

const tokenizeTerm = (term: string) => {
  const tokens = term.split(/\s+/).filter((t) => t.trim() !== "")
  const tokenLen = tokens.length
  if (tokenLen > 1) {
    for (let i = 1; i < tokenLen; i++) {
      tokens.push(tokens.slice(0, i + 1).join(" "))
    }
  }
  return tokens.sort((a, b) => b.length - a.length)
}

function highlight(searchTerm: string, text: string, trim?: boolean) {
  const tokenizedTerms = tokenizeTerm(searchTerm)
  let tokenizedText = text.split(/\s+/).filter((t) => t !== "")

  let startIndex = 0
  let endIndex = tokenizedText.length - 1
  if (trim) {
    const includesCheck = (tok: string) => {
      const cleanTok = stripAccents(tok).toLowerCase()
      return tokenizedTerms.some((term) => cleanTok.startsWith(stripAccents(term).toLowerCase()))
    }
    const occurrencesIndices = tokenizedText.map(includesCheck)

    let bestSum = 0
    let bestIndex = 0
    for (let i = 0; i < Math.max(tokenizedText.length - contextWindowWords, 0); i++) {
      const window = occurrencesIndices.slice(i, i + contextWindowWords)
      const windowSum = window.reduce((total, cur) => total + (cur ? 1 : 0), 0)
      if (windowSum >= bestSum) {
        bestSum = windowSum
        bestIndex = i
      }
    }

    startIndex = Math.max(bestIndex - Math.floor(contextWindowWords / 2), 0)
    endIndex = Math.min(startIndex + contextWindowWords, tokenizedText.length - 1)
    tokenizedText = tokenizedText.slice(startIndex, endIndex)
  }

  const slice = tokenizedText
    .map((tok) => {
      for (const searchTok of tokenizedTerms) {
        if (stripAccents(tok).toLowerCase().includes(stripAccents(searchTok).toLowerCase())) {
          const safe = escapeRegExp(searchTok)
          const regex = new RegExp(safe, "gi")
          return tok.replace(regex, `<span class="highlight">$&</span>`)
        }
      }
      return tok
    })
    .join(" ")

  return `${startIndex === 0 ? "" : "…"}${slice}${
    endIndex === tokenizedText.length - 1 ? "" : "…"
  }`
}

function highlightHTML(searchTerm: string, el: HTMLElement) {
  const parser = new DOMParser()
  const tokenizedTerms = tokenizeTerm(searchTerm)
  const html = parser.parseFromString(el.innerHTML, "text/html")

  const createHighlightSpan = (text: string) => {
    const span = document.createElement("span")
    span.className = "highlight"
    span.textContent = text
    return span
  }

  const highlightTextNodes = (node: Node, term: string) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const nodeText = node.nodeValue ?? ""
      const safe = escapeRegExp(term)
      if (!safe) return
      const regex = new RegExp(safe, "gi")
      const matches = nodeText.match(regex)
      if (!matches || matches.length === 0) return
      const spanContainer = document.createElement("span")
      let lastIndex = 0
      for (const match of matches) {
        const matchIndex = nodeText.indexOf(match, lastIndex)
        spanContainer.appendChild(document.createTextNode(nodeText.slice(lastIndex, matchIndex)))
        spanContainer.appendChild(createHighlightSpan(match))
        lastIndex = matchIndex + match.length
      }
      spanContainer.appendChild(document.createTextNode(nodeText.slice(lastIndex)))
      node.parentNode?.replaceChild(spanContainer, node)
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      if ((node as HTMLElement).classList.contains("highlight")) return
      Array.from(node.childNodes).forEach((child) => highlightTextNodes(child, term))
    }
  }

  for (const term of tokenizedTerms) {
    highlightTextNodes(html.body, term)
  }

  return html.body
}

async function setupSearch(searchElement: Element, currentSlug: FullSlug, data: ContentIndex) {
  const container = searchElement.querySelector(".search-container") as HTMLElement
  if (!container) return

  const sidebar = container.closest(".sidebar") as HTMLElement | null
  const searchButton = searchElement.querySelector(".search-button") as HTMLButtonElement
  const searchBar = searchElement.querySelector(".search-bar") as HTMLInputElement
  const searchLayout = searchElement.querySelector(".search-layout") as HTMLElement
  const clearBtn = searchElement.querySelector("[data-search-clear]") as HTMLButtonElement | null
  const closeBtn = searchElement.querySelector("[data-search-close]") as HTMLButtonElement | null
  const statusEl = searchElement.querySelector("[data-search-status]") as HTMLElement | null
  const hintEl = searchElement.querySelector("[data-search-hint]") as HTMLElement | null
  if (!searchButton || !searchBar || !searchLayout) return

  const idDataMap = Object.keys(data) as FullSlug[]

  // Evita duplicar containers em navegações SPA subsequentes.
  removeAllChildren(searchLayout)
  const enablePreview = searchLayout.dataset.preview === "true"
  let preview: HTMLDivElement | undefined = undefined
  let previewInner: HTMLDivElement | undefined = undefined
  const results = document.createElement("div")
  results.className = "results-container"
  results.setAttribute("role", "listbox")
  results.setAttribute("aria-label", "Resultados da pesquisa")
  searchLayout.appendChild(results)

  if (enablePreview) {
    preview = document.createElement("div")
    preview.className = "preview-container"
    preview.setAttribute("aria-label", "Prévia do guia selecionado")
    searchLayout.appendChild(preview)
  }

  let currentHover: HTMLElement | null = null

  function setEmptyState() {
    searchBar.setAttribute("aria-expanded", "false")
    if (clearBtn) clearBtn.hidden = true
    if (hintEl) hintEl.hidden = false
    if (statusEl) statusEl.textContent = ""
    searchLayout.classList.remove("display-results")
    removeAllChildren(results)
    if (preview) removeAllChildren(preview)
    currentHover = null
  }

  function hideSearch() {
    container.classList.remove("active")
    searchBar.value = ""
    if (sidebar) sidebar.style.zIndex = ""
    setEmptyState()
    searchType = "basic"
    searchButton.focus()
  }

  function showSearch(searchTypeNew: SearchType) {
    searchType = searchTypeNew
    if (sidebar) sidebar.style.zIndex = "1"
    container.classList.add("active")
    setEmptyState()
    searchBar.focus()
  }

  function focusResult(el: HTMLElement | null) {
    if (!el || el.classList.contains("no-match")) return
    if (currentHover) {
      currentHover.classList.remove("focus")
      currentHover.setAttribute("aria-selected", "false")
    }
    currentHover = el
    el.classList.add("focus")
    el.setAttribute("aria-selected", "true")
    el.scrollIntoView({ block: "nearest" })
  }

  async function shortcutHandler(e: HTMLElementEventMap["keydown"]) {
    if (e.key === "k" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      e.preventDefault()
      container.classList.contains("active") ? hideSearch() : showSearch("basic")
      return
    } else if (e.shiftKey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault()
      if (container.classList.contains("active")) {
        hideSearch()
      } else {
        showSearch("tags")
        searchBar.value = "#"
      }
      return
    }

    if (!container.classList.contains("active")) return

    if (e.key === "Enter" && !e.isComposing) {
      const target =
        (results.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null) ??
        currentHover ??
        (results.querySelector(".result-card") as HTMLElement | null)
      if (!target || target.classList.contains("no-match")) return
      target.click()
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      const prev = currentHover?.previousElementSibling as HTMLElement | null
      if (prev && prev.classList.contains("result-card")) {
        focusResult(prev)
        prev.focus()
        await displayPreview(prev)
      } else {
        searchBar.focus()
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault()
      const first = results.querySelector(".result-card:not(.no-match)") as HTMLElement | null
      if (!first) return
      const next =
        document.activeElement === searchBar && !currentHover
          ? first
          : ((currentHover?.nextElementSibling as HTMLElement | null) ?? first)
      focusResult(next)
      next.focus()
      await displayPreview(next)
    }
  }

  const formatForDisplay = (term: string, id: number) => {
    const slug = idDataMap[id]
    return {
      id,
      slug,
      title: searchType === "tags" ? data[slug].title : highlight(term, data[slug].title ?? ""),
      content: highlight(term, data[slug].content ?? "", true),
      tags: highlightTags(term.substring(1), data[slug].tags),
    }
  }

  function highlightTags(term: string, tags: string[]) {
    if (!tags || searchType !== "tags") return []
    return tags
      .map((tag) => {
        if (stripAccents(tag).toLowerCase().includes(stripAccents(term).toLowerCase())) {
          return `<li><p class="match-tag">#${tag}</p></li>`
        } else {
          return `<li><p>#${tag}</p></li>`
        }
      })
      .slice(0, numTagResults)
  }

  function resolveUrl(slug: FullSlug): URL {
    return new URL(resolveRelative(currentSlug, slug), location.toString())
  }

  const resultToHTML = ({ slug, title, content, tags }: Item) => {
    const htmlTags = tags.length > 0 ? `<ul class="tags">${tags.join("")}</ul>` : ""
    const shelf = shelfFromSlug(slug)
    const itemTile = document.createElement("a")
    itemTile.classList.add("result-card")
    itemTile.id = slug
    itemTile.href = resolveUrl(slug).toString()
    itemTile.setAttribute("role", "option")
    itemTile.setAttribute("aria-selected", "false")
    itemTile.innerHTML = `
      <span class="card-shelf${shelf.admin ? " is-admin" : ""}">${shelf.label}</span>
      <h3 class="card-title">${title}</h3>
      ${htmlTags}
      <p class="card-description">${content}</p>
    `

    const onClick = (event: MouseEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      hideSearch()
    }
    const onMouseEnter = async () => {
      focusResult(itemTile)
      await displayPreview(itemTile)
    }

    itemTile.addEventListener("mouseenter", onMouseEnter)
    itemTile.addEventListener("click", onClick)
    window.addCleanup(() => {
      itemTile.removeEventListener("mouseenter", onMouseEnter)
      itemTile.removeEventListener("click", onClick)
    })

    return itemTile
  }

  async function displayResults(finalResults: Item[]) {
    removeAllChildren(results)
    currentHover = null

    if (finalResults.length === 0) {
      if (statusEl) statusEl.textContent = "Nenhum guia encontrado."
      results.innerHTML = `<div class="result-card no-match" role="status">
          <h3>Nenhum guia encontrado</h3>
          <p>Tente outra palavra, a mensagem de erro exata ou uma <code>#tag</code>.</p>
      </div>`
      if (preview) removeAllChildren(preview)
      return
    }

    if (statusEl) {
      statusEl.textContent =
        finalResults.length === 1
          ? "1 guia encontrado"
          : `${finalResults.length} guias encontrados`
    }
    results.append(...finalResults.map(resultToHTML))

    const firstChild = results.firstElementChild as HTMLElement | null
    if (firstChild) {
      focusResult(firstChild)
      await displayPreview(firstChild)
    }
  }

  async function fetchContent(slug: FullSlug): Promise<Element[]> {
    if (fetchContentCache.has(slug)) {
      return fetchContentCache.get(slug) as Element[]
    }

    const targetUrl = resolveUrl(slug).toString()
    const contents = await fetch(targetUrl)
      .then((res) => res.text())
      .then((contents) => {
        if (contents === undefined) throw new Error(`Could not fetch ${targetUrl}`)
        const html = p.parseFromString(contents ?? "", "text/html")
        normalizeRelativeURLs(html, targetUrl)
        return [...html.getElementsByClassName("popover-hint")]
      })

    fetchContentCache.set(slug, contents)
    return contents
  }

  async function displayPreview(el: HTMLElement | null) {
    if (!searchLayout || !enablePreview || !el || !preview) return
    const slug = el.id as FullSlug
    if (!slug) return
    const innerDiv = await fetchContent(slug).then((contents) =>
      contents.flatMap((c) => [...highlightHTML(currentSearchTerm, c as HTMLElement).children]),
    )
    previewInner = document.createElement("div")
    previewInner.classList.add("preview-inner")
    previewInner.append(...innerDiv)
    preview.replaceChildren(previewInner)

    const highlights = [...preview.getElementsByClassName("highlight")].sort(
      (a, b) => b.innerHTML.length - a.innerHTML.length,
    )
    highlights[0]?.scrollIntoView({ block: "center" })
  }

  async function onType(e: Event) {
    if (!searchLayout || !index) return
    currentSearchTerm = (e.target as HTMLInputElement).value
    const hasQuery = currentSearchTerm.trim() !== ""
    if (clearBtn) clearBtn.hidden = currentSearchTerm.length === 0
    if (hintEl) hintEl.hidden = hasQuery
    searchBar.setAttribute("aria-expanded", String(hasQuery))
    searchLayout.classList.toggle("display-results", hasQuery)

    if (!hasQuery) {
      if (statusEl) statusEl.textContent = ""
      removeAllChildren(results)
      if (preview) removeAllChildren(preview)
      return
    }

    searchType = currentSearchTerm.startsWith("#") ? "tags" : "basic"

    let searchResults: DefaultDocumentSearchResults<Item>
    if (searchType === "tags") {
      currentSearchTerm = currentSearchTerm.substring(1).trim()
      const separatorIndex = currentSearchTerm.indexOf(" ")
      if (separatorIndex !== -1) {
        const tag = currentSearchTerm.substring(0, separatorIndex)
        const query = currentSearchTerm.substring(separatorIndex + 1).trim()
        searchResults = await index.searchAsync({
          query,
          limit: Math.max(numSearchResults, 10000),
          index: ["title", "content"],
          tag: { tags: tag },
        })
        for (const searchResult of searchResults) {
          searchResult.result = searchResult.result.slice(0, numSearchResults)
        }
        searchType = "basic"
        currentSearchTerm = query
      } else {
        searchResults = await index.searchAsync({
          query: currentSearchTerm,
          limit: numSearchResults,
          index: ["tags"],
        })
      }
    } else {
      searchResults = await index.searchAsync({
        query: currentSearchTerm,
        limit: numSearchResults,
        index: ["title", "content"],
      })
    }

    const getByField = (field: string): number[] => {
      const found = searchResults.filter((x) => x.field === field)
      return found.length === 0 ? [] : ([...found[0].result] as number[])
    }

    const allIds: Set<number> = new Set([
      ...getByField("title"),
      ...getByField("content"),
      ...getByField("tags"),
    ])
    const finalResults = [...allIds].map((id) => formatForDisplay(currentSearchTerm, id))
    await displayResults(finalResults)
  }

  const onOpenClick = () => showSearch("basic")
  const onClearClick = () => {
    searchBar.value = ""
    setEmptyState()
    searchBar.focus()
  }
  const onCloseClick = () => hideSearch()

  document.addEventListener("keydown", shortcutHandler)
  searchButton.addEventListener("click", onOpenClick)
  searchBar.addEventListener("input", onType)
  clearBtn?.addEventListener("click", onClearClick)
  closeBtn?.addEventListener("click", onCloseClick)
  window.addCleanup(() => {
    document.removeEventListener("keydown", shortcutHandler)
    searchButton.removeEventListener("click", onOpenClick)
    searchBar.removeEventListener("input", onType)
    clearBtn?.removeEventListener("click", onClearClick)
    closeBtn?.removeEventListener("click", onCloseClick)
  })

  registerEscapeHandler(container, hideSearch)
  await fillDocument(data)
}

let indexPopulated = false
async function fillDocument(data: ContentIndex) {
  if (indexPopulated) return
  let id = 0
  const promises: Array<Promise<unknown>> = []
  for (const [slug, fileData] of Object.entries<ContentDetails>(data)) {
    promises.push(
      index.addAsync(id++, {
        id,
        slug: slug as FullSlug,
        title: fileData.title,
        content: fileData.content,
        tags: fileData.tags,
      }),
    )
  }

  await Promise.all(promises)
  indexPopulated = true
}

document.addEventListener("nav", async (e: CustomEventMap["nav"]) => {
  const currentSlug = e.detail.url
  const data = await fetchData
  const searchElement = document.getElementsByClassName("search")
  for (const element of searchElement) {
    await setupSearch(element, currentSlug, data)
  }
})
