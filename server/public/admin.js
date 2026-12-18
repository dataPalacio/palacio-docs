// Painel Admin: JS puro, sem build. Todo conteúdo vindo do banco entra via textContent (nunca innerHTML).
import {
  extractFirstHeadingOutsideCode,
  extrairResumoClient,
  parseFrontmatterClient,
  renderPortalPreview,
  resumirSlugClient,
  slugifyClient,
} from "/_assets/markdown-preview.js"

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
    const officialBlocking = audit?.officialBlockingCount ?? 0
    const totalBlocking = audit?.blockingCount ?? 0
    const nonOfficialBlocking = Math.max(0, totalBlocking - officialBlocking)
    const warnCount = audit?.warningCount ?? 0
    const hasBlocking = officialBlocking > 0
    const hasAlerts = totalBlocking > 0 || warnCount > 0

    if (hasAlerts) {
      auditBox.hidden = false
      auditBox.classList.toggle("has-blocking", hasBlocking)
      // Erros graves de 01_Oficial sempre primeiro (nunca truncados); depois outros bloqueantes; depois avisos.
      const blockingOficiais = []
      const outrosBloqueantes = []
      const avisos = []
      for (const f of audit.files ?? []) {
        for (const b of f.blocking) {
          if (f.area === "01_Oficial") blockingOficiais.push(h("li", { class: "is-blocking" }, `${f.path}: ${b}`))
          else outrosBloqueantes.push(h("li", { class: "is-warning" }, `${f.path}: ${b}`))
        }
        for (const w of f.warnings) {
          avisos.push(h("li", { class: "is-warning" }, `${f.path}: ${w}`))
        }
      }
      const maxAvisos = 12
      const avisosVisiveis = avisos.slice(0, maxAvisos)
      const extras = avisos.length - avisosVisiveis.length
      const items = [...blockingOficiais, ...outrosBloqueantes, ...avisosVisiveis]
      if (extras > 0) {
        items.push(h("li", { class: "is-warning" }, `… e mais ${extras} aviso(s) adicionais no vault.`))
      }

      let resumoAuditoria
      if (hasBlocking) {
        resumoAuditoria = `Publicação bloqueada: ${officialBlocking} erro(s) grave(s) em documento(s) oficial(is). Corrija antes de publicar.`
      } else {
        const partes = []
        if (nonOfficialBlocking > 0) partes.push(`${nonOfficialBlocking} pendência(s) em rascunhos/restrito`)
        if (warnCount > 0) partes.push(`${warnCount} aviso(s)`)
        resumoAuditoria = `Conferência automática: ${partes.join(" e ")} (não impedem a publicação).`
      }
      auditBox.replaceChildren(
        h("strong", {}, resumoAuditoria),
        items.length ? h("ul", { class: "audit-list" }, ...items) : null,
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

/* ───── Importar para Rascunho (2 colunas + prévia visual + automações + gestão) ───── */

const DRAFT_STORAGE_KEY = "palacio_admin_import_draft_v1"

const importForm = $("[data-import-form]")
const importFeedback = $("[data-import-feedback]")
const importFilesInput = $("[data-import-files]")
const importDropzone = $("[data-import-dropzone]")
const importOverwriteWrap = $("[data-import-overwrite-wrap]")
const importAuditCard = $("[data-import-audit-card]")
const importAuditDetails = $("[data-import-audit-details]")
const importStatusBadge = $("[data-import-status-badge]")
const importAuditSummary = $("[data-import-audit-summary]")
const suggestSlugBtn = $("[data-import-suggest-slug]")
const resetSlugBtn = $("[data-import-reset-slug]")
const discSlug = $("[data-disc-slug]")
const discRelated = $("[data-disc-related]")
const discImages = $("[data-disc-images]")
const editingBanner = $("[data-import-editing-banner]")
const restoreBanner = $("[data-import-restore-banner]")
const nextBar = $("[data-import-next-bar]")
const commitBtn = $("[data-import-commit-btn]")

let uploadedImages = [] // [{ name, dataBase64, alt, altEdited }]
let uploadedFilename = ""
let slugEditedManually = false
let editingSlug = ""
let catalogCache = {
  tags: [],
  guides: [],
  shelves: [],
  drafts: [],
  templates: [],
  nextNumber: 1,
  nextPrefix: "001",
  aiEnabled: false,
}
let lastSuggestedSlug = ""
let currentUserFullName = ""
let autoPreviewTimer = null
let autoSaveTimer = null
let previewSeq = 0
let pasteImageSeq = 0
let extractedBase64Count = 0
let pendingRestore = null
let hydrating = false
let submittingImport = false

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(new Error(`Falha ao ler ${file.name}`))
    reader.readAsDataURL(file)
  })
}

function normTagClient(tag) {
  return String(tag ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function getCurrentTags() {
  return [...new Set(importForm.tags.value.split(",").map((t) => normTagClient(t)).filter(Boolean))]
}

function computeAutoSlug(title, filename) {
  const prefix = catalogCache.nextPrefix || "001"
  const base = resumirSlugClient(title || filename) || "novo-guia"
  return `${prefix}-${base}`
}

function effectiveSlugForDisplay() {
  if (slugEditedManually && importForm.slug.value.trim()) {
    return slugifyClient(importForm.slug.value)
  }
  return computeAutoSlug(importForm.title.value.trim(), uploadedFilename)
}

function syncEditingUi() {
  const isEditing = Boolean(editingSlug)
  editingBanner.hidden = !isEditing
  if (isEditing) {
    $("[data-import-editing-text]").textContent = `Editando rascunho existente: 00_Rascunhos/${editingSlug}.md`
  }
  commitBtn.textContent = isEditing ? "Atualizar rascunho" : "Salvar em Rascunhos"
  resetSlugBtn.hidden = !slugEditedManually || isEditing
}

function hideNextBar() {
  nextBar.hidden = true
  $("[data-import-next-actions]").replaceChildren()
}

function showSavedNextBar(draftObj) {
  nextBar.hidden = false
  $("[data-import-next-text]").textContent = `Rascunho salvo em ${draftObj.path} (${draftObj.imagesCount ?? 0} imagem(ns)).`
  $("[data-import-next-actions]").replaceChildren(
    h("button", { type: "button", class: "btn-primary btn-sm", onclick: () => openPromote(draftObj) }, "Promover agora"),
    h("button", { type: "button", class: "btn-tertiary btn-sm", onclick: () => editDraft(draftObj.slug) }, "Continuar editando"),
    h("button", { type: "button", class: "link-btn", onclick: hideNextBar }, "Fechar"),
  )
  nextBar.scrollIntoView({ behavior: "smooth", block: "nearest" })
}

function showPromotedNextBar(toPath, warnings = []) {
  nextBar.hidden = false
  const warnNote = warnings.length ? ` (${warnings.length} aviso(s) não bloqueante(s) na conferência)` : ""
  $("[data-import-next-text]").textContent = `Rascunho promovido para ${toPath}${warnNote}. Falta apenas publicar para ir ao ar.`
  $("[data-import-next-actions]").replaceChildren(
    h(
      "button",
      {
        type: "button",
        class: "btn-primary btn-sm",
        onclick: () => {
          hideNextBar()
          selectTab($("#tab-publish"))
          publishBtn.click()
        },
      },
      "Ir para Publicar atualização →",
    ),
    h("button", { type: "button", class: "link-btn", onclick: hideNextBar }, "Fechar"),
  )
  nextBar.scrollIntoView({ behavior: "smooth", block: "nearest" })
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

/* Barra rápida de formatação Markdown (6 botões) */
document.querySelectorAll("[data-md-action]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const ta = importForm.markdown
    const start = ta.selectionStart ?? ta.value.length
    const end = ta.selectionEnd ?? start
    const selected = ta.value.slice(start, end)
    const before = ta.value.slice(0, start)
    const after = ta.value.slice(end)
    const needLeadNl = before && !before.endsWith("\n") ? "\n\n" : ""
    const needTrailNl = after && !after.startsWith("\n") ? "\n" : ""

    let insert = ""
    let selStart = start
    let selEnd = start
    const action = btn.dataset.mdAction

    if (action === "heading") {
      const text = selected || "Novo subtítulo"
      insert = `${needLeadNl}## ${text}${needTrailNl}`
      selStart = start + needLeadNl.length + 3
      selEnd = selStart + text.length
    } else if (action === "bold") {
      const text = selected || "texto em destaque"
      insert = `**${text}**`
      selStart = start + 2
      selEnd = selStart + text.length
    } else if (action === "list") {
      const lines = (selected || "Item da lista").split("\n").map((l) => (l.startsWith("- ") ? l : `- ${l}`))
      insert = `${needLeadNl}${lines.join("\n")}${needTrailNl}`
      selStart = start + needLeadNl.length + 2
      selEnd = start + needLeadNl.length + lines.join("\n").length
    } else if (action === "tip") {
      const text = selected || "Explique como confirmar que deu certo."
      const prefix = "> [!tip] Verificação\n> "
      const quoted = text.split("\n").join("\n> ")
      insert = `${needLeadNl}${prefix}${quoted}${needTrailNl}`
      selStart = start + needLeadNl.length + prefix.length
      selEnd = selStart + quoted.length
    } else if (action === "warning") {
      const text = selected || "Descreva o cuidado antes de executar este passo."
      const prefix = "> [!warning] Atenção\n> "
      const quoted = text.split("\n").join("\n> ")
      insert = `${needLeadNl}${prefix}${quoted}${needTrailNl}`
      selStart = start + needLeadNl.length + prefix.length
      selEnd = selStart + quoted.length
    } else if (action === "code") {
      const text = selected || "comando-exemplo"
      insert = `${needLeadNl}\`\`\`text\n${text}\n\`\`\`${needTrailNl}`
      selStart = start + needLeadNl.length + 8
      selEnd = selStart + text.length
    }

    ta.value = before + insert + after
    ta.focus()
    ta.setSelectionRange(selStart, selEnd)
    updateVisualPreview()
    scheduleAutoPreview()
    scheduleAutoSave()
  })
})

function syncTagChipsState() {
  const active = new Set(getCurrentTags())
  $("[data-import-tag-chips]")
    .querySelectorAll(".chip-btn")
    .forEach((btn) => {
      const on = active.has(btn.dataset.tag)
      btn.classList.toggle("is-active", on)
      btn.setAttribute("aria-pressed", String(on))
      btn.textContent = `${on ? "✓" : "+"} ${btn.dataset.tag}`
    })
}

function renderRelatedList() {
  const listEl = $("[data-import-related-list]")
  const prevChecked = new Set([...listEl.querySelectorAll('input[name="related"]:checked')].map((el) => el.value))
  const filter = $("[data-import-related-filter]").value.trim().toLowerCase()
  const activeTags = new Set(getCurrentTags())
  const titleWords = new Set(resumirSlugClient(importForm.title.value, 6, 80).split("-").filter((w) => w.length >= 3))

  const scored = catalogCache.guides.map((g) => {
    const gTags = (g.tags ?? []).map(normTagClient)
    const commonTags = gTags.filter((t) => activeTags.has(t))
    const titleHits = [...titleWords].filter((w) => normTagClient(g.title).includes(w))
    const score = (prevChecked.has(g.slug) ? 100 : 0) + commonTags.length * 10 + titleHits.length * 2
    const suggested = commonTags.length > 0 || titleHits.length >= 2
    return { g, commonTags, score, suggested }
  })
  scored.sort((a, b) => b.score - a.score || a.g.title.localeCompare(b.g.title, "pt-BR"))

  if (!scored.length) {
    listEl.replaceChildren(h("span", { class: "field-hint" }, "Nenhum guia oficial encontrado ainda."))
    $("[data-disc-related-meta]").textContent = "0 guias"
    return
  }

  listEl.replaceChildren(
    ...scored.map(({ g, commonTags, suggested }) => {
      const searchText = `${g.title} ${g.shelf} ${(g.tags ?? []).join(" ")}`.toLowerCase()
      return h(
        "label",
        {
          class: "related-item",
          hidden: Boolean(filter) && !searchText.includes(filter),
          "data-search": searchText,
          title: commonTags.length ? `Tags em comum: ${commonTags.map((t) => `#${t}`).join(", ")}` : false,
        },
        h("input", {
          type: "checkbox",
          name: "related",
          value: g.slug,
          checked: prevChecked.has(g.slug),
          onchange: () => {
            updateRelatedMeta()
            updateVisualPreview()
            scheduleAutoPreview()
            scheduleAutoSave()
          },
        }),
        h("span", {}, g.title),
        suggested ? badge("Sugerido", "info") : null,
      )
    }),
  )
  updateRelatedMeta(scored.filter((x) => x.suggested).length)
}

function updateRelatedMeta(suggestedCount) {
  const checkedCount = importForm.querySelectorAll('input[name="related"]:checked').length
  const sug = suggestedCount ?? importForm.querySelectorAll(".related-item .badge").length
  const parts = []
  if (checkedCount > 0) parts.push(`${checkedCount} marcado(s)`)
  if (sug > 0) parts.push(`${sug} sugerido(s)`)
  $("[data-disc-related-meta]").textContent = parts.length ? parts.join(" · ") : "Nenhum marcado"
}

function updateVisualPreview() {
  const imageMap = new Map()
  for (const img of uploadedImages) {
    imageMap.set(img.name.toLowerCase(), { src: img.dataBase64, alt: img.alt, altEdited: Boolean(img.altEdited), name: img.name })
  }
  const selectedSlugs = new Set([...importForm.querySelectorAll('input[name="related"]:checked')].map((el) => el.value))
  const relatedItems = catalogCache.guides.filter((g) => selectedSlugs.has(g.slug)).map((g) => ({ slug: g.slug, title: g.title }))
  const tags = getCurrentTags()

  const slug = effectiveSlugForDisplay()
  // Não sobrescreve o input de slug enquanto o usuário está apagando/editando nele.
  if (!slugEditedManually && document.activeElement !== importForm.slug) {
    importForm.slug.value = slug
  }
  $("[data-import-target-path]").textContent = `00_Rascunhos/${slug}.md`
  $("[data-disc-slug-meta]").textContent = slugEditedManually ? `${slug}.md` : `Auto: ${slug}.md`
  syncTagChipsState()
  syncEditingUi()

  const article = renderPortalPreview({
    title: importForm.title.value.trim(),
    description: importForm.description.value.trim(),
    tags,
    nivel: importForm.nivel.value,
    responsavel: importForm.responsavel.value.trim(),
    markdown: importForm.markdown.value,
    relatedItems,
    imageMap,
  })
  $("[data-import-visual-preview]").replaceChildren(article)
}

function updateImagesHint() {
  const hint = $("[data-import-images-hint]")
  const parts = []
  if (uploadedImages.length > 0) parts.push(`${uploadedImages.length} anexada(s)`)
  if (extractedBase64Count > 0) parts.push(`${extractedBase64Count} base64`)
  hint.textContent = parts.length ? parts.join(" · ") : "Nenhuma"
  if (uploadedImages.length > 0 || extractedBase64Count > 0) discImages.open = true
}

function renderThumbs() {
  updateImagesHint()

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
              uploadedImages[idx].altEdited = true
              updateVisualPreview()
              scheduleAutoPreview()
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
              scheduleAutoPreview()
            },
          },
          "×",
        ),
      ),
    ),
  )
}

/* Auto-save e recuperação de rascunho no navegador (localStorage) */
function clearLocalDraft() {
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {}
  pendingRestore = null
  restoreBanner.hidden = true
}

function saveLocalDraft() {
  if (hydrating) return
  const hasContent = Boolean(importForm.markdown.value.trim() || importForm.title.value.trim())
  if (!hasContent) {
    clearLocalDraft()
    return
  }
  try {
    const related = [...importForm.querySelectorAll('input[name="related"]:checked')].map((el) => el.value)
    localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({
        markdown: importForm.markdown.value,
        title: importForm.title.value,
        slug: importForm.slug.value,
        slugEditedManually,
        editingSlug,
        description: importForm.description.value,
        tags: importForm.tags.value,
        nivel: importForm.nivel.value,
        responsavel: importForm.responsavel.value,
        related,
        hadImages: uploadedImages.length > 0,
        updatedAt: new Date().toISOString(),
      }),
    )
  } catch {}
}

function scheduleAutoSave() {
  clearTimeout(autoSaveTimer)
  autoSaveTimer = setTimeout(saveLocalDraft, 700)
}

function checkLocalDraftRestore() {
  if (importForm.markdown.value.trim() || importForm.title.value.trim()) return
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY)
    if (!raw) return
    const saved = JSON.parse(raw)
    if (!saved?.markdown && !saved?.title) return
    pendingRestore = saved
    const when = saved.updatedAt
      ? new Date(saved.updatedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
      : ""
    const imgNote = saved.hadImages ? " (lembre de reanexar as imagens externas se houver)" : ""
    $("[data-import-restore-text]").textContent = `Você tem uma edição não salva${when ? ` de ${when}` : ""}${imgNote}.`
    restoreBanner.hidden = false
  } catch {}
}

$("[data-import-restore-btn]").addEventListener("click", () => {
  if (!pendingRestore) return
  hydrating = true
  const s = pendingRestore
  importForm.markdown.value = s.markdown ?? ""
  importForm.title.value = s.title ?? ""
  importForm.description.value = s.description ?? ""
  importForm.tags.value = s.tags ?? ""
  importForm.nivel.value = s.nivel === "Admin" ? "Admin" : "N1"
  importForm.responsavel.value = s.responsavel ?? currentUserFullName
  editingSlug = s.editingSlug ?? ""
  slugEditedManually = Boolean(s.slugEditedManually || editingSlug)
  if (slugEditedManually) importForm.slug.value = s.slug ?? ""
  if (editingSlug) {
    $("[data-import-overwrite]").checked = true
    importOverwriteWrap.hidden = false
    discSlug.open = true
  }
  renderRelatedList()
  const relSet = new Set(s.related ?? [])
  importForm.querySelectorAll('input[name="related"]').forEach((el) => {
    el.checked = relSet.has(el.value)
  })
  if (relSet.size > 0) discRelated.open = true
  updateRelatedMeta()
  hydrating = false
  restoreBanner.hidden = true
  pendingRestore = null
  updateVisualPreview()
  runServerPreview({ silent: true })
})

$("[data-import-discard-btn]").addEventListener("click", clearLocalDraft)

function scheduleAutoPreview() {
  clearTimeout(autoPreviewTimer)
  if (!importForm.markdown.value.trim()) {
    importAuditCard.hidden = true
    extractedBase64Count = 0
    updateImagesHint()
    $("[data-import-preview-md]").textContent = "Envie um arquivo ou cole seu texto para visualizar o cabeçalho YAML final."
    return
  }
  autoPreviewTimer = setTimeout(() => runServerPreview({ silent: true }), 600)
}

function clearRelatedChecks() {
  importForm.querySelectorAll('input[name="related"]').forEach((el) => {
    el.checked = false
  })
}

function hydrateFormFromMarkdown(text, fallbackFilename = "", { preserveSlug = "", isTemplate = false, clearAttachments = false } = {}) {
  hydrating = true
  const parsed = parseFrontmatterClient(text)
  const h1 = extractFirstHeadingOutsideCode(parsed.body)
  const fallbackTitle = fallbackFilename.replace(/\.(md|markdown)$/i, "").replace(/[-_]+/g, " ").trim()
  const autoDesc = parsed.description || extrairResumoClient(text)

  if (clearAttachments) {
    uploadedImages = []
    extractedBase64Count = 0
    discImages.open = false
  }
  clearRelatedChecks()

  importForm.markdown.value = text
  importForm.title.value = parsed.title || h1 || fallbackTitle
  importForm.description.value = autoDesc
  importForm.tags.value = parsed.tags.length ? parsed.tags.join(", ") : ""
  importForm.nivel.value = parsed.nivel === "Admin" ? "Admin" : "N1"
  const rawResp = parsed.responsavel
  const isPlaceholderResp = isTemplate && /^Nome do Respons[aá]vel$/i.test(rawResp)
  importForm.responsavel.value = (!isPlaceholderResp && rawResp) || currentUserFullName || ""

  if (preserveSlug) {
    slugEditedManually = true
    importForm.slug.value = preserveSlug
  } else {
    slugEditedManually = false
    importForm.slug.value = computeAutoSlug(importForm.title.value, fallbackFilename)
  }
  hydrating = false
  renderThumbs()
  renderRelatedList()

  // Marca automaticamente links oficiais já presentes no texto (útil ao editar rascunho existente)
  const linksNoTexto = new Set([...parsed.body.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim().split("/").pop().toLowerCase()))
  let marcados = 0
  importForm.querySelectorAll('input[name="related"]').forEach((el) => {
    if (linksNoTexto.has(el.value.toLowerCase())) {
      el.checked = true
      marcados += 1
    }
  })
  if (marcados > 0) discRelated.open = true
  updateRelatedMeta()
  updateVisualPreview()
}

async function handleIncomingFiles(fileList) {
  const files = [...(fileList ?? [])]
  const mdFiles = files.filter((f) => /\.(md|markdown)$/i.test(f.name) || f.type.startsWith("text/"))
  const imgFiles = files.filter((f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(f.name))

  let loadedMd = false
  if (mdFiles.length > 0) {
    const chosen = mdFiles[0]
    hideNextBar()
    restoreBanner.hidden = true
    pendingRestore = null
    editingSlug = ""
    $("[data-import-overwrite]").checked = false
    importOverwriteWrap.hidden = true
    uploadedFilename = chosen.name
    const text = await chosen.text()
    hydrateFormFromMarkdown(text, chosen.name, { clearAttachments: true })
    loadedMd = true
    if (mdFiles.length > 1) {
      importFeedback.textContent = `Foram detectados ${mdFiles.length} arquivos Markdown. Carregamos "${chosen.name}" — importe um por vez para revisar com calma.`
      importFeedback.dataset.tone = "error"
    }
  }

  for (const file of imgFiles) {
    const dataBase64 = await fileToBase64(file)
    const existsIdx = uploadedImages.findIndex((i) => i.name.toLowerCase() === file.name.toLowerCase())
    const entry = {
      name: file.name,
      dataBase64,
      alt: file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "),
      altEdited: false,
    }
    if (existsIdx >= 0) uploadedImages[existsIdx] = entry
    else uploadedImages.push(entry)
  }

  renderThumbs()
  updateVisualPreview()
  scheduleAutoSave()
  if (loadedMd) {
    selectViewMode("preview")
    await runServerPreview({ silent: true })
  } else if (imgFiles.length > 0 && importForm.markdown.value.trim()) {
    scheduleAutoPreview()
  }
}

importFilesInput.addEventListener("change", () => {
  handleIncomingFiles(importFilesInput.files)
  importFilesInput.value = ""
})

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

// Colar print diretamente no editor com Ctrl+V (ou hidratar campos se colar Markdown inteiro em formulário vazio)
importForm.markdown.addEventListener("paste", async (e) => {
  const items = [...(e.clipboardData?.items ?? [])]
  const imgItem = items.find((it) => it.type.startsWith("image/"))
  if (imgItem) {
    e.preventDefault()
    const blob = imgItem.getAsFile()
    if (!blob) return
    const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg")
    pasteImageSeq += 1
    let name = `print-${pasteImageSeq}.${ext}`
    while (uploadedImages.some((i) => i.name.toLowerCase() === name.toLowerCase())) {
      pasteImageSeq += 1
      name = `print-${pasteImageSeq}.${ext}`
    }
    const dataBase64 = await fileToBase64(blob)
    uploadedImages.push({ name, dataBase64, alt: `Captura de tela ${pasteImageSeq}`, altEdited: false })
    const ta = importForm.markdown
    const snippet = `\n![Captura de tela ${pasteImageSeq}](${name})\n`
    const start = ta.selectionStart ?? ta.value.length
    ta.value = ta.value.slice(0, start) + snippet + ta.value.slice(ta.selectionEnd ?? start)
    renderThumbs()
    updateVisualPreview()
    scheduleAutoPreview()
    scheduleAutoSave()
    return
  }

  // Se o editor e o título estavam vazios e o usuário colou um Markdown pronto, preenche os campos da coluna direita
  const pastedText = e.clipboardData?.getData("text/plain") ?? ""
  if (!importForm.markdown.value.trim() && !importForm.title.value.trim() && pastedText.trim()) {
    const parsed = parseFrontmatterClient(pastedText)
    const h1 = extractFirstHeadingOutsideCode(parsed.body)
    if (parsed.hasFm || h1) {
      e.preventDefault()
      restoreBanner.hidden = true
      pendingRestore = null
      hydrateFormFromMarkdown(pastedText, "")
      scheduleAutoPreview()
      scheduleAutoSave()
    }
  }
})

importForm.title.addEventListener("input", () => {
  if (!slugEditedManually) importForm.slug.value = computeAutoSlug(importForm.title.value, uploadedFilename)
  renderRelatedList()
  updateVisualPreview()
  scheduleAutoPreview()
  scheduleAutoSave()
})
importForm.slug.addEventListener("input", () => {
  const val = importForm.slug.value.trim()
  slugEditedManually = Boolean(val)
  if (editingSlug && slugifyClient(val) !== editingSlug) {
    editingSlug = ""
    $("[data-import-overwrite]").checked = false
  }
  updateVisualPreview()
  scheduleAutoPreview()
  scheduleAutoSave()
})
importForm.slug.addEventListener("blur", () => {
  if (!importForm.slug.value.trim()) {
    slugEditedManually = false
    updateVisualPreview()
  }
})
resetSlugBtn.addEventListener("click", () => {
  slugEditedManually = false
  importForm.slug.value = computeAutoSlug(importForm.title.value, uploadedFilename)
  updateVisualPreview()
  scheduleAutoPreview()
  scheduleAutoSave()
})
importForm.tags.addEventListener("input", () => {
  renderRelatedList()
  updateVisualPreview()
  scheduleAutoPreview()
  scheduleAutoSave()
})
for (const field of [importForm.description, importForm.responsavel, importForm.nivel, importForm.markdown]) {
  field.addEventListener("input", () => {
    updateVisualPreview()
    scheduleAutoPreview()
    scheduleAutoSave()
  })
  field.addEventListener("change", () => {
    updateVisualPreview()
    scheduleAutoPreview()
    scheduleAutoSave()
  })
}
$("[data-import-overwrite]").addEventListener("change", () => scheduleAutoPreview())

suggestSlugBtn.addEventListener("click", () => {
  if (!lastSuggestedSlug) return
  if (editingSlug && lastSuggestedSlug !== editingSlug) {
    editingSlug = ""
    $("[data-import-overwrite]").checked = false
  }
  importForm.slug.value = lastSuggestedSlug
  slugEditedManually = true
  suggestSlugBtn.hidden = true
  updateVisualPreview()
  runServerPreview({ silent: true })
  scheduleAutoSave()
})

function toggleTagChip(tag) {
  const atuais = getCurrentTags()
  const idx = atuais.indexOf(tag)
  if (idx >= 0) atuais.splice(idx, 1)
  else atuais.push(tag)
  importForm.tags.value = atuais.join(", ")
  renderRelatedList()
  updateVisualPreview()
  scheduleAutoPreview()
  scheduleAutoSave()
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
    hideNextBar()
    clearLocalDraft()
    editingSlug = data.slug
    uploadedFilename = `${data.slug}.md`
    hydrateFormFromMarkdown(data.markdown, uploadedFilename, { preserveSlug: data.slug, clearAttachments: true })
    $("[data-import-overwrite]").checked = true
    importOverwriteWrap.hidden = false
    discSlug.open = true
    selectViewMode("preview")
    window.scrollTo({ top: 0, behavior: "smooth" })
    await runServerPreview({ silent: true })
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  }
}

$("[data-import-cancel-edit]").addEventListener("click", () => {
  clearLocalDraft()
  resetImportForm()
  importFeedback.textContent = "Edição cancelada. Pronto para novo rascunho."
  importFeedback.dataset.tone = ""
})

async function removeDraft(d) {
  if (!confirm(`Excluir o rascunho "${d.title}" (${d.path})? Esta ação remove o arquivo de 00_Rascunhos/.`)) return
  try {
    await api(`/api/admin/drafts/${encodeURIComponent(d.slug)}`, { method: "DELETE", body: {} })
    if (editingSlug === d.slug) {
      clearLocalDraft()
      resetImportForm()
    } else if (pendingRestore?.editingSlug === d.slug) {
      clearLocalDraft()
    }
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
  const sugHint = $("[data-promote-suggestion]")
  if (d.suggestedShelf?.id && catalogCache.shelves.some((s) => s.id === d.suggestedShelf.id)) {
    select.value = d.suggestedShelf.id
    sugHint.textContent = `${d.suggestedShelf.reason}.`
    sugHint.hidden = false
  } else if (d.nivel === "Admin") {
    select.value = "02_Restrito_Admin"
    sugHint.textContent = "Sugerida pelo público Restrito Admin."
    sugHint.hidden = false
  } else {
    sugHint.hidden = true
  }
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
    if (editingSlug === promoteTarget.slug) {
      clearLocalDraft()
      resetImportForm()
    } else if (pendingRestore?.editingSlug === promoteTarget.slug) {
      clearLocalDraft()
    }
    importFeedback.textContent = ""
    showPromotedNextBar(res.to, res.warnings ?? [])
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
            hideNextBar()
            restoreBanner.hidden = true
            pendingRestore = null
            editingSlug = ""
            $("[data-import-overwrite]").checked = false
            importOverwriteWrap.hidden = true
            uploadedFilename = ""
            hydrateFormFromMarkdown(tpl.markdown, "", { isTemplate: true, clearAttachments: true })
            selectViewMode("edit")
            scheduleAutoPreview()
            scheduleAutoSave()
          },
        },
        tpl.label,
      ),
    ),
  )

  $("[data-import-tag-chips]").replaceChildren(
    ...(cat.tags.length
      ? cat.tags.map((tag) =>
          h(
            "button",
            {
              type: "button",
              class: "chip-btn",
              "data-tag": tag,
              "aria-pressed": "false",
              onclick: () => toggleTagChip(tag),
            },
            `+ ${tag}`,
          ),
        )
      : [h("span", { class: "field-hint" }, "Nenhuma tag cadastrada ainda.")]),
  )

  renderRelatedList()
  renderDraftsList(cat.drafts ?? [])
  updateVisualPreview()
  checkLocalDraftRestore()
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
    // Quando o slug é automático, enviamos vazio para o servidor calcular a numeração sequencial exata.
    slug: slugEditedManually ? importForm.slug.value.trim() : "",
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
  extractedBase64Count = (data.images ?? []).filter((img) => img.source === "base64").length
  updateImagesHint()
  if (!slugEditedManually && document.activeElement !== importForm.slug) {
    importForm.slug.value = data.slug
    $("[data-disc-slug-meta]").textContent = `Auto: ${data.slug}.md`
  }

  $("[data-import-changes]").replaceChildren(
    ...(data.changes.length ? data.changes.map((c) => h("li", {}, `✓ ${c}`)) : []),
  )

  const alerts = []
  const hasCollisionBlock =
    Boolean(data.collision?.exists) && !(data.collision.canOverwrite && $("[data-import-overwrite]").checked)

  if (data.collision?.exists) {
    lastSuggestedSlug = data.suggestedSlug
    suggestSlugBtn.hidden = false
    suggestSlugBtn.textContent = `Usar ${data.suggestedSlug}`
    discSlug.open = true
    if (hasCollisionBlock) {
      alerts.push(
        h(
          "li",
          { class: "is-blocking" },
          data.collision.canOverwrite
            ? `Já existe rascunho em ${data.collision.path}. Marque "Substituir" ou clique em "Usar ${data.suggestedSlug}".`
            : `Já existe documento em ${data.collision.path}. Clique em "Usar ${data.suggestedSlug}" para salvar uma nova versão.`,
        ),
      )
    }
  } else {
    lastSuggestedSlug = ""
    suggestSlugBtn.hidden = true
  }

  for (const b of data.validation.blocking) alerts.push(h("li", { class: "is-blocking" }, b))
  for (const w of data.validation.warnings) alerts.push(h("li", { class: "is-warning" }, w))
  if (alerts.length === 0) alerts.push(h("li", {}, "Nenhum erro ou aviso encontrado."))
  $("[data-import-alerts]").replaceChildren(...alerts)

  const blockingCount = data.validation.blocking.length + (hasCollisionBlock ? 1 : 0)
  const warnCount = data.validation.warnings.length
  if (blockingCount > 0) {
    importAuditCard.dataset.status = "error"
    importStatusBadge.className = "badge badge-error"
    importStatusBadge.textContent = hasCollisionBlock ? "Conflito de nome" : `${blockingCount} erro(s) grave(s)`
    importAuditSummary.textContent = "Ver o que precisa corrigir"
    importAuditDetails.open = true
  } else if (warnCount > 0) {
    importAuditCard.dataset.status = "warn"
    importStatusBadge.className = "badge badge-warning"
    importStatusBadge.textContent = `${warnCount} aviso(s)`
    importAuditSummary.textContent = `${data.changes.length} ajuste(s) · ver avisos`
    importAuditDetails.open = true
  } else {
    importAuditCard.dataset.status = "ok"
    importStatusBadge.className = "badge badge-success"
    importStatusBadge.textContent = "Pronto para salvar"
    importAuditSummary.textContent = `${data.changes.length} ajuste(s) automático(s)`
    importAuditDetails.open = false
  }

  importOverwriteWrap.hidden = !(data.collision?.exists && data.collision?.canOverwrite)
}

async function runServerPreview({ silent = false } = {}) {
  if (!importForm.markdown.value.trim()) {
    importAuditCard.hidden = true
    return
  }
  const mySeq = ++previewSeq
  if (!silent) {
    importFeedback.textContent = "Revalidando documento…"
    importFeedback.dataset.tone = ""
  } else {
    importStatusBadge.className = "badge badge-neutral"
    importStatusBadge.textContent = "Conferindo…"
    importAuditCard.hidden = false
  }
  try {
    const data = await api("/api/admin/import/preview", { method: "POST", body: collectImportPayload() })
    if (mySeq !== previewSeq) return
    renderImportPreview(data)
    if (!silent) {
      importFeedback.textContent = "Conferência atualizada."
      importFeedback.dataset.tone = "success"
    }
  } catch (err) {
    if (mySeq !== previewSeq) return
    importAuditCard.hidden = false
    importAuditCard.dataset.status = "error"
    importStatusBadge.className = "badge badge-error"
    importStatusBadge.textContent = "Erro"
    importAuditSummary.textContent = "Falha na conferência"
    $("[data-import-changes]").replaceChildren()
    $("[data-import-alerts]").replaceChildren(h("li", { class: "is-blocking" }, err.message))
    importAuditDetails.open = true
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
    renderRelatedList()
    const suggested = new Set(adapted.related ?? [])
    importForm.querySelectorAll('input[name="related"]').forEach((el) => {
      if (suggested.has(el.value)) el.checked = true
    })
    if (suggested.size > 0) discRelated.open = true
    updateRelatedMeta()
    updateVisualPreview()
    await runServerPreview({ silent: true })
    scheduleAutoSave()
    importFeedback.textContent = `Adaptação com IA (${adapted.model}) concluída. Revise antes de salvar em Rascunhos.`
    importFeedback.dataset.tone = "success"
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  } finally {
    aiBtn.disabled = false
  }
})

$("[data-import-preview-btn]").addEventListener("click", () => runServerPreview({ silent: false }))

function resetImportForm() {
  hydrating = true
  clearTimeout(autoPreviewTimer)
  clearTimeout(autoSaveTimer)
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
  extractedBase64Count = 0
  slugEditedManually = false
  editingSlug = ""
  lastSuggestedSlug = ""
  suggestSlugBtn.hidden = true
  $("[data-import-overwrite]").checked = false
  importOverwriteWrap.hidden = true
  importAuditCard.hidden = true
  discSlug.open = false
  discRelated.open = false
  discImages.open = false
  $("[data-import-preview-md]").textContent = "Envie um arquivo ou cole seu texto para visualizar o cabeçalho YAML final."
  hydrating = false
  renderThumbs()
  renderRelatedList()
  updateVisualPreview()
}

$("[data-import-clear-btn]").addEventListener("click", () => {
  clearLocalDraft()
  hideNextBar()
  resetImportForm()
  importFeedback.textContent = ""
})

importForm.addEventListener("submit", async (e) => {
  e.preventDefault()
  if (submittingImport) return
  if (!importForm.markdown.value.trim()) {
    importFeedback.textContent = "Envie um arquivo Markdown ou cole o conteúdo antes de salvar."
    importFeedback.dataset.tone = "error"
    selectViewMode("edit")
    importForm.markdown.focus()
    return
  }
  submittingImport = true
  commitBtn.disabled = true
  importFeedback.textContent = editingSlug ? "Atualizando rascunho…" : "Salvando rascunho…"
  importFeedback.dataset.tone = ""
  try {
    const res = await api("/api/admin/import/commit", { method: "POST", body: collectImportPayload() })
    clearLocalDraft()
    const savedInfo = {
      slug: res.slug,
      path: res.targetPath,
      title: res.title || res.slug,
      nivel: res.nivel || "N1",
      suggestedShelf: res.suggestedShelf,
      imagesCount: res.imagesSaved.length,
    }
    resetImportForm()
    importFeedback.textContent = ""
    await Promise.all([loadImportCatalog(), loadImportsHistory()])
    showSavedNextBar(savedInfo)
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
    await runServerPreview({ silent: true })
  } finally {
    submittingImport = false
    commitBtn.disabled = false
  }
})

/* ───── Início ───── */

Promise.all([loadDeployments(), loadStale(), loadReports(), loadUsers(), loadImportCatalog(), loadImportsHistory()]).catch((err) => {
  publishFeedback.textContent = `Erro ao carregar o painel: ${err.message}`
  publishFeedback.dataset.tone = "error"
})
