import { existsSync } from "node:fs"
import { basename, join } from "node:path"
import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"

// Ações minimalistas no canto superior direito do guia: download direto dos PDFs e botão de favoritar.
const GauPageActions: QuartzComponent = ({ ctx, fileData }: QuartzComponentProps) => {
  const slug = fileData.slug ?? ""
  if (slug === "404" || slug.startsWith("tags/") || basename(slug) === "index") return null

  const title = String(fileData.frontmatter?.title ?? slug)
  const name = basename(fileData.relativePath ?? "", ".md")
  const pdfs = [
    {
      file: `${name}.pdf`,
      label: "PDF Suporte",
      hint: "Baixar PDF completo, com notas internas",
      tone: "suporte",
    },
    {
      file: `${name}-usuario.pdf`,
      label: "PDF Usuário",
      hint: "Baixar PDF limpo, para enviar ao usuário final",
      tone: "usuario",
    },
  ].filter((p) => name && existsSync(join(ctx.argv.directory, "_pdf", p.file)))

  return (
    <div class="gau-top-actions" aria-label="Ações rápidas do guia">
      {pdfs.map((p) => (
        <a
          class={`gau-btn-action gau-btn-pdf is-${p.tone}`}
          href={`/_pdf/${p.file}`}
          download={p.file}
          title={p.hint}
          data-router-ignore
        >
          <svg
            aria-hidden="true"
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          <span>{p.label}</span>
        </a>
      ))}
      <button
        type="button"
        class="gau-btn-action gau-btn-fav"
        data-fav-toggle
        data-fav-title={title}
        title="Fixar guia nos favoritos da Home"
        aria-pressed="false"
      >
        <svg
          aria-hidden="true"
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
        <span data-fav-label>Favoritar</span>
      </button>
    </div>
  )
}

export default (() => GauPageActions) satisfies QuartzComponentConstructor
