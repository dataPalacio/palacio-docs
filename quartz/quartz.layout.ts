import { PageLayout, SharedLayout } from "./quartz/cfg"
import * as Component from "./quartz/components"

// Layout Palacio Docs (LOGIX Esh): sidebar escura com estantes + usuário, busca no topo, coluna direita de apoio.
export const sharedPageComponents: SharedLayout = {
  head: Component.Head(),
  header: [Component.Search()],
  // Autodesativam por página: estantes só na Home, catálogo só com `catalogo:` no frontmatter.
  afterBody: [Component.GauShelves(), Component.GauCatalog(), Component.GauLightbox()],
  footer: Component.GauPageFooter(),
}

const left = [
  Component.GauBrand(),
  Component.MobileOnly(Component.Spacer()),
  Component.Explorer({
    // Ordem pelo prefixo numérico da pasta (01-, 02-…), não pelo título: a sequência das estantes é editorial.
    // Serializada para o navegador: precisa ser autocontida. Áreas Admin ("00_", "02_") vão para o fim.
    sortFn: (a, b) =>
      Number(/^\d+_/.test(a.slugSegment)) - Number(/^\d+_/.test(b.slugSegment)) ||
      (a.isFolder === b.isFolder
        ? a.slugSegment.localeCompare(b.slugSegment, "pt-BR", { numeric: true })
        : a.isFolder
          ? -1
          : 1),
  }),
  Component.GauUser(),
]

// components for pages that display a single page (e.g. a single note)
export const defaultContentPageLayout: PageLayout = {
  beforeBody: [
    Component.Flex({
      components: [
        {
          Component: Component.ConditionalRender({
            component: Component.Breadcrumbs(),
            condition: (page) => page.fileData.slug !== "index",
          }),
          grow: true,
        },
        { Component: Component.GauPageActions(), align: "center" },
      ],
      direction: "row",
      wrap: "wrap",
      gap: "0.5rem",
    }),
    Component.ArticleTitle(),
  ],
  left,
  right: [
    Component.DesktopOnly(Component.TableOfContents()),
    Component.TagList(),
    Component.Backlinks(),
    Component.DesktopOnly(Component.GauHomePanel()),
  ],
}

// components for pages that display lists of pages  (e.g. tags or folders)
export const defaultListPageLayout: PageLayout = {
  beforeBody: [Component.Breadcrumbs(), Component.ArticleTitle()],
  left,
  right: [Component.DesktopOnly(Component.GauHomePanel())],
}
