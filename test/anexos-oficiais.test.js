import { test } from "node:test"
import assert from "node:assert/strict"
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { filtroAnexosOficiais } from "../scripts/lib/anexos-oficiais.mjs"

test("perfil N1 só recebe anexos referenciados por notas de 01_Oficial e nunca imagens de rascunhos/restrito", () => {
  const raiz = mkdtempSync(join(tmpdir(), "palacio-anexos-"))
  try {
    mkdirSync(join(raiz, "01_Oficial", "04-Procedimentos-POPs"), { recursive: true })
    mkdirSync(join(raiz, "00_Rascunhos"), { recursive: true })
    mkdirSync(join(raiz, "02_Restrito_Admin"), { recursive: true })
    mkdirSync(join(raiz, "_anexos", "rascunhos"), { recursive: true })
    mkdirSync(join(raiz, "_anexos", "interno"), { recursive: true })

    writeFileSync(
      join(raiz, "01_Oficial", "04-Procedimentos-POPs", "guia-oficial.md"),
      [
        "---",
        "title: Guia",
        "---",
        "",
        "![[print-oficial.png|Tela oficial|560]]",
        "Veja também [[diagrama.webp|Diagrama]] e ![Espaço](_anexos/print%20espaco.png).",
        "",
        "> [!interno] Só TI",
        "> ![[print-so-interno.png|Restrito|560]]",
        "",
        "```markdown",
        "![[print-em-codigo.png|Exemplo|560]]",
        "```",
        "",
      ].join("\n"),
    )
    writeFileSync(
      join(raiz, "00_Rascunhos", "rascunho.md"),
      "---\ntitle: Rascunho\n---\n\n![[print-rascunho.png|Tela em rascunho|560]]\n",
    )
    writeFileSync(
      join(raiz, "02_Restrito_Admin", "interno.md"),
      "---\ntitle: Interno\n---\n\n![[print-admin.png|Tela restrita|560]]\n",
    )

    for (const f of [
      "print-oficial.png",
      "diagrama.webp",
      "print espaco.png",
      "print-so-interno.png",
      "print-em-codigo.png",
      "print-rascunho.png",
      "print-admin.png",
      "solto.png",
    ]) {
      writeFileSync(join(raiz, "_anexos", f), "img")
    }
    writeFileSync(join(raiz, "_anexos", "rascunhos", "print-oficial.png"), "rascunho")
    // Colisão de basename em subpasta não referenciada não pode vazar para o N1.
    writeFileSync(join(raiz, "_anexos", "interno", "print-oficial.png"), "secreto")

    cpSync(join(raiz, "_anexos"), join(raiz, "out"), { recursive: true, filter: filtroAnexosOficiais(raiz) })
    assert.deepEqual(readdirSync(join(raiz, "out")).sort(), ["diagrama.webp", "print espaco.png", "print-oficial.png"])
  } finally {
    rmSync(raiz, { recursive: true, force: true })
  }
})
