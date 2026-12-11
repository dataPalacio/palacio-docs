import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"
import { classNames } from "../util/lang"
// @ts-ignore
import script from "./scripts/gauUser.inline"

// Preenchido no navegador via /api/auth/me; fica oculto quando o portal roda sem o servidor (npm run preview).
const GauUser: QuartzComponent = ({ displayClass }: QuartzComponentProps) => (
  <div class={classNames(displayClass, "gau-user")} data-gau-user hidden>
    <div class="gau-user-id">
      <span class="gau-user-avatar" aria-hidden="true" data-gau-user-initials></span>
      <span class="gau-user-name" data-gau-user-name></span>
      <span class="gau-user-badge" data-gau-user-badge></span>
    </div>
    <div class="gau-user-actions">
      <a class="gau-user-link" href="/admin" data-router-ignore data-gau-admin-link hidden>
        Painel Admin
      </a>
      <form method="post" action="/api/auth/logout">
        <button class="gau-user-link" type="submit">
          Sair
        </button>
      </form>
    </div>
  </div>
)

GauUser.afterDOMLoaded = script
export default (() => GauUser) satisfies QuartzComponentConstructor
