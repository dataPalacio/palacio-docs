import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync, cpSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { filtroPdfOficiais } from "../scripts/lib/pdf-oficiais.mjs"

test("perfil N1 só recebe PDFs de guias de 01_Oficial e nunca os de _pdf/rascunhos", () => {
  const raiz = mkdtempSync(join(tmpdir(), "palacio-pdf-"))
  try {
    mkdirSync(join(raiz, "01_Oficial", "05-POPs"), { recursive: true })
    writeFileSync(join(raiz, "01_Oficial", "05-POPs", "vpn.md"), "x")
    mkdirSync(join(raiz, "_pdf", "rascunhos"), { recursive: true })
    for (const f of ["vpn.pdf", "vpn-usuario.pdf", "sem-guia.pdf", "sem-guia-usuario.pdf", "notas.txt"]) writeFileSync(join(raiz, "_pdf", f), "x")
    // Rascunho de um guia que já é oficial: o slug bate, mas o arquivo está em rascunhos/.
    writeFileSync(join(raiz, "_pdf", "rascunhos", "vpn.pdf"), "rascunho")
    cpSync(join(raiz, "_pdf"), join(raiz, "out"), { recursive: true, filter: filtroPdfOficiais(raiz) })
    assert.deepEqual(readdirSync(join(raiz, "out")).sort(), ["vpn-usuario.pdf", "vpn.pdf"])
  } finally {
    rmSync(raiz, { recursive: true, force: true })
  }
})
