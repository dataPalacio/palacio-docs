import { basename } from "node:path"
import { FullSlug, resolveRelative } from "../util/path"
import { classNames } from "../util/lang"
import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"
// @ts-ignore
import script from "./scripts/gauWorkspace.inline"

function parseRevision(value: unknown): number {
  if (!value) return 0
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime()) ? 0 : date.getTime()
}

function formatShortDate(value: unknown): string {
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit" })
}

// Painel rápido na barra lateral esquerda (todas as páginas):
// Meus favoritos (aberto), Vistos recentemente e Atualizados recentemente (recolhíveis).
const GauHomePanel: QuartzComponent = ({ fileData, allFiles, displayClass }: QuartzComponentProps) => {
  if (fileData.slug === "404") return null

  const updated = allFiles
    .filter((f) => {
      const slug = f.slug ?? ""
      if (!slug || slug === "404" || slug.startsWith("tags/") || basename(slug) === "index") return false
      return parseRevision(f.frontmatter?.ultima_revisao) > 0
    })
    .sort((a, b) => parseRevision(b.frontmatter?.ultima_revisao) - parseRevision(a.frontmatter?.ultima_revisao))
    .slice(0, 5)

  return (
    <aside class={classNames(displayClass, "gau-side-panel")} aria-label="Acesso rápido">
      <details class="gau-side-group" open>
        <summary>Meus favoritos</summary>
        <ul class="gau-panel-list" data-home-favorites></ul>
        <p class="gau-panel-empty" data-home-favorites-empty>
          Clique em <strong>Favoritar</strong> em qualquer guia para fixá-lo aqui.
        </p>
      </details>

      <details class="gau-side-group">
        <summary>Vistos recentemente</summary>
        <ul class="gau-panel-list" data-home-recent></ul>
        <p class="gau-panel-empty" data-home-recent-empty>
          Os últimos guias abertos aparecem aqui automaticamente.
        </p>
      </details>

      {updated.length > 0 && (
        <details class="gau-side-group">
          <summary>Atualizados recentemente</summary>
          <ul class="gau-panel-list">
            {updated.map((f) => (
              <li>
                <a href={resolveRelative(fileData.slug!, f.slug! as FullSlug)}>
                  <span class="gau-panel-item-title">{String(f.frontmatter?.title ?? f.slug)}</span>
                  <span class="gau-panel-item-meta">{formatShortDate(f.frontmatter?.ultima_revisao)}</span>
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </aside>
  )
}

GauHomePanel.afterDOMLoaded = script
export default (() => GauHomePanel) satisfies QuartzComponentConstructor
