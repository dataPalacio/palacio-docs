type SavedGuide = { path: string; title: string }

const FAV_KEY = "palacio:favorites"
const RECENT_KEY = "palacio:recent"
const MAX_RECENT = 6

function readList(key: string): SavedGuide[] {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (x): x is SavedGuide =>
        x && typeof x.path === "string" && x.path.startsWith("/") && typeof x.title === "string" && x.title.length > 0,
    )
  } catch {
    return []
  }
}

function writeList(key: string, items: SavedGuide[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items))
  } catch {
    // Modo privado ou cota cheia: ignora silenciosamente.
  }
}

function normalizePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname
}

function recordRecent(path: string, title: string) {
  const next = [{ path, title }, ...readList(RECENT_KEY).filter((x) => x.path !== path)].slice(0, MAX_RECENT)
  writeList(RECENT_KEY, next)
}

function renderList(
  ul: HTMLUListElement | null,
  empty: HTMLElement | null,
  items: SavedGuide[],
  removable: boolean,
  onRemove?: (path: string) => void,
) {
  if (!ul || !empty) return
  ul.replaceChildren()
  empty.hidden = items.length > 0
  ul.hidden = items.length === 0

  for (const item of items) {
    const li = document.createElement("li")
    const link = document.createElement("a")
    link.href = item.path
    link.title = item.title
    const span = document.createElement("span")
    span.className = "gau-panel-item-title"
    span.textContent = item.title
    link.append(span)
    li.append(link)

    if (removable && onRemove) {
      const btn = document.createElement("button")
      btn.type = "button"
      btn.className = "gau-panel-remove"
      btn.title = `Remover "${item.title}" dos favoritos`
      btn.setAttribute("aria-label", `Remover ${item.title} dos favoritos`)
      btn.textContent = "×"
      btn.addEventListener("click", () => onRemove(item.path))
      li.append(btn)
    }
    ul.append(li)
  }
}

document.addEventListener("nav", () => {
  const favBtn = document.querySelector<HTMLButtonElement>("[data-fav-toggle]")
  const favList = document.querySelector<HTMLUListElement>("[data-home-favorites]")
  const favEmpty = document.querySelector<HTMLElement>("[data-home-favorites-empty]")
  const recentList = document.querySelector<HTMLUListElement>("[data-home-recent]")
  const recentEmpty = document.querySelector<HTMLElement>("[data-home-recent-empty]")

  let syncButton: (() => void) | null = null

  const refreshFavorites = () => {
    if (!favList || !favEmpty) return
    renderList(favList, favEmpty, readList(FAV_KEY), true, (path) => {
      writeList(
        FAV_KEY,
        readList(FAV_KEY).filter((x) => x.path !== path),
      )
      refreshFavorites()
      syncButton?.()
    })
  }

  // 1. Página de guia: registra em "Vistos recentemente" e liga o botão "Favoritar".
  if (favBtn) {
    const path = normalizePath(location.pathname)
    const title = favBtn.dataset.favTitle || document.title
    const label = favBtn.querySelector<HTMLElement>("[data-fav-label]")

    recordRecent(path, title)

    syncButton = () => {
      const saved = readList(FAV_KEY).some((x) => x.path === path)
      favBtn.setAttribute("aria-pressed", String(saved))
      favBtn.classList.toggle("is-active", saved)
      favBtn.title = saved ? "Remover dos favoritos" : "Fixar guia nos favoritos"
      if (label) label.textContent = saved ? "Favorito" : "Favoritar"
    }

    const onClick = () => {
      const list = readList(FAV_KEY)
      const exists = list.some((x) => x.path === path)
      const next = exists ? list.filter((x) => x.path !== path) : [{ path, title }, ...list]
      writeList(FAV_KEY, next)
      syncButton?.()
      refreshFavorites()
    }

    syncButton()
    favBtn.addEventListener("click", onClick)
    window.addCleanup(() => favBtn.removeEventListener("click", onClick))
  }

  // 2. Painel lateral: preenche "Meus favoritos" e "Vistos recentemente" em todas as páginas.
  refreshFavorites()
  renderList(recentList, recentEmpty, readList(RECENT_KEY), false)
})
