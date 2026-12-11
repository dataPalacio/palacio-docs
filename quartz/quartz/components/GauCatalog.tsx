import { readFileSync } from "node:fs"
import path from "node:path"
import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"
import { parseCsv } from "../util/csv"
import { FullSlug, resolveRelative } from "../util/path"
// @ts-ignore
import script from "./scripts/gauCatalog.inline"

const FILTERS = [
  { key: "categoria", label: "Categoria" },
  { key: "licenca", label: "Licença" },
  { key: "instalacao_automatica", label: "Automática" },
] as const

const unique = (rows: Record<string, string>[], key: string) =>
  [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"))

// Ativado pelo frontmatter `catalogo: catalogo.csv`. O CSV é lido no build: a tabela já chega pronta no HTML.
const GauCatalog: QuartzComponent = ({ fileData }: QuartzComponentProps) => {
  const csvName = fileData.frontmatter?.catalogo
  if (typeof csvName !== "string") return null
  if (path.basename(csvName) !== csvName || !csvName.endsWith(".csv")) {
    throw new Error(
      `catalogo inválido em ${fileData.relativePath}: use só o nome de um .csv da mesma pasta`,
    )
  }

  const raw = readFileSync(path.join(path.dirname(fileData.filePath!), csvName))
  const utf8 = raw.toString("utf8")
  // "CSV (separado por vírgulas)" do Excel grava em Windows-1252: sem esse fallback os acentos viram "�".
  const rows = parseCsv(utf8.includes("�") ? raw.toString("latin1") : utf8)
  const folder = fileData.slug!.split("/").slice(0, -1).join("/")

  return (
    <section class="gau-catalog" aria-label="Catálogo de softwares homologados">
      <div class="gau-catalog-toolbar">
        <label class="gau-field gau-field-grow">
          <span class="gau-field-label">Buscar</span>
          <input
            class="gau-input"
            type="search"
            data-catalog-search
            placeholder="Nome, versão ou observação"
          />
        </label>
        {FILTERS.map(({ key, label }) => (
          <label class="gau-field">
            <span class="gau-field-label">{label}</span>
            <select class="gau-input" data-catalog-filter={key}>
              <option value="">Todas</option>
              {unique(rows, key).map((v) => (
                <option value={v}>{v}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p class="gau-catalog-count" data-catalog-count aria-live="polite">
        {rows.length} softwares
      </p>
      {/* O botão tem aria-label fixo: a troca para "Copiado" só é anunciada por esta região. */}
      <p class="gau-sr-only" data-copy-status aria-live="polite"></p>
      <div class="gau-table-wrap">
        <table class="data-table gau-catalog-table">
          <thead>
            <tr>
              <th scope="col">Software</th>
              <th scope="col">Versão</th>
              <th scope="col">Categoria</th>
              <th scope="col">Licença</th>
              <th scope="col">Instalação</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                data-search={[r.software, r.versao, r.observacoes, r.caminho_instalador]
                  .join(" ")
                  .toLowerCase()}
                data-categoria={r.categoria}
                data-licenca={r.licenca}
                data-instalacao_automatica={r.instalacao_automatica}
              >
                <td class="gau-cell-main">
                  <strong>{r.software}</strong>
                  {r.observacoes && <span class="gau-cell-note">{r.observacoes}</span>}
                  {r.pagina_tutorial && (
                    <a
                      class="internal gau-cell-link"
                      href={resolveRelative(
                        fileData.slug!,
                        `${folder}/${r.pagina_tutorial}` as FullSlug,
                      )}
                    >
                      Ver guia de instalação
                    </a>
                  )}
                </td>
                <td class="num" data-label="Versão">
                  {r.versao}
                </td>
                <td data-label="Categoria">{r.categoria}</td>
                <td data-label="Licença">{r.licenca}</td>
                <td class="gau-cell-install">
                  <span class={`gau-badge ${r.instalacao_automatica === "Sim" ? "is-yes" : "is-no"}`}>
                    {r.instalacao_automatica === "Sim" ? "Pacote gerenciado" : "Instalação manual"}
                  </span>
                  {r.caminho_instalador && (
                    <span class="gau-copy">
                      <code>
                        {/* Quebra de linha só depois das barras; a cópia usa data-copy, intacto. */}
                        {r.caminho_instalador
                          .split(/(?<=[\\/])/)
                          .flatMap((parte, i) => (i ? [<wbr />, parte] : [parte]))}
                      </code>
                      <button
                        type="button"
                        class="gau-copy-btn"
                        data-copy={r.caminho_instalador}
                        aria-label={`Copiar instalação de ${r.software}`}
                      >
                        Copiar
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
            <tr class="gau-catalog-empty" hidden>
              <td colSpan={5}>Nenhum software encontrado com esses filtros.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  )
}

GauCatalog.afterDOMLoaded = script
export default (() => GauCatalog) satisfies QuartzComponentConstructor
