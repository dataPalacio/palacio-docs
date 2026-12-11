import test from "node:test"
import assert from "node:assert"
import { Element, ElementContent, Root } from "hast"
import { ticketText } from "./ticketText"

type Kid = ElementContent | string
const h = (tagName: string, properties: Element["properties"] = {}, ...kids: Kid[]): Element => ({
  type: "element",
  tagName,
  properties,
  children: kids.map((k) => (typeof k === "string" ? { type: "text", value: k } : k)),
})
const callout = (kind: string, title: string, body: string) =>
  h(
    "blockquote",
    { className: ["callout", kind], dataCallout: kind },
    h("div", { className: ["callout-title"] }, title),
    h("div", { className: ["callout-content"] }, h("p", {}, body)),
  )

const tree: Root = {
  type: "root",
  children: [
    h("h2", {}, "Objetivo"),
    h("p", {}, "Conectar a ", h("strong", {}, "VPN"), " no celular."),
    callout("interno", "Somente TI", "Servidor 10.0.0.5"),
    callout("warning", "Atenção", "Perde a sessão atual."),
    h(
      "ol",
      {},
      h("li", {}, "Abra o ", h("strong", {}, "OpenVPN"), ".", h("ul", {}, h("li", {}, "Resultado: tela inicial."))),
      h(
        "li",
        {},
        "Toque em ",
        h("a", { href: "/05-POPs/index" }, "POPs"),
        " ou ",
        h("a", { href: "https://exemplo.gov.br" }, "portal"),
        ".",
        h("img", { alt: "Tela final", src: "x.png" }),
      ),
    ),
    h(
      "table",
      {},
      h("thead", {}, h("tr", {}, h("th", {}, "Sintoma"), h("th", {}, "Ação"))),
      h("tbody", {}, h("tr", {}, h("td", {}, "Erro 5"), h("td", {}, "Reiniciar"))),
    ),
    h("h2", {}, "Documentações Relacionadas"),
    h("ul", {}, h("li", {}, h("a", { href: "/05-POPs/index" }, "Procedimentos"))),
  ],
}

test("texto do chamado: sem notas internas nem seção Relacionadas, com numeração", () => {
  const text = ticketText("VPN — Celular", tree)
  assert.doesNotMatch(text, /10\.0\.0\.5|Somente TI|Relacionadas|Procedimentos/)
  assert.match(text, /^VPN — Celular/)
  assert.match(text, /Atenção: Perde a sessão atual\./)
  assert.match(text, /1\. Abra o OpenVPN\.\n   - Resultado: tela inicial\./)
  assert.match(text, /2\. Toque em POPs ou portal \(https:\/\/exemplo\.gov\.br\)\.$/m)
  assert.doesNotMatch(text, /Tela final/)
  assert.match(text, /Sintoma \| Ação\nErro 5 \| Reiniciar/)
})

test("bloco interno e callout dentro de um item da lista não vazam", () => {
  const nested: Root = {
    type: "root",
    children: [
      h(
        "ol",
        {},
        h(
          "li",
          {},
          "Abra o instalador.",
          callout("interno", "Somente TI", "Servidor 10.0.0.5"),
          callout("warning", "Atenção", "Feche o navegador."),
        ),
      ),
    ],
  }
  const text = ticketText("T", nested)
  assert.doesNotMatch(text, /10\.0\.0\.5|Somente TI/)
  assert.match(text, /1\. Abra o instalador\.\n   Atenção: Feche o navegador\./)
})
