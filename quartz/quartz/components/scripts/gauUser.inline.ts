type Me = { username: string; full_name: string; role: "admin" | "user" }

// Uma chamada por carregamento completo; as navegações SPA reaproveitam o resultado.
const me: Promise<Me | null> = fetch("/api/auth/me", { credentials: "same-origin" })
  .then((res) => (res.ok ? (res.json() as Promise<Me>) : null))
  .catch(() => null)

document.addEventListener("nav", async () => {
  const user = await me
  const block = document.querySelector<HTMLElement>("[data-gau-user]")
  if (!user || !block) return
  block.querySelector("[data-gau-user-name]")!.textContent = user.full_name
  const words = user.full_name.trim().split(/\s+/)
  block.querySelector("[data-gau-user-initials]")!.textContent = (
    words[0][0] + (words.length > 1 ? words[words.length - 1][0] : "")
  ).toUpperCase()
  block.querySelector("[data-gau-user-badge]")!.textContent = user.role === "admin" ? "ADMIN" : "N1"
  block.querySelector<HTMLElement>("[data-gau-admin-link]")!.hidden = user.role !== "admin"
  block.hidden = false
})
