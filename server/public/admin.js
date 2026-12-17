// Painel Admin: JS puro, sem build. Todo conteúdo vindo do banco entra via textContent (nunca innerHTML).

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

/* ───── Importar para Rascunho ───── */

const importForm = $("[data-import-form]")
const importFeedback = $("[data-import-feedback]")
const importPreviewBox = $("[data-import-preview-box]")
const importMdFile = $("[data-import-md-file]")
const importImagesInput = $("[data-import-images]")
const importOverwriteWrap = $("[data-import-overwrite-wrap]")
let uploadedImages = []
let uploadedFilename = ""

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ""))
    reader.onerror = () => reject(new Error(`Falha ao ler ${file.name}`))
    reader.readAsDataURL(file)
  })
}

importMdFile.addEventListener("change", async () => {
  const file = importMdFile.files?.[0]
  if (!file) return
  uploadedFilename = file.name
  importForm.markdown.value = await file.text()
  if (!importForm.title.value.trim()) {
    importForm.title.value = file.name.replace(/\.(md|markdown)$/i, "").replace(/[-_]+/g, " ")
  }
})

importImagesInput.addEventListener("change", async () => {
  const files = [...(importImagesInput.files ?? [])]
  uploadedImages = await Promise.all(
    files.map(async (f) => ({ name: f.name, dataBase64: await fileToBase64(f) })),
  )
  $("[data-import-images-hint]").textContent = files.length
    ? `${files.length} imagem(ns) pronta(s) para envio.`
    : "Imagens embutidas no Markdown são extraídas automaticamente."
})

function appendTagChip(tag) {
  const atuais = importForm.tags.value
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
  if (!atuais.includes(tag)) {
    atuais.push(tag)
    importForm.tags.value = atuais.join(", ")
  }
}

async function loadImportCatalog() {
  const [cat, me] = await Promise.all([api("/api/admin/import/catalog"), api("/api/auth/me")])
  $("[data-import-ai-btn]").hidden = !cat.aiEnabled
  if (!importForm.responsavel.value.trim() && me?.full_name) {
    importForm.responsavel.value = me.full_name
  }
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
            { class: "related-item" },
            h("input", { type: "checkbox", name: "related", value: g.slug }),
            h("span", {}, g.title),
          ),
        )
      : [h("span", { class: "field-hint" }, "Nenhum guia oficial encontrado ainda.")]),
  )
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
  importPreviewBox.hidden = false
  $("[data-import-preview-title]").textContent = data.frontmatter.title
  $("[data-import-preview-path]").textContent = data.targetPath
  $("[data-import-preview-md]").textContent = data.markdown

  $("[data-import-changes]").replaceChildren(
    ...(data.changes.length ? data.changes.map((c) => h("li", {}, c)) : [h("li", {}, "Nenhum ajuste necessário.")]),
  )

  const alerts = []
  if (data.collision?.exists) {
    alerts.push(
      h(
        "li",
        { class: "is-blocking" },
        data.collision.canOverwrite
          ? `Já existe um rascunho em ${data.collision.path}. Marque "Substituir rascunho existente" para sobrescrever.`
          : `Já existe um documento com esse nome em ${data.collision.path}. Altere o título para evitar conflito.`,
      ),
    )
  }
  for (const b of data.validation.blocking) alerts.push(h("li", { class: "is-blocking" }, b))
  for (const w of data.validation.warnings) alerts.push(h("li", { class: "is-warning" }, w))
  if (alerts.length === 0) alerts.push(h("li", {}, "Nenhum erro ou aviso encontrado. Pronto para salvar em Rascunhos."))
  $("[data-import-alerts]").replaceChildren(...alerts)

  importOverwriteWrap.hidden = !(data.collision?.exists && data.collision?.canOverwrite)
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
    const preview = await api("/api/admin/import/preview", { method: "POST", body: collectImportPayload() })
    renderImportPreview(preview)
    importFeedback.textContent = `Adaptação com IA (${adapted.model}) concluída. Revise abaixo antes de salvar em Rascunhos.`
    importFeedback.dataset.tone = "success"
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  } finally {
    aiBtn.disabled = false
  }
})

$("[data-import-preview-btn]").addEventListener("click", async () => {
  importFeedback.textContent = "Conferindo documento…"
  importFeedback.dataset.tone = ""
  try {
    const data = await api("/api/admin/import/preview", { method: "POST", body: collectImportPayload() })
    renderImportPreview(data)
    importFeedback.textContent = "Prévia pronta. Revise os ajustes abaixo antes de salvar em Rascunhos."
    importFeedback.dataset.tone = "success"
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  }
})

importForm.addEventListener("submit", async (e) => {
  e.preventDefault()
  importFeedback.textContent = "Salvando rascunho…"
  importFeedback.dataset.tone = ""
  try {
    const res = await api("/api/admin/import/commit", { method: "POST", body: collectImportPayload() })
    importFeedback.textContent = `Rascunho salvo em ${res.targetPath} (${res.imagesSaved.length} imagem(ns)). Ele só vai para os leitores após revisão e publicação.`
    importFeedback.dataset.tone = "success"
    importForm.markdown.value = ""
    importForm.title.value = ""
    importForm.description.value = ""
    importMdFile.value = ""
    importImagesInput.value = ""
    uploadedImages = []
    uploadedFilename = ""
    $("[data-import-overwrite]").checked = false
    importOverwriteWrap.hidden = true
    importPreviewBox.hidden = true
    await loadImportsHistory()
  } catch (err) {
    importFeedback.textContent = err.message
    importFeedback.dataset.tone = "error"
  }
})

/* ───── Início ───── */

Promise.all([loadDeployments(), loadStale(), loadReports(), loadUsers(), loadImportCatalog(), loadImportsHistory()]).catch((err) => {
  publishFeedback.textContent = `Erro ao carregar o painel: ${err.message}`
  publishFeedback.dataset.tone = "error"
})
