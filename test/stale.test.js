import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { findStaleGuides } from "../server/services/stale.js"

const guide = (title, extra) => `---\ntitle: ${title}\nresponsavel: Maria\n${extra}\n---\n\n## Objetivo\n`

test("lista guias com mais de 12 meses ou sem data válida, do mais antigo ao mais novo; ignora index.md", () => {
  const vault = mkdtempSync(join(tmpdir(), "palacio-docs-stale-"))
  const dir = join(vault, "01_Oficial", "05-POPs")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(vault, "01_Oficial", "index.md"), guide("Home", "ultima_revisao: 2020-01-01"))
  writeFileSync(join(dir, "index.md"), guide("Estante", ""))
  writeFileSync(join(dir, "treze.md"), guide("Treze meses", "ultima_revisao: 2025-11-04"))
  writeFileSync(join(dir, "onze.md"), guide("Onze meses", "ultima_revisao: 2026-01-04"))
  writeFileSync(join(dir, "sem-data.md"), guide('"Sem data"', ""))
  writeFileSync(join(dir, "invalida.md"), guide("Inválida", "ultima_revisao: {{date}}"))
  writeFileSync(join(dir, "antigo.md"), guide("Antigo", "ultima_revisao: '2024-03-01'"))

  const stale = findStaleGuides(vault, new Date("2026-12-04T12:00:00Z"))
  assert.deepEqual(
    stale.map((g) => [g.title, g.ultima_revisao]),
    [
      ["Inválida", null],
      ["Sem data", null],
      ["Antigo", "2024-03-01"],
      ["Treze meses", "2025-11-04"],
    ],
  )
  const treze = stale.find((g) => g.title === "Treze meses")
  assert.equal(treze.url, "/05-POPs/treze")
  assert.equal(treze.responsavel, "Maria")
})
