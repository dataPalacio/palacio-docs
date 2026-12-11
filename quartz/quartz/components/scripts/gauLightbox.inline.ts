document.addEventListener("nav", () => {
  const dialog = document.querySelector<HTMLDialogElement>("[data-lightbox]")
  if (!dialog) return
  // Imagem dentro de link já tem outra ação: não sequestrar o clique.
  const images = [...document.querySelectorAll<HTMLImageElement>("article img")].filter(
    (img) => !img.closest("a"),
  )
  if (images.length === 0) return

  const view = dialog.querySelector<HTMLImageElement>("[data-lightbox-img]")!
  const caption = dialog.querySelector<HTMLElement>("[data-lightbox-caption]")!
  const count = dialog.querySelector<HTMLElement>("[data-lightbox-count]")!
  const prev = dialog.querySelector<HTMLButtonElement>("[data-lightbox-prev]")!
  const next = dialog.querySelector<HTMLButtonElement>("[data-lightbox-next]")!
  let index = 0

  const show = (i: number) => {
    index = (i + images.length) % images.length
    const img = images[index]
    view.src = img.currentSrc || img.src
    view.alt = img.alt
    caption.textContent = img.alt
    count.textContent = images.length > 1 ? `${index + 1} / ${images.length}` : ""
    prev.hidden = next.hidden = images.length < 2
  }
  const open = (i: number) => {
    show(i)
    if (!dialog.open) dialog.showModal()
  }

  const onDialogClick = (e: MouseEvent) => {
    // Clique no fundo escuro (o próprio <dialog>) fecha; na imagem e nos botões, não.
    if (e.target === dialog) dialog.close()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") show(index - 1)
    else if (e.key === "ArrowRight") show(index + 1)
  }
  const onPrev = () => show(index - 1)
  const onNext = () => show(index + 1)
  const onClose = () => dialog.close()
  const closeBtn = dialog.querySelector("[data-lightbox-close]")!

  dialog.addEventListener("click", onDialogClick)
  dialog.addEventListener("keydown", onKey)
  prev.addEventListener("click", onPrev)
  next.addEventListener("click", onNext)
  closeBtn.addEventListener("click", onClose)

  images.forEach((img, i) => {
    const onOpen = () => open(i)
    const onImgKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        open(i)
      }
    }
    img.classList.add("gau-zoomable")
    img.tabIndex = 0
    img.setAttribute("role", "button")
    img.setAttribute("aria-label", `Ampliar imagem${img.alt ? `: ${img.alt}` : ""}`)
    img.addEventListener("click", onOpen)
    img.addEventListener("keydown", onImgKey)
    window.addCleanup(() => {
      img.removeEventListener("click", onOpen)
      img.removeEventListener("keydown", onImgKey)
    })
  })

  window.addCleanup(() => {
    dialog.removeEventListener("click", onDialogClick)
    dialog.removeEventListener("keydown", onKey)
    prev.removeEventListener("click", onPrev)
    next.removeEventListener("click", onNext)
    closeBtn.removeEventListener("click", onClose)
    if (dialog.open) dialog.close()
  })
})
