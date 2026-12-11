import { QuartzComponent, QuartzComponentConstructor } from "./types"
// @ts-ignore
import script from "./scripts/gauLightbox.inline"

// Ampliação das imagens do documento. O script só ativa o que está dentro de <article>.
const GauLightbox: QuartzComponent = () => (
  <dialog class="gau-lightbox" data-lightbox aria-label="Imagem ampliada">
    <button type="button" class="gau-lightbox-close" data-lightbox-close aria-label="Fechar">
      ×
    </button>
    <button type="button" class="gau-lightbox-nav" data-lightbox-prev aria-label="Imagem anterior">
      ‹
    </button>
    <figure>
      <img alt="" data-lightbox-img />
      <figcaption>
        <span data-lightbox-caption></span>
        <span class="gau-lightbox-count" data-lightbox-count></span>
      </figcaption>
    </figure>
    <button type="button" class="gau-lightbox-nav" data-lightbox-next aria-label="Próxima imagem">
      ›
    </button>
  </dialog>
)

GauLightbox.afterDOMLoaded = script
export default (() => GauLightbox) satisfies QuartzComponentConstructor
