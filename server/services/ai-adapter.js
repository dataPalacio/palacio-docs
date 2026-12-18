import { extrairFrontmatter, lerCamposFrontmatter } from "./validator.js"

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
const MAX_TEXT_CHARS = 40_000
const TIMEOUT_MS = 30_000

export class AiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function mascararBase64(markdown) {
  const placeholders = []
  let texto = markdown.replace(
    /^(\[[^\]]+\]:[ \t]*<?)(data:image\/[a-z0-9+.-]+;base64,[A-Za-z0-9+/= \t]+)(>?[ \t]*)$/gim,
    (_m, pref, uri, suf) => {
      const token = `__PALACIO_IMG_B64_${placeholders.length + 1}__`
      placeholders.push({ token, original: uri })
      return `${pref}${token}${suf}`
    },
  )
  texto = texto.replace(/data:image\/[a-z0-9+.-]+;base64,[A-Za-z0-9+/= \t]+/gi, (uri) => {
    const token = `__PALACIO_IMG_B64_${placeholders.length + 1}__`
    placeholders.push({ token, original: uri })
    return token
  })
  return { texto, placeholders }
}

function restaurarBase64(markdown, placeholders) {
  let texto = markdown
  for (const { token, original } of placeholders) {
    texto = texto.replaceAll(token, original)
  }
  return texto
}

function extrairJsonResposta(bruto) {
  const limpo = String(bruto ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "")
  return JSON.parse(limpo)
}

/**
 * Adaptador opcional para revisão editorial via OpenRouter.
 * Fica desligado por padrão (só ativa se `enabled === true` e `apiKey` estiver definida).
 * Nunca grava arquivos nem publica: apenas devolve uma proposta estruturada para o importador validar.
 */
export function createAiAdapter({
  enabled = false,
  apiKey = "",
  model = "openai/gpt-4o-mini",
  fetchImpl = globalThis.fetch,
} = {}) {
  const isEnabled = Boolean(enabled && String(apiKey).trim())

  return {
    get enabled() {
      return isEnabled
    },

    get model() {
      return model
    },

    async adapt({ markdown, title = "", nivel = "N1", catalog = { tags: [], guides: [] }, allowRestricted = false }) {
      if (!isEnabled) {
        throw new AiError(503, "Adaptação com IA está desligada (configure OPENROUTER_ENABLED=true e OPENROUTER_API_KEY no .env).")
      }
      if (typeof markdown !== "string" || !markdown.trim()) {
        throw new AiError(400, "Envie o conteúdo Markdown antes de pedir adaptação com IA.")
      }
      const { fm } = extrairFrontmatter(markdown)
      const nivelOriginal = lerCamposFrontmatter(fm).nivel
      if ((nivel === "Admin" || nivelOriginal === "Admin") && !allowRestricted) {
        throw new AiError(
          400,
          "Este documento está marcado como Restrito Admin. Confirme explicitamente o envio para a API externa do OpenRouter antes de continuar.",
        )
      }

      const { texto: textoSemBase64, placeholders } = mascararBase64(markdown)
      if (textoSemBase64.length > MAX_TEXT_CHARS) {
        throw new AiError(413, `Texto muito longo para adaptação com IA (limite de ${MAX_TEXT_CHARS} caracteres).`)
      }

      const tagsExistentes = (catalog.tags ?? []).slice(0, 80).join(", ") || "(nenhuma ainda)"
      const guiasOficiais = (catalog.guides ?? []).slice(0, 80)
      const slugsValidos = new Set(guiasOficiais.map((g) => g.slug))
      const listaGuias =
        guiasOficiais.map((g) => `- ${g.slug}: ${g.title}`).join("\n") || "(nenhum guia oficial cadastrado)"

      const systemPrompt = [
        "Você é um editor técnico do portal Palacio Docs.",
        "Adapte o texto enviado para português (Brasil), claro, objetivo e escaneável, seguindo estas regras:",
        "- Nunca invente passos, telas ou fatos ausentes do texto original.",
        "- Não inclua cabeçalho YAML nem título `#` no corpo do Markdown (comece em `##`).",
        "- Preserve exatamente quaisquer marcadores __PALACIO_IMG_B64_N__ e referências de imagem existentes.",
        "- Use callouts Obsidian (`> [!tip]`, `> [!warning]`, `> [!danger]`, `> [!interno]`) quando fizer sentido e sem emojis.",
        "- Reaproveite tags já existentes no portal sempre que aplicável (minúsculas, sem acentos, separadas por hífen).",
        "- Em `related`, escolha APENAS slugs que existam na lista oficial fornecida; nunca invente slugs.",
        'Responda SOMENTE com um objeto JSON válido no formato: {"title":"...","description":"...","tags":["..."],"related":["..."],"markdown":"..."}.',
      ].join("\n")

      const userPrompt = [
        `Título sugerido: ${title || "(inferir do texto)"}`,
        `Tags já usadas no portal: ${tagsExistentes}`,
        `Guias oficiais disponíveis para Links Relacionados:\n${listaGuias}`,
        `Conteúdo original:\n\n${textoSemBase64}`,
      ].join("\n\n")

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
      let data
      try {
        const resp = await fetchImpl(OPENROUTER_URL, {
          method: "POST",
          signal: controller.signal,
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${String(apiKey).trim()}`,
            "x-title": "Palacio Docs",
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
          }),
        })
        if (!resp.ok) {
          throw new AiError(502, `OpenRouter retornou erro HTTP ${resp.status}.`)
        }
        data = await resp.json()
      } catch (err) {
        if (err instanceof AiError) throw err
        if (err?.name === "AbortError") throw new AiError(504, "Tempo esgotado ao aguardar resposta do OpenRouter.")
        throw new AiError(502, `Falha ao conectar ou ler resposta do OpenRouter: ${err.message}`)
      } finally {
        clearTimeout(timer)
      }

      const content = data?.choices?.[0]?.message?.content
      let parsed
      try {
        parsed = extrairJsonResposta(content)
      } catch {
        throw new AiError(502, "A resposta da IA não veio em JSON válido. Tente novamente ou importe sem IA.")
      }

      if (typeof parsed?.markdown !== "string" || !parsed.markdown.trim()) {
        throw new AiError(502, "A IA retornou conteúdo vazio ou inválido. Tente novamente ou importe sem IA.")
      }

      for (const { token } of placeholders) {
        if (!parsed.markdown.includes(token)) {
          throw new AiError(
            502,
            "A resposta da IA omitiu uma imagem embutida do texto original. Tente novamente ou importe sem IA.",
          )
        }
      }

      const adaptedMarkdown = restaurarBase64(parsed.markdown, placeholders).trim()

      // Garante que apenas slugs reais de 01_Oficial/ sejam sugeridos (nunca aceita links inventados pela IA).
      const related = Array.isArray(parsed?.related)
        ? [...new Set(parsed.related.map((s) => String(s).trim()).filter((s) => slugsValidos.has(s)))]
        : []

      const tags = Array.isArray(parsed?.tags)
        ? [...new Set(parsed.tags.map((t) => String(t).trim()).filter(Boolean))]
        : []

      return {
        title: String(parsed?.title ?? title).trim(),
        description: String(parsed?.description ?? "").trim(),
        tags,
        related,
        markdown: adaptedMarkdown,
        model,
      }
    },
  }
}
