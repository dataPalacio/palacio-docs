import { Element, Root, RootContent } from "hast"

// Texto do guia para colar num chamado: sem notas internas, sem links do portal, sem seção "Relacionadas".
// Prints ficam de fora: o chamado não carrega imagem e o texto alternativo só poluiria a resposta.
const SKIP_TAGS = new Set(["script", "style", "button", "svg", "sup", "hr", "img"])
const HEADING = /^h[1-6]$/

const isElement = (n: RootContent | Root): n is Element => n.type === "element"
const classes = (el: Element) => (Array.isArray(el.properties?.className) ? el.properties.className.map(String) : [])
const isInternal = (el: Element) =>
  el.properties?.dataCallout === "interno" || classes(el).includes("interno")
const textOf = (n: RootContent | Root): string =>
  n.type === "text" ? n.value : "children" in n ? n.children.map(textOf).join("") : ""
// Dentro de um <li>, estes filhos são blocos (listas, callouts, código, tabelas) e não texto corrido.
const isNested = (c: RootContent) => isElement(c) && /^(ul|ol|blockquote|pre|table)$/.test(c.tagName)
const clean = (s: string) => s.replace(/\s+/g, " ").trim()

function inline(el: Element): string {
  return el.children
    .map((c) => {
      if (c.type === "text") return c.value
      if (!isElement(c) || SKIP_TAGS.has(c.tagName) || isInternal(c)) return ""
      if (c.tagName === "br") return " "
      const text = inline(c)
      // Só link externo é útil fora do portal; link interno vira o próprio texto.
      const href = String(c.properties?.href ?? "")
      return c.tagName === "a" && /^https?:\/\//.test(href) && clean(text) !== href ? `${text} (${href})` : text
    })
    .join("")
}

function blocks(nodes: RootContent[], depth: number, out: string[]): void {
  const pad = "   ".repeat(depth)
  for (const n of nodes) {
    if (!isElement(n) || SKIP_TAGS.has(n.tagName) || isInternal(n)) continue
    if (n.tagName === "ul" || n.tagName === "ol") {
      let i = 0
      for (const li of n.children.filter(isElement)) {
        const own = li.children.filter((c) => !isNested(c))
        const marker = n.tagName === "ol" ? `${++i}.` : "-"
        out.push(`${pad}${marker} ${clean(inline({ ...li, children: own }))}`)
        blocks(li.children.filter(isNested), depth + 1, out)
      }
    } else if (n.tagName === "table") {
      for (const tr of selectAll(n, "tr")) {
        out.push(`${pad}${selectAll(tr, "th", "td").map((c) => clean(inline(c))).join(" | ")}`)
      }
    } else if (n.tagName === "pre") {
      out.push(textOf(n).trimEnd())
    } else if (classes(n).includes("callout")) {
      const [title, ...body] = n.children.filter(isElement)
      const label = clean(textOf(title))
      const lines: string[] = []
      blocks(body.flatMap((b) => (classes(b).includes("callout-content") ? b.children : [b])), 0, lines)
      out.push(pad + (lines.length ? `${label}: ${lines.join(" ")}` : label))
    } else if (HEADING.test(n.tagName) || n.tagName === "p") {
      const text = clean(inline(n))
      if (text) out.push(HEADING.test(n.tagName) ? `\n${text}` : text)
    } else {
      blocks(n.children, depth, out)
    }
  }
}

function selectAll(el: Element, ...tags: string[]): Element[] {
  return el.children.filter(isElement).flatMap((c) => (tags.includes(c.tagName) ? [c] : selectAll(c, ...tags)))
}

/** Texto simples do guia, pronto para colar no chamado. */
export function ticketText(title: string, tree: Root): string {
  // Corta a seção "Documentações Relacionadas" (links do portal) e tudo o que vier depois dela até o próximo h2.
  const kept: RootContent[] = []
  let skipping = false
  for (const n of tree.children) {
    if (isElement(n) && n.tagName === "h2") skipping = /^Documentações Relacionadas/i.test(clean(textOf(n)))
    if (!skipping) kept.push(n)
  }
  const out: string[] = [title]
  blocks(kept, 0, out)
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim()
}
