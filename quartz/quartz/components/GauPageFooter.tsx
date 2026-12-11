import { basename } from "node:path"
import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"
import { ticketText } from "../util/ticketText"
// @ts-ignore
import script from "./scripts/gauFooter.inline"

const formatDate = (value: unknown) => {
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("pt-BR", {
        timeZone: "UTC",
        day: "2-digit",
        month: "long",
        year: "numeric",
      })
}

// Rodapé global: metadados do frontmatter, "Copiar para chamado" e "Reportar ou sugerir melhoria" (POST /api/reports).
const GauPageFooter: QuartzComponent = ({ fileData, tree }: QuartzComponentProps) => {
  const slug = fileData.slug ?? ""
  if (slug === "404" || slug.startsWith("tags/")) return null

  const fm: Record<string, any> = fileData.frontmatter ?? {}
  const meta = [
    ["Última revisão", fm.ultima_revisao && formatDate(fm.ultima_revisao)],
    ["Responsável", fm.responsavel],
    ["Nível", fm.nivel],
  ].filter(([, v]) => v) as [string, string][]

  // Guia = qualquer página que não seja índice de estante/pasta.
  const isGuide = basename(slug) !== "index"
  const title = String(fm.title ?? slug)

  return (
    <footer class="gau-page-footer">
      {meta.length > 0 && (
        <dl class="gau-meta">
          {meta.map(([label, value]) => (
            <div>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div class="gau-actions">
        {isGuide && (
          <button
            type="button"
            class="gau-btn-tertiary"
            data-ticket-copy
            data-ticket={ticketText(title, tree as any)}
          >
            Copiar para chamado
          </button>
        )}
        <button type="button" class="gau-btn-tertiary" data-report-open>
          Reportar ou sugerir melhoria
        </button>
      </div>
      <dialog class="gau-report ds-card" data-report-dialog aria-labelledby="gau-report-title">
        <form method="dialog" data-report-form data-page-title={title}>
          <h2 id="gau-report-title">Reportar ou sugerir melhoria</h2>
          <p class="gau-report-page">{title}</p>

          <fieldset class="gau-report-group">
            <legend class="gau-field-label">Algo está desatualizado? (envio em 1 clique)</legend>
            <div class="gau-report-reasons">
              <button type="submit" class="gau-btn-tertiary" name="reason" value="passo">
                Um passo mudou
              </button>
              <button type="submit" class="gau-btn-tertiary" name="reason" value="tela">
                A tela está diferente
              </button>
              <button type="submit" class="gau-btn-tertiary" name="reason" value="link">
                Link ou arquivo quebrado
              </button>
              <button type="submit" class="gau-btn-tertiary" name="reason" value="outro">
                Outro motivo
              </button>
            </div>
          </fieldset>

          <fieldset class="gau-report-group">
            <legend class="gau-field-label">Quer sugerir uma melhoria ou comentar o tópico?</legend>
            <div class="gau-report-reasons">
              <button type="submit" class="gau-btn-tertiary is-suggestion" name="reason" value="melhoria">
                Sugestão de melhoria
              </button>
              <button type="submit" class="gau-btn-tertiary is-suggestion" name="reason" value="comentario">
                Comentário geral
              </button>
            </div>
          </fieldset>

          <label class="gau-field">
            <span class="gau-field-label">
              Mensagem (opcional nos 3 primeiros motivos; obrigatória em "Outro motivo", "Sugestão" e "Comentário")
            </span>
            <textarea
              class="gau-input"
              name="comment"
              rows={3}
              maxLength={1000}
              placeholder="Ex.: incluir o atalho de teclado no passo 2, ou avisar que o menu mudou na versão nova."
            ></textarea>
          </label>
          <p class="gau-report-status" data-report-status role="status"></p>
          <div class="gau-report-actions">
            <button type="button" class="gau-btn-tertiary" data-report-cancel>
              Cancelar
            </button>
          </div>
        </form>
      </dialog>
    </footer>
  )
}

GauPageFooter.afterDOMLoaded = script
export default (() => GauPageFooter) satisfies QuartzComponentConstructor
