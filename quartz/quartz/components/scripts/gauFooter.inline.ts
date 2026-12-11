import { copyText } from "./util"

const REQUIRED_MSG: Record<string, string> = {
  outro: 'Em "Outro motivo", descreva o que está desatualizado.',
  melhoria: 'Em "Sugestão de melhoria", descreva o que pode melhorar neste tópico.',
  comentario: 'Em "Comentário geral", escreva seu comentário antes de enviar.',
}

document.addEventListener("nav", () => {
  const open = document.querySelector<HTMLButtonElement>("[data-report-open]")
  const dialog = document.querySelector<HTMLDialogElement>("[data-report-dialog]")
  if (!open || !dialog) return
  const form = dialog.querySelector<HTMLFormElement>("[data-report-form]")!
  const status = dialog.querySelector<HTMLElement>("[data-report-status]")!
  const reasons = [...form.querySelectorAll<HTMLButtonElement>("button[type=submit]")]
  const comment = form.elements.namedItem("comment") as HTMLTextAreaElement

  const onOpen = () => {
    form.reset()
    status.textContent = ""
    reasons.forEach((b) => (b.disabled = false))
    dialog.showModal()
  }
  const onCancel = () => dialog.close()

  const onSubmit = async (e: SubmitEvent) => {
    e.preventDefault()
    const reason = e.submitter?.getAttribute("value") ?? ""
    if (REQUIRED_MSG[reason] && !comment.value.trim()) {
      status.textContent = REQUIRED_MSG[reason]
      comment.focus()
      return
    }
    reasons.forEach((b) => (b.disabled = true))
    status.textContent = "Enviando…"
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          page_path: location.pathname,
          page_title: form.dataset.pageTitle,
          reason,
          comment: comment.value,
        }),
      })
      if (res.status === 401) {
        status.textContent = "Sua sessão expirou. Redirecionando para o login…"
        location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`
        return
      }
      if (!res.ok)
        throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`)
      const isContrib = reason === "melhoria" || reason === "comentario"
      status.textContent = isContrib
        ? "Obrigado! Sua contribuição foi enviada à equipe do GAU."
        : "Obrigado! O reporte foi enviado à equipe do GAU."
      setTimeout(() => dialog.close(), 1400)
    } catch (err) {
      status.textContent = `Não foi possível enviar: ${(err as Error).message}`
      reasons.forEach((b) => (b.disabled = false))
    }
  }

  open.addEventListener("click", onOpen)
  dialog.querySelector("[data-report-cancel]")!.addEventListener("click", onCancel)
  form.addEventListener("submit", onSubmit)
  window.addCleanup(() => {
    open.removeEventListener("click", onOpen)
    dialog.querySelector("[data-report-cancel]")?.removeEventListener("click", onCancel)
    form.removeEventListener("submit", onSubmit)
  })
})

// Copiar para chamado: o texto já vem pronto do build (data-ticket), sem notas internas.
document.addEventListener("nav", () => {
  const btn = document.querySelector<HTMLButtonElement>("[data-ticket-copy]")
  if (!btn) return
  const label = btn.textContent
  let timer: number | undefined
  const onClick = async () => {
    try {
      await copyText(btn.dataset.ticket ?? "")
      btn.textContent = "Copiado ✓"
    } catch {
      btn.textContent = "Não foi possível copiar"
    }
    clearTimeout(timer)
    timer = window.setTimeout(() => (btn.textContent = label), 2200)
  }
  btn.addEventListener("click", onClick)
  window.addCleanup(() => {
    clearTimeout(timer)
    btn.removeEventListener("click", onClick)
  })
})
