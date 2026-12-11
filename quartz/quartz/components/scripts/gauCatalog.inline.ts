import { copyText } from "./util"

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")

document.addEventListener("nav", () => {
  for (const catalog of document.querySelectorAll<HTMLElement>(".gau-catalog")) {
    const search = catalog.querySelector<HTMLInputElement>("[data-catalog-search]")!
    const filters = [...catalog.querySelectorAll<HTMLSelectElement>("[data-catalog-filter]")]
    const rows = [...catalog.querySelectorAll<HTMLTableRowElement>("tbody tr[data-search]")]
    const empty = catalog.querySelector<HTMLTableRowElement>(".gau-catalog-empty")!
    const count = catalog.querySelector<HTMLElement>("[data-catalog-count]")!

    const apply = () => {
      const terms = normalize(search.value).split(/\s+/).filter(Boolean)
      let visible = 0
      for (const row of rows) {
        const text = normalize(row.dataset.search ?? "")
        const show =
          terms.every((t) => text.includes(t)) &&
          filters.every((f) => !f.value || row.dataset[f.dataset.catalogFilter!] === f.value)
        row.hidden = !show
        if (show) visible++
      }
      empty.hidden = visible > 0
      count.textContent =
        visible === rows.length
          ? `${rows.length} softwares`
          : `${visible} de ${rows.length} softwares`
    }

    const copyStatus = catalog.querySelector<HTMLElement>("[data-copy-status]")!
    const onCopy = (e: Event) => {
      const button = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-copy]")
      if (!button) return
      copyText(button.dataset.copy!).then(
        () => {
          button.textContent = "Copiado"
          copyStatus.textContent = "Caminho copiado."
          setTimeout(() => {
            button.textContent = "Copiar"
            copyStatus.textContent = ""
          }, 1600)
        },
        () => {
          button.textContent = "Falhou"
          copyStatus.textContent = "Não foi possível copiar. Selecione o caminho e use Ctrl+C."
        },
      )
    }

    search.addEventListener("input", apply)
    filters.forEach((f) => f.addEventListener("change", apply))
    catalog.addEventListener("click", onCopy)
    window.addCleanup(() => {
      search.removeEventListener("input", apply)
      filters.forEach((f) => f.removeEventListener("change", apply))
      catalog.removeEventListener("click", onCopy)
    })
  }
})
