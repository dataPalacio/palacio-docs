import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"
import style from "./styles/search.scss"
// @ts-ignore
import script from "./scripts/search.inline"
import { classNames } from "../util/lang"
import { i18n } from "../i18n"

export interface SearchOptions {
  enablePreview: boolean
}

const defaultOptions: SearchOptions = {
  enablePreview: true,
}

export default ((userOpts?: Partial<SearchOptions>) => {
  const Search: QuartzComponent = ({ displayClass, cfg }: QuartzComponentProps) => {
    const opts = { ...defaultOptions, ...userOpts }
    const searchPlaceholder = i18n(cfg.locale).components.search.searchBarPlaceholder
    return (
      <div class={classNames(displayClass, "search")}>
        <button type="button" class="search-button" aria-label="Abrir pesquisa (Ctrl+K)">
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 19.9 19.7">
            <g class="search-path" fill="none">
              <path stroke-linecap="square" d="M18.5 18.3l-5.4-5.4" />
              <circle cx="8" cy="8" r="7" />
            </g>
          </svg>
          <p>{i18n(cfg.locale).components.search.title}</p>
        </button>
        <div
          class="search-container"
          role="dialog"
          aria-modal="true"
          aria-label="Pesquisar no portal"
        >
          <div class="search-space">
            <div class="search-header">
              <svg
                class="search-header-icon"
                aria-hidden="true"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 19.9 19.7"
              >
                <g fill="none" stroke="currentColor" stroke-width="1.8">
                  <path stroke-linecap="square" d="M18.5 18.3l-5.4-5.4" />
                  <circle cx="8" cy="8" r="7" />
                </g>
              </svg>
              <input
                autocomplete="off"
                class="search-bar"
                name="search"
                type="search"
                role="combobox"
                aria-expanded="false"
                aria-autocomplete="list"
                aria-label={searchPlaceholder}
                placeholder="Digite o assunto, sintoma, código de erro ou #tag…"
              />
              <button
                type="button"
                class="search-clear"
                data-search-clear
                aria-label="Limpar busca"
                hidden
              >
                Limpar
              </button>
              <button
                type="button"
                class="search-close"
                data-search-close
                aria-label="Fechar pesquisa"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <div class="search-status" data-search-status role="status" aria-live="polite"></div>
            <div class="search-empty-hint" data-search-hint>
              <p>
                Busque por <strong>título</strong>, <strong>trecho do procedimento</strong>,{" "}
                <strong>código de erro</strong> ou comece com <code>#</code> para filtrar por
                palavra-chave (ex.: <code>#pop</code>, <code>#portal</code>).
              </p>
            </div>
            <div class="search-layout" data-preview={opts.enablePreview}></div>
            <div class="search-footer" aria-hidden="true">
              <span>
                <kbd>↑</kbd> <kbd>↓</kbd> navegar
              </span>
              <span>
                <kbd>Enter</kbd> abrir
              </span>
              <span>
                <kbd>Esc</kbd> fechar
              </span>
              <span>
                <kbd>#tag</kbd> filtrar por palavra-chave
              </span>
            </div>
          </div>
        </div>
      </div>
    )
  }

  Search.afterDOMLoaded = script
  Search.css = style

  return Search
}) satisfies QuartzComponentConstructor
