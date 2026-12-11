import { pathToRoot } from "../util/path"
import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"
import { classNames } from "../util/lang"

// A marca é servida por /_assets (público): o mesmo arquivo da tela de login e do painel admin.
const GauBrand: QuartzComponent = ({ fileData, displayClass }: QuartzComponentProps) => (
  <>
    {/* Na 404 há <base href="/">: o âncora levaria à Home. A página é curta, o link não faz falta. */}
    {fileData.slug !== "404" && (
      <a class="gau-skip" href="#conteudo" data-router-ignore>
        Pular para o conteúdo
      </a>
    )}
    <a
      class={classNames(displayClass, "gau-brand")}
      href={pathToRoot(fileData.slug!)}
      aria-label="Palacio Docs, página inicial"
    >
      <img
        class="gau-brand-seal"
        src="/_assets/logix-logo.jpg"
        alt="Palacio Docs"
        width={52}
        height={52}
        decoding="async"
      />
      <span class="gau-brand-text">
        <span class="gau-brand-title">Palacio Docs</span>
        <span class="gau-brand-subtitle">Base de Conhecimento</span>
      </span>
    </a>
  </>
)

export default (() => GauBrand) satisfies QuartzComponentConstructor
