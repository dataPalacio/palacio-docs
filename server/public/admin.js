// Painel Admin: JS puro, sem build. Todo conteúdo vindo do banco entra via textContent (nunca innerHTML).
import { parseFrontmatterClient, renderPortalPreview, slugifyClient } from "/_assets/markdown-preview.js"

const $ = (sel) => document.querySelector(sel)

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v)
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v)
  }
  el.append(...children.filter((c) => c != null && c !== false))
  return el
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (res.status === 401) location.href = `/login?next=${encodeURIComponent("/admin")}`
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text()
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`)
  return data
}

// SQLite grava CURRENT_TIMESTAMP em UTC sem fuso.
const formatDate = (s) =>
  new Date(`${s.replace(" ", "T")}Z`).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })

const badge = (text, tone) => h("span", { class: `badge badge-${tone}` }, text)
// Flex num <div> interno: display:flex direto no <td> quebra o alinhamento da tabela.
const actions = (...children) => h("td", {}, h("div", { class: "actions" }, ...children))

/* ───── Abas ───── */

const tabs = [...document.querySelectorAll('[role="tab"]')]
function selectTab(tab) {
  for (const t of tabs) {
    const selected = t === tab
    t.setAttribute("aria-selected", String(selected))
    t.tabIndex = selected ? 0 : -1
    document.getElementById(t.getAttribute("aria-controls")).hidden = !selected
  }
  $(".shell").classList.toggle("is-wide", tab.id === "tab-import")
  history.replaceState(null, "", `#${tab.id.replace("tab-", "")}`)
}
tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => selectTab(tab))
  tab.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!step) return
    const next = tabs[(i + step + tabs.length) % tabs.length]
    next.focus()
    selectTab(next)
  })
})
selectTab(tabs.find((t) => t.id === `tab-${location.hash.slice(1)}`) ?? tabs[0])

/* ───── Publicação & Versões ───── */

const STATUS = { success: ["Publicada", "neutral"], failed: ["Falhou", "error"], rolled_back: ["Revertida", "neutral"] }
const publishBtn = $("[data-publish]")
const publishFeedback = $("[data-publish-feedback]")

function setBuilding(building, label = "Publicando…") {
  publishBtn.disabled = building
  publishBtn.classList.toggle("is-loading", building)
  publishBtn.textContent = building ? label : "Publicar atualização"
  document.querySelectorAll("[data-rollback]").forEach((b) => (b.disabled = building))
}

async function loadDeployments() {
  const { building, deployments } = await api("/api/admin/deployments")
  const live = deployments.find((d) => d.status === "success")
  $("[data-current]").replaceChildren(
    live
      ? h("span", {}, h("strong", {}, `#${live.id}`), ` · ${formatDate(live.created_at)} · ${live.triggered_by} · `, h("code", {}, live.git_commit.slice(0, 8)))
      : "Nenhuma publicação ainda. O portal mostra o build gerado na instalação.",
  )
  $("[data-deployments]").replaceChildren(
    ...(deployments.length
      ? deployments.map((d) =>
          h(
            "tr",
            {},
            h("td", { class: "num" }, `#${d.id}`),
            h("td", { class: "num" }, formatDate(d.created_at)),
            h("td", {}, d.triggered_by),
            h("td", {}, d.summary),
            h("td", {}, h("code", { title: d.git_commit }, d.git_commit.slice(0, 8))),
            h("td", {}, d.id === live?.id ? badge("No ar", "success") : badge(...STATUS[d.status])),
            actions(
              h("a", { class: "link", href: `/api/admin/deployments/${d.id}/log`, target: "_blank", rel: "noopener" }, "Log"),
              d.status !== "failed" && d.id !== live?.id
                ? h("button", { class: "btn-tertiary btn-sm", type: "button", "data-rollback": true, disabled: building, onclick: () => rollback(d) }, "Reverter")
                : null,
            ),
          ),
        )
      : [h("tr", {}, h("td", { colspan: 7, class: "empty" }, "Nenhuma publicação registrada."))]),
  )
  setBuilding(building)
}

async function runPublish(request, label) {
  setBuilding(true, label)
  publishFeedback.textContent = "Gerando snapshot e compilando os dois builds. Isso leva alguns segundos…"
  publishFeedback.dataset.tone = ""
  try {
    const d = await request()
    publishFeedback.textContent = `Publicação #${d.id} no ar (commit ${d.git_commit.slice(0, 8)}).`
    publishFeedback.dataset.tone = "success"
  } catch (err) {
    publishFeedback.textContent = err.message
    publishFeedback.dataset.tone = "error"
  } finally {
    await loadDeployments()
  }
}

/* Prévia: a publicação só sai depois de o Admin ver o que muda. */
const previewDialog = $("[data-preview-dialog]")
const AREAS = { "00_Rascunhos": "Rascunhos", "01_Oficial": "Oficial (N1)", "02_Restrito_Admin": "Restrito Admin", _anexos: "Anexos" }
const area = (path) => AREAS[path.split("/")[0]] ?? path.split("/")[0]
const CHANGE = { A: ["Novo", "success"], M: ["Alterado", "neutral"], D: ["Removido", "error"], R: ["Movido", "warning"] }

function changeItem(c) {
  const moved = c.status === "R" && area(c.from) !== area(c.path)
  const [label, tone] = CHANGE[c.status] ?? [c.status, "neutral"]
  return h(
    "li",
    { class: moved ? "is-area" : false },
    badge(label, tone),
    h("span", {}, c.from ? h("code", {}, c.from) : null, c.from ? " → " : null, h("code", {}, c.path), moved ? ` (de ${area(c.from)} para ${area(c.path)})` : null),
  )
}

publishBtn.addEventListener("click", async () => {
  setBuilding(true, "Verificando mudanças…")
  publishFeedback.textContent = ""
  try {
    const { changes, audit } = await api("/api/admin/publish/preview")
    const isAreaMove = (c) => c.status === "R" && area(c.from) !== area(c.path)
    const sorted = [...changes].sort((a, b) => isAreaMove(b) - isAreaMove(a))
    $("[data-preview-summary]").textContent = changes.length
      ? `${changes.length} arquivo(s) mudam em relação à versão no ar. Mudanças de área aparecem primeiro.`
      : "Nada mudou no vault desde a versão no ar. Publicar mesmo assim só recompila o portal."
    $("[data-preview-list]").replaceChildren(...sorted.map(changeItem))

    const auditBox = $("[data-preview-audit]")
    const confirmBtn = $("[data-preview-confirm]")
    const hasBlocking = (audit?.officialBlockingCount ?? 0) > 0
    const hasWarnings = (audit?.warningCount ?? 0) > 0 || (audit?.blockingCount ?? 0) > 0
    if (hasWarnings) {
      auditBox.hidden = false
      auditBox.classList.toggle("has-blocking", hasBlocking)
      const items = []
      for (const f of audit.files ?? []) {
        for (const b of f.blocking) {
          const isOficial = f.area === "01_Oficial"
          items.push(h("li", { class: isOficial ? "is-blocking" : "is-warning" }, `${f.path}: ${b}`))
        }
        for (const w of f.warnings.slice(0, 3)) {
          items.push(h("li", { class: "is-warning" }, `${f.path}: ${w}`))
        }
      }
      auditBox.replaceChildren(
        h(
          "strong",
          {},
          hasBlocking
            ? `Publicação bloqueada: ${audit.officialBlockingCount} erro(s) grave(s) em documento(s) oficial(is). Corrija antes de publicar.`
            : `Conferência automática: ${audit.warningCount} aviso(s) encontrado(s) (não impedem a publicação).`,
        ),
        items.length ? h("ul", { class: "audit-list" }, ...items.slice(0, 12)) : null,
      )
    } else {
      auditBox.hidden = true
      auditBox.replaceChildren()
    }

    confirmBtn.disabled = hasBlocking
    confirmBtn.textContent = hasBlocking ? "Corrija erros graves" : changes.length ? "Publicar" : "Publicar mesmo assim"
    setBuilding(false)
    previewDialog.showModal()
  } catch (err) {
    setBuilding(false)
    publishFeedback.textContent = err.message
    publishFeedback.dataset.tone = "error"
  }
})
$("[data-preview-cancel]").addEventListener("click", () => previewDialog.close())
$("[data-preview-confirm]").addEventListener("click", () => {
  previewDialog.close()
  runPublish(() => api("/api/admin/publish", { method: "POST", body: {} }), "Publicando…")
})

function rollback(d) {
  const msg = `Reverter o portal para a publicação #${d.id} (${formatDate(d.created_at)})?\n\nO estado atual do vault é salvo antes no histórico, nada é perdido.`
  if (!confirm(msg)) return
  runPublish(() => api(`/api/admin/rollback/${d.id}`, { method: "POST", body: {} }), "Revertendo…")
}

async function loadStale() {
  const guides = await api("/api/admin/stale")
  $("[data-stale]").replaceChildren(
    ...(guides.length
      ? guides.map((g) =>
          h(
            "tr",
            {},
            h("td", {}, h("a", { class: "link", href: g.url, target: "_blank", rel: "noopener" }, g.title), h("span", { class: "cell-note" }, g.path)),
            h("td", {}, g.responsavel ?? "—"),
            h("td", { class: "num" }, g.ultima_revisao ? g.ultima_revisao.split("-").reverse().join("/") : badge("Sem data", "warning")),
          ),
        )
      : [h("tr", {}, h("td", { colspan: 3, class: "empty" }, "Nenhum guia com revisão vencida."))]),
  )
}

/* ───── Fila de Reportes & Sugestões ───── */

const REASON_LABELS = {
  passo: "Um passo mudou",
  tela: "A tela está diferente",
  link: "Link ou arquivo quebrado",
  outro: "Outro motivo",
  melhoria: "Sugestão de melhoria",
  comentario: "Comentário sobre o tópico",
}
const isSuggestion = (r) => r.reason === "melhoria" || r.reason === "comentario"
let allReports = []

const filterType = $("[data-filter-type]")
const filterStatus = $("[data-filter-status]")

function renderReportsTable() {
  const type = filterType.value
  const status = filterStatus.value
  const filtered = allReports.filter((r) => {
    if (type === "update" && isSuggestion(r)) return false
    if (type === "suggestion" && !isSuggestion(r)) return false
    if (status !== "all" && r.status !== status) return false
    return true
  })

  $("[data-reports]").replaceChildren(
    ...(filtered.length
      ? filtered.map((r) => {
          const typeBadge =
            r.reason === "melhoria"
              ? badge("Sugestão", "info")
              : r.reason === "comentario"
                ? badge("Comentário", "info")
                : badge("Desatualização", "warning")
          return h(
            "tr",
            { class: r.status === "resolved" ? "is-muted" : "" },
            h(
              "td",
              {},
              h("a", { class: "link", href: r.page_path, target: "_blank", rel: "noopener" }, r.page_title),
              h("span", { class: "cell-note" }, r.page_path),
              r.status === "open" && r.page_open > 1 ? h("span", { class: "cell-note" }, `${r.page_open} item(ns) em aberto nesta página`) : null,
            ),
            h(
              "td",
              { class: "comment" },
              h("div", { class: "report-head" }, typeBadge, r.reason && !isSuggestion(r) ? h("strong", {}, REASON_LABELS[r.reason] ?? r.reason) : null),
              r.comment ? h("p", { class: "report-body" }, r.comment) : null,
            ),
            h("td", {}, r.reported_by),
            h("td", { class: "num" }, formatDate(r.created_at)),
            h("td", {}, r.status === "open" ? badge("Aberto", "warning") : badge("Resolvido", "success")),
            actions(
              r.status === "open"
                ? h("button", { class: "btn-tertiary btn-sm", type: "button", onclick: () => resolveReport(r.id) }, "Marcar resolvido")
                : null,
            ),
          )
        })
      : [h("tr", {}, h("td", { colspan: 6, class: "empty" }, allReports.length ? "Nenhum item corresponde ao filtro selecionado." : "Nenhum reporte ou sugestão. A base está em dia."))]),
  )
}

filterType.addEventListener("change", renderReportsTable)
filterStatus.addEventListener("change", renderReportsTable)

async function loadReports() {
  const [reports, sum] = await Promise.all([api("/api/admin/reports"), api("/api/admin/reports/summary")])
  allReports = reports
  const days = sum.avg_days
  const breakdown =
    sum.open > 0
      ? ` (${sum.open_updates ?? 0} desatualização(ões) · ${sum.open_suggestions ?? 0} sugestão(ões)/comentário(s))`
      : ""
  $("[data-reports-summary]").textContent =
    `${sum.open} aberto(s)${breakdown} · ${sum.resolved} resolvido(s)` +
    (days == null ? "" : ` · tempo médio até a resolução: ${days < 1 ? "menos de 1 dia" : `${days.toFixed(1).replace(".", ",")} dia(s)`}`)
  const open = reports.filter((r) => r.status === "open").length
  $("[data-open-reports]").textContent = open ? String(open) : ""
  renderReportsTable()
}

async function resolveReport(id) {
  try {
    await api(`/api/admin/reports/${id}`, { method: "PATCH", body: { status: "resolved" } })
  } finally {
    await loadReports()
  }
}

/* ───── Usuários ───── */

const userFeedback = $("[data-user-feedback]")

async function loadUsers() {
  const users = await api("/api/admin/users")
  $("[data-users]").replaceChildren(
    ...users.map((u) =>
      h(
        "tr",
        { class: u.active ? "" : "is-muted" },
        h("td", {}, h("code", {}, u.username)),
        h("td", {}, u.full_name),
        h("td", {}, badge(u.role === "admin" ? "Admin" : "N1", u.role === "admin" ? "gold" : "neutral")),
        h("td", {}, u.active ? badge("Ativo", "success") : badge("Inativo", "neutral")),
        actions(
          h("button", { class: "btn-tertiary btn-sm", type: "button", onclick: () => openPassword(u) }, "Redefinir senha"),
          h("button", { class: "btn-tertiary btn-sm", type: "button", onclick: () => toggleUser(u) }, u.active ? "Desativar" : "Ativar"),
        ),
      ),
    ),
  )
}

async function toggleUser(u) {
  try {
    await api(`/api/admin/users/${u.id}`, { method: "PATCH", body: { active: !u.active } })
    userFeedback.textContent = ""
  } catch (err) {
    userFeedback.textContent = err.message
    userFeedback.dataset.tone = "error"
  }
  await loadUsers()
}

$("[data-user-form]").addEventListener("submit", async (e) => {
  e.preventDefault()
  const form = e.currentTarget
  const body = Object.fromEntries(new FormData(form))
  try {
    await api("/api/admin/users", { method: "POST", body })
    form.reset()
    userFeedback.textContent = `Usuário ${body.username.toLowerCase()} criado.`
    userFeedback.dataset.tone = "success"
    await loadUsers()
  } catch (err) {
    userFeedback.textContent = err.message
    userFeedback.dataset.tone = "error"
  }
})

const pwDialog = $("[data-password-dialog]")
const pwForm = $("[data-password-form]")
let pwUser = null

function openPassword(u) {
  pwUser = u
  pwForm.reset()
  $("[data-password-feedback]").textContent = ""
  $("[data-password-user]").textContent = `${u.full_name} (${u.username})`
  pwDialog.showModal()
}
$("[data-password-cancel]").addEventListener("click", () => pwDialog.close())
pwForm.addEventListener("submit", async (e) => {
  e.preventDefault()
  try {
    await api(`/api/admin/users/${pwUser.id}`, { method: "PATCH", body: { password: pwForm.password.value } })
    pwDialog.close()
    userFeedback.textContent = `Senha de ${pwUser.username} redefinida.`
    userFeedback.dataset.tone = "success"
  } catch (err) {
    $("[data-password-feedback]").textContent = err.message
  }
})

/* ───── Importar para Rascunho (2 colunas + prévia visual + gestão de rascunhos) ───── */

const importForm = $("[data-import-form]")
const importFeedback = $("[data-import-feedback]")
const importFilesInput = $("[data-import-files]")
const importDropzone = $("[data-import-dropzone]")
const importOverwriteWrap = $("[data-import-overwrite-wrap]")
const importAuditCard = $("[data-import-audit-card]")
const suggestSlugBtn = $("[data-import-suggest-slug]")

let uploadedImages = [] // [{ name, dataBase64, alt }]
let uploadedFilename = ""
let slugEditedManually = false
let catalogCache = { tags: [], guides: [], shelves: [], drafts: [], templates: [], aiEnabled: false }
let lastSuggestedSlug = ""
let currentUserFullName = ""

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(new Error(`Falha ao ler ${file.name}`))
    reader.readAsDataURL(file)
  })
}

/* Alternância entre Visualização formatada / Editar Markdown / YAML final */
const viewTabs = [...document.querySelectorAll("[data-view-mode]")]
function selectViewMode(mode) {
  for (const btn of viewTabs) {
    const active = btn.dataset.viewMode === mode
    btn.setAttribute("aria-selected", String(active))
  }
  document.querySelectorAll("[data-pane]").forEach((p) => {
    p.hidden = p.dataset.pane !== mode
  })
}
viewTabs.forEach((btn) => btn.addEventListener("click", () => selectViewMode(btn.dataset.viewMode)))

function updateVisualPreview() {
  const imageMap = new Map()
  for (const img of uploadedImages) {
    imageMap.set(img.name.toLowerCase(), img.dataBase64)
  }
  const selectedSlugs = new Set([...importForm.querySelectorAll('input[name="related"]:checked')].map((el) => el.value))
  const relatedTitles = catalogCache.guides.filter((g) => selectedSlugs.has(g.slug)).map((g) => g.title)
  const tags = importForm.tags.value
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)

  const slug = slugifyClient(importForm.slug.value || importForm.title.value || uploadedFilename) || "novo-guia"
  $("[data-import-target-path]").textContent = `00_Rascunhos/${slug}.md`

  const article = renderPortalPreview({
    title: importForm.title.value.trim(),
    description: importForm.description.value.trim(),
    tags,
    nivel: importForm.nivel.value,
    responsavel: importForm.responsavel.value.trim(),
    markdown: importForm.markdown.value,
    relatedTitles,
    imageMap,
  })
  $("[data-import-visual-preview]").replaceChildren(article)
}

function renderThumbs() {
  const hint = $("[data-import-images-hint]")
  hint.textContent = uploadedImages.length
    ? `${uploadedImages.length} imagem(ns) pronta(s)`
    : "Nenhuma selecionada (base64 sai automático)"

  $("[data-import-thumbs]").replaceChildren(
    ...uploadedImages.map((img, idx) =>
      h(
        "div",
        { class: "thumb-item" },
        h("img", { src: img.dataBase64, alt: img.alt || img.name, class: "thumb-img" }),
        h(
          "div",
          { class: "thumb-meta" },
          h("span", { class: "thumb-name", title: img.name }, img.name),
          h("input", {
            class: "input input-sm",
            type: "text",
            placeholder: "Descrição da imagem (alt)…",
            value: img.alt ?? "",
            oninput: (e) => {
              uploadedImages[idx].alt = e.target.value
              updateVisualPreview()
            },
          }),
        ),
        h(
          "button",
          {
            type: "button",
            class: "btn-tertiary btn-sm",
            title: "Remover imagem",
            onclick: () => {
              uploadedImages.splice(idx, 1)
              renderThumbs()
              updateVisualPreview()
            },
          },
          "×",
        ),
      ),
    ),
  )
}

function hydrateFormFromMarkdown(text, fallbackFilename = "") {
  const parsed = parseFrontmatterClient(text)
  const h1 = parsed.body.match(/^\s*#\s+(.+?)\s*$/m)?.[1]?.trim() ?? ""
  const fallbackTitle = fallbackFilename.replace(/\.(md|markdown)$/i, "").replace(/[-_]+/g, " ").trim()

  importForm.markdown.value = text
  importForm.title.value = parsed.title || h1 || fallbackTitle
  importForm.description.value = parsed.description || ""
  importForm.tags.value = parsed.tags.length ? parsed.tags.join(", ") : ""
  importForm.nivel.value = parsed.nivel === "Admin" ? "Admin" : "N1"
  importForm.responsavel.value = parsed.responsavel || currentUserFullName || ""

  const baseSlug = slugifyClient(fallbackFilename || importForm.title.value)
  importForm.slug.value = baseSlug
  slugEditedManually = false
  updateVisualPreview()
}

async function handleIncomingFiles(fileList) {
  const files = [...(fileList ?? [])]
  let loadedMd = false
  for (const file of files) {
    if (/\.(md|markdown)$/i.test(file.name) || file.type.startsWith("text/")) {
      uploadedFilename = file.name
      const text = await file.text()
      hydrateFormFromMarkdown(text, file.name)
      loadedMd = true
    } else if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
      const dataBase64 = await fileToBase64(file)
      const existsIdx = uploadedImages.findIndex((i) => i.name.toLowerCase() === file.name.toLowerCase())
      const entry = { name: file.name, dataBase64, alt: file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") }
      if (existsIdx >= 0) uploadedImages[existsIdx] = entry
      else uploadedImages.push(entry)
    }
  }
  renderThumbs()
  updateVisualPreview()
  if (loadedMd) {
    selectViewMode("preview")
    await runServerPreview()
  }
}

importFilesInput.addEventListener("change", () => handleIncomingFiles(importFilesInput.files))

importDropzone.addEventListener("dragover", (e) => {
  e.preventDefault()
  importDropzone.classList.add("is-dragover")
})
importDropzone.addEventListener("dragleave", () => importDropzone.classList.remove("is-dragover"))
importDropzone.addEventListener("drop", async (e) => {
  e.preventDefault()
  importDropzone.classList.remove("is-dragover")
  await handleIncomingFiles(e.dataTransfer?.files)
})

// Colar print diretamente no editor com Ctrl+V
importForm.markdown.addEventListener("paste", async (e) => {
  const items = [...(e.clipboardData?.items ?? [])]
  const imgItem = items.find((it) => it.type.startsWith("image/"))
  if (!imgItem) return
  e.preventDefault()
  const blob = imgItem.getAsFile()
  if (!blob) return
  const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg")
  const name = `print-${uploadedImages.length + 1}.${ext}`
  const dataBase64 = await fileToBase64(blob)
  uploadedImages.push({ name, dataBase64, alt: `Captura de tela ${uploadedImages.length + 1}` })
  const ta = importForm.markdown
  const snippet = `\n![Captura de tela ${uploadedImages.length}](${name})\n`
  const start = ta.selectionStart ?? ta.value.length
  ta.value = ta.value.slice(0, start) + snippet + ta.value.slice(ta.selectionEnd ?? start)
  renderThumbs()
  updateVisualPreview()
})

importForm.title.addEventListener("input", () => {
  if (!slugEditedManually) importForm.slug.value = slugifyClient(importForm.title.value)
  updateVisualPreview()
})
importForm.slug.addEventListener("input", () => {
  slugEditedManually = true
  updateVisualPreview()
})
for (const field of [importForm.description, importForm.tags, importForm.responsavel, importForm.nivel, importForm.markdown]) {
  field.addEventListener("input", updateVisualPreview)
  field.addEventListener("change", updateVisualPreview)
}

suggestSlugBtn.addEventListener("click", () => {
  if (!lastSuggestedSlug) return
  importForm.slug.value = lastSuggestedSlug
  slugEditedManually = true
  suggestSlugBtn.hidden = true
  updateVisualPreview()
  runServerPreview()
})

function appendTagChip(tag) {
  const atuais = importForm.tags.value
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
  if (!atuais.includes(tag)) {
    atuais.push(tag)
    importForm.tags.value = atuais.join(", ")
    updateVisualPreview()
  }
}

$("[data-import-related-filter]").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase()
  $("[data-import-related-list]")
    .querySelectorAll(".related-item")
    .forEach((el) => {
      el.hidden = Boolean(q) && !el.dataset.search.includes(q)
    })
})

function renderDraftsList(drafts) {
  $("[data-drafts-list]").replaceChildren(
    ...(drafts.length
      ? drafts.map((d) =>
          h(
            "tr",
            {},
            h("td", {}, h("strong", {}, d.title), h("span", { class: "cell-note" }, d.path)),
            h("td", {}, badge(d.nivel === "Admin" ? "Admin" : "N1", d.nivel === "Admin" ? "warning" : "neutral")),
            h("td", {}, d.responsavel || "—"),
            h("td", { class: "num" }, d.ultima_revisao ? d.ultima_revisao.split("-").reverse().join("/") : "—"),
            actions(
              h("button", { class: "btn-tertiary btn-sm", type: "button", onclick: () => editDraft(d.slug) }, "Editar"),
              h("button", { class: "btn-primary btn-sm", type: "button", onclick: () => openPromote(d) }, "Promover"),
              h("button", { class: "btn-tertiary btn-sm", type: "button", onclick: () => removeDraft(d) }, "Excluir"),
            ),
          ),
        )
      : [h("tr", {}, h("td", { colspan: 5, class: "empty" }, "Nenhum rascunho em 00_Rascunhos/ no momento."))]),
  )
}

async function editDraft(slug) {
  try {
    const data = await api(`/api/admin/drafts/${encodeURIComponent(slug)}`)
    uploadedFilename = `${data.slug}.md`
    hydrateFormFromMarkdown(data.markdown, uploadedFilename)
    importForm.slug.value = data.slug
    slugEditedManually = true
    $("[data-import-overwrite]").checked = true
    importOverwriteWrap.hidden = false
    selectViewMode("preview")
    window.scrollTo({ top: 0, behavior: "smooth" })
    await runServerPreview()
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  }
}

async function removeDraft(d) {
  if (!confirm(`Excluir o rascunho "${d.title}" (${d.path})? Esta ação remove o arquivo de 00_Rascunhos/.`)) return
  try {
    await api(`/api/admin/drafts/${encodeURIComponent(d.slug)}`, { method: "DELETE", body: {} })
    importFeedback.textContent = `Rascunho ${d.path} excluído.`
    importFeedback.dataset.tone = "success"
    await loadImportCatalog()
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  }
}

const promoteDialog = $("[data-promote-dialog]")
const promoteForm = $("[data-promote-form]")
let promoteTarget = null

function openPromote(d) {
  promoteTarget = d
  $("[data-promote-draft-label]").textContent = `${d.title} (${d.path})`
  $("[data-promote-feedback]").textContent = ""
  const select = $("[data-promote-select]")
  select.replaceChildren(...catalogCache.shelves.map((s) => h("option", { value: s.id }, s.label)))
  if (d.nivel === "Admin") select.value = "02_Restrito_Admin"
  promoteDialog.showModal()
}
$("[data-promote-cancel]").addEventListener("click", () => promoteDialog.close())
promoteForm.addEventListener("submit", async (e) => {
  e.preventDefault()
  const fb = $("[data-promote-feedback]")
  fb.textContent = "Validando e movendo rascunho…"
  try {
    const res = await api(`/api/admin/drafts/${encodeURIComponent(promoteTarget.slug)}/promote`, {
      method: "POST",
      body: { destination: promoteForm.destination.value },
    })
    promoteDialog.close()
    importFeedback.textContent = `Rascunho promovido para ${res.to}. Agora clique em "Publicar atualização" na aba Publicação & Versões.`
    importFeedback.dataset.tone = "success"
    await loadImportCatalog()
  } catch (err) {
    fb.textContent = err.message
    fb.dataset.tone = "error"
  }
})

async function loadImportCatalog() {
  const [cat, me] = await Promise.all([api("/api/admin/import/catalog"), api("/api/auth/me")])
  catalogCache = cat
  currentUserFullName = me?.full_name ?? ""
  $("[data-import-ai-btn]").hidden = !cat.aiEnabled
  if (!importForm.responsavel.value.trim() && currentUserFullName) {
    importForm.responsavel.value = currentUserFullName
  }

  $("[data-import-templates]").replaceChildren(
    ...(cat.templates ?? []).map((tpl) =>
      h(
        "button",
        {
          type: "button",
          class: "btn-tertiary btn-sm",
          onclick: () => {
            uploadedFilename = ""
            hydrateFormFromMarkdown(tpl.markdown, "")
            selectViewMode("edit")
          },
        },
        tpl.label,
      ),
    ),
  )

  $("[data-import-tag-chips]").replaceChildren(
    ...(cat.tags.length
      ? cat.tags.map((tag) =>
          h("button", { type: "button", class: "chip-btn", onclick: () => appendTagChip(tag) }, `+ ${tag}`),
        )
      : [h("span", { class: "field-hint" }, "Nenhuma tag cadastrada ainda.")]),
  )

  $("[data-import-related-list]").replaceChildren(
    ...(cat.guides.length
      ? cat.guides.map((g) =>
          h(
            "label",
            { class: "related-item", "data-search": `${g.title} ${g.shelf} ${g.tags.join(" ")}`.toLowerCase() },
            h("input", { type: "checkbox", name: "related", value: g.slug, onchange: updateVisualPreview }),
            h("span", {}, g.title),
          ),
        )
      : [h("span", { class: "field-hint" }, "Nenhum guia oficial encontrado ainda.")]),
  )

  renderDraftsList(cat.drafts ?? [])
  updateVisualPreview()
}

async function loadImportsHistory() {
  const rows = await api("/api/admin/imports")
  $("[data-imports-history]").replaceChildren(
    ...(rows.length
      ? rows.map((r) =>
          h(
            "tr",
            {},
            h("td", { class: "num" }, formatDate(r.created_at)),
            h("td", {}, h("code", {}, r.target_path)),
            h("td", {}, r.imported_by),
            h("td", { class: "num" }, String(r.images_count)),
            h("td", { class: "num" }, String(r.warnings_count)),
            h("td", {}, r.status === "success" ? badge("Rascunho salvo", "success") : badge("Falhou", "error")),
          ),
        )
      : [h("tr", {}, h("td", { colspan: 6, class: "empty" }, "Nenhuma importação registrada ainda."))]),
  )
}

function collectImportPayload() {
  const related = [...importForm.querySelectorAll('input[name="related"]:checked')].map((el) => el.value)
  return {
    markdown: importForm.markdown.value,
    filename: uploadedFilename,
    slug: importForm.slug.value.trim(),
    title: importForm.title.value,
    description: importForm.description.value,
    tags: importForm.tags.value,
    nivel: importForm.nivel.value,
    responsavel: importForm.responsavel.value,
    related,
    images: uploadedImages,
    overwriteDraft: $("[data-import-overwrite]").checked,
  }
}

function renderImportPreview(data) {
  importAuditCard.hidden = false
  $("[data-import-target-path]").textContent = data.targetPath
  $("[data-import-preview-md]").textContent = data.markdown

  $("[data-import-changes]").replaceChildren(
    ...(data.changes.length ? data.changes.map((c) => h("li", {}, `✓ ${c}`)) : []),
  )

  const alerts = []
  if (data.collision?.exists) {
    lastSuggestedSlug = data.suggestedSlug
    suggestSlugBtn.hidden = false
    suggestSlugBtn.textContent = `Usar ${data.suggestedSlug}`
    alerts.push(
      h(
        "li",
        { class: "is-blocking" },
        data.collision.canOverwrite
          ? `Já existe rascunho em ${data.collision.path}. Marque "Substituir" ou clique em "Usar ${data.suggestedSlug}".`
          : `Já existe documento em ${data.collision.path}. Clique em "Usar ${data.suggestedSlug}" para salvar uma versão em rascunho.`,
      ),
    )
  } else {
    lastSuggestedSlug = ""
    suggestSlugBtn.hidden = true
  }

  for (const b of data.validation.blocking) alerts.push(h("li", { class: "is-blocking" }, b))
  for (const w of data.validation.warnings) alerts.push(h("li", { class: "is-warning" }, w))
  if (alerts.length === 0) alerts.push(h("li", {}, "Nenhum erro ou aviso encontrado. Pronto para salvar em Rascunhos."))
  $("[data-import-alerts]").replaceChildren(...alerts)

  importOverwriteWrap.hidden = !(data.collision?.exists && data.collision?.canOverwrite)
}

async function runServerPreview() {
  if (!importForm.markdown.value.trim()) return
  importFeedback.textContent = "Conferindo documento…"
  importFeedback.dataset.tone = ""
  try {
    const data = await api("/api/admin/import/preview", { method: "POST", body: collectImportPayload() })
    renderImportPreview(data)
    importFeedback.textContent = "Conferência atualizada."
    importFeedback.dataset.tone = "success"
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  }
}

$("[data-import-ai-btn]").addEventListener("click", async () => {
  const payload = collectImportPayload()
  let allowRestricted = false
  if (payload.nivel === "Admin") {
    const ok = confirm(
      "Este guia está marcado como Restrito Admin.\n\nO texto (sem imagens) será enviado para a API externa do OpenRouter para revisão. Deseja continuar?",
    )
    if (!ok) return
    allowRestricted = true
  }
  const aiBtn = $("[data-import-ai-btn]")
  aiBtn.disabled = true
  importFeedback.textContent = "Revisando e adaptando conteúdo com IA…"
  importFeedback.dataset.tone = ""
  try {
    const adapted = await api("/api/admin/import/ai-adapt", {
      method: "POST",
      body: { markdown: payload.markdown, title: payload.title, nivel: payload.nivel, allowRestricted },
    })
    if (adapted.title) importForm.title.value = adapted.title
    if (adapted.description) importForm.description.value = adapted.description
    if (adapted.tags?.length) importForm.tags.value = adapted.tags.join(", ")
    if (adapted.markdown) importForm.markdown.value = adapted.markdown
    const suggested = new Set(adapted.related ?? [])
    importForm.querySelectorAll('input[name="related"]').forEach((el) => {
      if (suggested.has(el.value)) el.checked = true
    })
    updateVisualPreview()
    await runServerPreview()
    importFeedback.textContent = `Adaptação com IA (${adapted.model}) concluída. Revise antes de salvar em Rascunhos.`
    importFeedback.dataset.tone = "success"
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  } finally {
    aiBtn.disabled = false
  }
})

$("[data-import-preview-btn]").addEventListener("click", runServerPreview)

function resetImportForm() {
  importForm.markdown.value = ""
  importForm.title.value = ""
  importForm.slug.value = ""
  importForm.description.value = ""
  importForm.tags.value = ""
  importForm.nivel.value = "N1"
  importForm.responsavel.value = currentUserFullName
  importForm.querySelectorAll('input[name="related"]').forEach((el) => (el.checked = false))
  importFilesInput.value = ""
  uploadedImages = []
  uploadedFilename = ""
  slugEditedManually = false
  lastSuggestedSlug = ""
  suggestSlugBtn.hidden = true
  $("[data-import-overwrite]").checked = false
  importOverwriteWrap.hidden = true
  importAuditCard.hidden = true
  renderThumbs()
  updateVisualPreview()
}

$("[data-import-clear-btn]").addEventListener("click", () => {
  resetImportForm()
  importFeedback.textContent = ""
})

importForm.addEventListener("submit", async (e) => {
  e.preventDefault()
  importFeedback.textContent = "Salvando rascunho…"
  importFeedback.dataset.tone = ""
  try {
    const res = await api("/api/admin/import/commit", { method: "POST", body: collectImportPayload() })
    importFeedback.textContent = `Rascunho salvo em ${res.targetPath} (${res.imagesSaved.length} imagem(ns)). Ele aparece abaixo para editar ou promover.`
    importFeedback.dataset.tone = "success"
    resetImportForm()
    await Promise.all([loadImportCatalog(), loadImportsHistory()])
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
    await runServerPreview()
  }
})

/* ───── Início ───── */

Promise.all([loadDeployments(), loadStale(), loadReports(), loadUsers(), loadImportCatalog(), loadImportsHistory()]).catch((err) => {
  publishFeedback.textContent = `Erro ao carregar o painel: ${err.message}`
  publishFeedback.dataset.tone = "error"
})
