import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"

type Shelf = { folder: string; title: string; description?: string; guides: number }

// "00_Rascunhos" e "02_Restrito_Admin" são áreas do vault (só no build admin), não estantes numeradas.
const isAdminArea = (folder: string) => /^\d+_/.test(folder)

// Estantes = pastas de 1º nível. Geradas a partir dos arquivos: criar uma pasta no vault já cria a estante.
const GauShelves: QuartzComponent = ({ fileData, allFiles }: QuartzComponentProps) => {
  if (fileData.slug !== "index") return null

  const shelves = new Map<string, Shelf>()
  for (const file of allFiles) {
    const [folder, ...rest] = (file.slug ?? "").split("/")
    if (rest.length === 0) continue
    const shelf = shelves.get(folder) ?? {
      folder,
      title: folder.replace(/^\d+[-_]/, "").replaceAll(/[-_]/g, " "),
      guides: 0,
    }
    if (rest.join("/") === "index") {
      shelf.title = file.frontmatter?.title ?? shelf.title
      shelf.description = file.frontmatter?.description as string | undefined
    } else shelf.guides++
    shelves.set(folder, shelf)
  }

  return (
    <section class="gau-shelves" aria-label="Estantes">
      {[...shelves.values()]
        .sort(
          (a, b) =>
            Number(isAdminArea(a.folder)) - Number(isAdminArea(b.folder)) ||
            a.folder.localeCompare(b.folder),
        )
        .map(({ folder, title, description, guides }) => (
          <a class={`gau-shelf${isAdminArea(folder) ? " is-admin" : ""}`} href={`./${folder}/`}>
            {isAdminArea(folder) ? (
              <span class="gau-shelf-flag">Somente Admin</span>
            ) : (
              <span class="gau-shelf-number" aria-hidden="true">
                {folder.match(/^\d+/)?.[0]}
              </span>
            )}
            <span class="gau-shelf-title">{title}</span>
            {description && <span class="gau-shelf-description">{description}</span>}
            <span class="gau-shelf-count">
              {guides === 0 ? "Nenhum guia ainda" : guides === 1 ? "1 guia" : `${guides} guias`}
            </span>
          </a>
        ))}
    </section>
  )
}

export default (() => GauShelves) satisfies QuartzComponentConstructor
