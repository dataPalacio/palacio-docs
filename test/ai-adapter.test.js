import { test } from "node:test"
import assert from "node:assert/strict"
import { createAiAdapter } from "../server/services/ai-adapter.js"

test("adaptador de IA fica desligado por padrão e retorna 503 quando chamado", async () => {
  const ai = createAiAdapter()
  assert.equal(ai.enabled, false)
  await assert.rejects(() => ai.adapt({ markdown: "## Teste\nTexto." }), (err) => err.status === 503)
})

test("bloqueia envio de documento Restrito Admin sem confirmação explícita de privacidade", async () => {
  const ai = createAiAdapter({
    enabled: true,
    apiKey: "sk-or-teste",
    fetchImpl: async () => {
      throw new Error("não deveria chamar API externa sem confirmação")
    },
  })
  assert.equal(ai.enabled, true)
  await assert.rejects(
    () => ai.adapt({ markdown: "## Interno\nSegredo.", nivel: "Admin", allowRestricted: false }),
    (err) => err.status === 400,
  )
})

test("mascara base64 antes de enviar ao OpenRouter, restaura depois e filtra links inventados", async () => {
  let enviado = null
  const fakeFetch = async (_url, opts) => {
    enviado = JSON.parse(opts.body)
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "Software 2 — Como usar",
                description: "Passo a passo do Software 2.",
                tags: ["software", "operacao"],
                related: ["como-usar-software-1", "link-inventado-pela-ia"],
                markdown: "## Objetivo\nUsar o Software 2.\n\n![Tela](__PALACIO_IMG_B64_1__)",
              }),
            },
          },
        ],
      }),
    }
  }

  const ai = createAiAdapter({ enabled: true, apiKey: "sk-or-teste", model: "openai/gpt-4o-mini", fetchImpl: fakeFetch })
  const uri = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"
  const res = await ai.adapt({
    markdown: `# Software 2\nTexto.\n![Tela](${uri})`,
    catalog: { tags: ["software"], guides: [{ slug: "como-usar-software-1", title: "Software 1 — Como usar" }] },
  })

  // Base64 nunca é enviado para a API externa
  const corpoEnviado = JSON.stringify(enviado.messages)
  assert.ok(!corpoEnviado.includes("iVBORw0KGgo"), "base64 não deve vazar para a API externa")
  assert.ok(corpoEnviado.includes("__PALACIO_IMG_B64_1__"))

  // Base64 restaurado no retorno e link inventado descartado
  assert.ok(res.markdown.includes(uri))
  assert.deepEqual(res.related, ["como-usar-software-1"])
  assert.equal(res.title, "Software 2 — Como usar")
})

test("bloqueia se o frontmatter tiver nivel Admin mesmo com payload N1 e rejeita se IA omitir imagem base64", async () => {
  const aiDropImg = createAiAdapter({
    enabled: true,
    apiKey: "sk-or-teste",
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ title: "T", description: "D", tags: ["a"], related: [], markdown: "## Sem imagem" }) } }],
      }),
    }),
  })

  await assert.rejects(
    () => aiDropImg.adapt({ markdown: "---\nnivel: Admin\n---\nSegredo.", nivel: "N1", allowRestricted: false }),
    (err) => err.status === 400,
  )

  await assert.rejects(
    () =>
      aiDropImg.adapt({
        markdown: "![Tela](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB)",
        nivel: "N1",
      }),
    (err) => err.status === 502,
  )
})
