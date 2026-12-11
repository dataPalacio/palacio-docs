import test, { describe } from "node:test"
import assert from "node:assert"
import { parseCsv } from "./csv"

describe("parseCsv", () => {
  test("cabeçalho vira chave; campo vazio vira string vazia", () => {
    assert.deepStrictEqual(parseCsv("a,b,c\n1,,3\n"), [{ a: "1", b: "", c: "3" }])
  })

  test("aspas, vírgula interna, aspas escapadas e CRLF", () => {
    assert.deepStrictEqual(parseCsv('﻿nome,obs\r\n"Reader, DC","diz ""oi"""\r\n'), [
      { nome: "Reader, DC", obs: 'diz "oi"' },
    ])
  })

  test("ponto e vírgula do Excel pt-BR; vírgula dentro do campo fica intacta", () => {
    assert.deepStrictEqual(parseCsv("software;observacoes\r\n7-Zip;rápido, leve\r\n"), [
      { software: "7-Zip", observacoes: "rápido, leve" },
    ])
  })

  test("caminho de rede com barras invertidas fica intacto; linhas em branco são ignoradas", () => {
    const path = "\\\\servidor\\ti\\softwares\\"
    assert.deepStrictEqual(parseCsv(`p\n\n${path}\n`), [{ p: path }])
  })
})
