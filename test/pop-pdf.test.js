import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync } from "node:fs"

// As dependências do gerador ficam isoladas em scripts/pop (npm install --prefix scripts/pop).
const semDeps = !existsSync(new URL("../scripts/pop/node_modules/marked", import.meta.url))
const carregar = () => import("../scripts/pop/gerar-pdf.mjs")

const POP = `## Objetivo
Texto ==destacado== e %%comentário oculto%% fim.

> [!interno]
> Servidor 10.0.0.5 só para a TI.

> [!tip] Verificação
> Deu certo.

## Documentações Relacionadas
- [[05-POPs/index|Procedimentos Padrão (POPs)]]
`

test("converte ==destaque== em <mark> e remove %%comentário%%", { skip: semDeps }, async () => {
  const { converterInline } = await carregar()
  assert.equal(converterInline("a ==b c== d %%x%%e"), "a <mark>b c</mark> d e")
  assert.equal(converterInline("if (a === b)"), "if (a === b)")
})

test("versão TI mantém o bloco interno com o título Somente TI e os links", { skip: semDeps }, async () => {
  const { corpoParaHtml } = await carregar()
  const html = corpoParaHtml(POP, null, [], "ti")
  assert.match(html, /callout-interno/)
  assert.match(html, /Somente TI/)
  assert.match(html, /10\.0\.0\.5/)
  assert.match(html, /Documentações Relacionadas/)
  assert.match(html, /<mark>destacado<\/mark>/)
  assert.doesNotMatch(html, /comentário oculto|==/)
})

test("imagem dentro de callout é convertida, não fica como texto", { skip: semDeps }, async () => {
  const { corpoParaHtml } = await carregar()
  const avisos = []
  const html = corpoParaHtml("> [!tip] Verificação\n> Veja:\n> ![[falta.png|Tela final|420]]\n", null, avisos)
  assert.match(html, /callout-tip[\s\S]*img-pendente[\s\S]*falta\.png/)
  assert.doesNotMatch(html, /!\[\[|420/)
  assert.deepEqual(avisos, ["imagem não encontrada: falta.png"])
})

test("versão do usuário remove o bloco interno, os links e os metadados", { skip: semDeps }, async () => {
  const { corpoParaHtml, montarHtml } = await carregar()
  const corpoHtml = corpoParaHtml(POP, null, [], "usuario")
  assert.doesNotMatch(corpoHtml, /10\.0\.0\.5|Somente TI|Documentações Relacionadas/)
  assert.match(corpoHtml, /Verificação/)
  const fm = { title: "T", responsavel: "Equipe de Documentacao", tags: ["vpn"], nivel: "N1" }
  const doc = montarHtml({ fm, corpoHtml, perfil: "usuario" })
  assert.match(doc, /<body class="usuario">/)
  assert.doesNotMatch(doc, /Responsável|class="tags"/)
  assert.match(montarHtml({ fm, corpoHtml, perfil: "ti" }), /Responsável/)
})
