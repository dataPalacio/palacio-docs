"""Utilitários da skill docs-formatar.

  extrair <origem.md|origem.pdf> [...] --saida DIR       extrai as imagens (base64 do Markdown, imagens do PDF)
  validar <nota.md> --vault DIR                           confere uma nota contra as regras do vault Palacio Docs
  auditar --vault DIR [--pasta SUBPASTA] [--json]         faz varredura geral de formatação, links e pendências
  autoteste                                               roda as checagens internas deste script

Rode com `python -I` quando a origem vier de Downloads (arquivo não confiável).
"""

import argparse
import base64
import io
import json
import re
import sys
from datetime import date
from pathlib import Path

DATA_URI = re.compile(r"data:image/(\w+);base64,([A-Za-z0-9+/=\s]+)")
EMBED = re.compile(r"!\[\[([^|\]]+)(?:\|([^|\]]*))?(?:\|(\d+))?\]\]")
WIKILINK = re.compile(r"(?<!!)\[\[([^\]\n]+)\]\]")
CAMPOS = ("title", "description", "tags", "nivel", "responsavel", "ultima_revisao")
CAMPOS_INDEX = ("title", "description")
YAML_PERIGOSO = re.compile(r"^(title|description|responsavel):\s*[\[{#:@]", re.M)
EMOJI = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF]")
# Bloco "> [!interno]" e as linhas ">" seguintes: some da vers\u00E3o do usu\u00E1rio.
INTERNO = re.compile(r"^>\s*\[!interno\][^\n]*\n(?:>[^\n]*(?:\n|$))*", re.M | re.I)
# Item de troubleshooting em accordion: "> [!faq]- Sintoma" + corpo. Item longo desestimula a leitura sob pressão.
FAQ = re.compile(r"^>\s*\[!(?:faq|question|help)\][+-]?[^\n]*\n((?:>[^\n]*(?:\n|$))*)", re.M | re.I)
FAQ_MAX = 500
SENSIVEL = {
    "endere\u00E7o IP": re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"),
    "caminho de rede": re.compile(r"\\\\[\w.-]+\\"),
}
AREAS_ORDEM = ("01_Oficial", "00_Rascunhos", "02_Restrito_Admin")
PASTAS_IGNORADAS = {"_templates", "_anexos"}
EXT_IMAGEM = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
PENDENTE_TAG = re.compile(r"\[PENDENTE[^\]]*\]", re.I)
PENDENTE_MARCADOR = re.compile(r"\b(?:TODO|TBD|FIXME|XXX)\b")
CABECALHO_MD = re.compile(r"^(#{2,6})\s+(.+?)\s*$")
FENCE = re.compile(r"^(\s*)(`{3,}|~{3,})(.*)$")
INLINE_CODE = re.compile(r"`[^`\n]+`")
NOME_ARQUIVO_VALIDO = re.compile(r"^[a-z0-9][a-z0-9-]*\.md$")
CONFLITO_DRIVE = re.compile(r"\(\d+\)\.md$")


def _tamanho(dados):
    try:
        from PIL import Image

        return Image.open(io.BytesIO(dados)).size
    except Exception:
        return (0, 0)


def extrair(origens, saida):
    saida.mkdir(parents=True, exist_ok=True)
    itens = []
    for origem in origens:
        imagens = []
        if origem.suffix.lower() == ".pdf":
            import fitz  # PyMuPDF

            doc = fitz.open(origem)
            for pagina, page in enumerate(doc, 1):
                for img in page.get_images(full=True):
                    x = doc.extract_image(img[0])
                    imagens.append((pagina, x["ext"], x["image"]))
        else:
            texto = origem.read_text(encoding="utf-8")
            for m in DATA_URI.finditer(texto):
                imagens.append((None, m.group(1).replace("jpeg", "jpg"), base64.b64decode(m.group(2))))
        for n, (pagina, ext, dados) in enumerate(imagens, 1):
            arq = saida / f"{origem.suffix[1:].lower()}-{n:02d}.{ext}"
            arq.write_bytes(dados)
            w, h = _tamanho(dados)
            itens.append({
                "arquivo": str(arq), "origem": origem.name, "ordem": n, "pagina": pagina,
                "largura": w, "altura": h,
                # Faixa larga e baixa = timbre/cabeçalho institucional, não é print do procedimento.
                "provavel_timbre": bool(h and w / h > 4),
            })
    print(json.dumps(itens, ensure_ascii=False, indent=2))


def _mascarar_codigo(texto):
    """Substitui o conteúdo de blocos de código cercados por linhas vazias, preservando números de linha."""
    linhas = texto.splitlines()
    resultado = []
    aberto_char = None
    aberto_len = 0
    tem_mermaid = False
    for linha in linhas:
        m = FENCE.match(linha)
        if aberto_char is None:
            if m:
                cerca = m.group(2)
                info = m.group(3).strip().lower()
                aberto_char = cerca[0]
                aberto_len = len(cerca)
                if info.startswith("mermaid"):
                    tem_mermaid = True
                resultado.append("")
            else:
                resultado.append(linha)
        else:
            if m and m.group(2)[0] == aberto_char and len(m.group(2)) >= aberto_len and not m.group(3).strip():
                aberto_char = None
                aberto_len = 0
            resultado.append("")
    return "\n".join(resultado), tem_mermaid


def _sem_inline_code(texto):
    return INLINE_CODE.sub("", texto)


def _extrair_frontmatter(texto):
    m = re.match(r"^---\r?\n(.*?)\r?\n---(?:\r?\n|$)", texto, re.S)
    if not m:
        return None, texto, 1
    offset_corpo = texto[:m.end()].count("\n") + 1
    return m.group(1), texto[m.end():], offset_corpo


def validar(nota, vault):
    texto = nota.read_text(encoding="utf-8")
    erros, avisos = [], []
    fm, corpo, _ = _extrair_frontmatter(texto)
    if fm is None:
        return ["sem cabeçalho YAML (--- no topo)"], avisos

    campos_obrigatorios = CAMPOS_INDEX if nota.name.lower() == "index.md" else CAMPOS
    for campo in campos_obrigatorios:
        if not re.search(rf"^{campo}:", fm, re.M):
            erros.append(f"cabeçalho sem `{campo}`")
    if YAML_PERIGOSO.search(fm):
        erros.append("valor do cabeçalho começa com [ { # : @ sem aspas")
    rev = re.search(r"^ultima_revisao:\s*(\S+)", fm, re.M)
    if rev:
        try:
            date.fromisoformat(rev.group(1))
        except ValueError:
            erros.append("ultima_revisao fora do formato AAAA-MM-DD")
    nivel = re.search(r"^nivel:\s*(\S+)", fm, re.M)
    if nivel and nivel.group(1) not in ("N1", "Admin"):
        erros.append("nivel deve ser N1 ou Admin")
    versao = re.search(r"^versao_usuario:\s*(\S+)", fm, re.M)
    if versao and versao.group(1) not in ("true", "false"):
        erros.append("versao_usuario deve ser true ou false")
    if versao and versao.group(1) == "true":
        visivel = INTERNO.sub("", corpo)
        for nome, padrao in SENSIVEL.items():
            if padrao.search(visivel):
                avisos.append(f"versao_usuario: {nome} fora de bloco > [!interno]; confirme se o usuário final pode ver")
    for tag in re.findall(r"^\s+-\s+(\S+)", fm, re.M):
        if tag != tag.lower() or re.search(r"[^a-z0-9-]", tag):
            erros.append(f"tag `{tag}`: use minúsculas, sem acento, hífen no lugar de espaço")

    corpo_sem_bloco, tem_mermaid = _mascarar_codigo(corpo)
    corpo_sem_codigo = _sem_inline_code(corpo_sem_bloco)
    texto_sem_codigo = fm + "\n" + corpo_sem_codigo
    for item in FAQ.findall(corpo_sem_bloco):
        tamanho = len(re.sub(r"^>\s?", "", item, flags=re.M).strip())
        if tamanho > FAQ_MAX:
            avisos.append(f"item de troubleshooting com {tamanho} caracteres (máx. {FAQ_MAX}): resuma em Causa provável → Ação")

    if re.search(r"\[[^\]\n]*(Seu Nome|Nome d|Resumo curto|ex:)[^\]\n]*\]", texto_sem_codigo):
        erros.append("sobrou texto de modelo entre colchetes")
    if "{{date}}" in texto_sem_codigo:
        erros.append("sobrou {{date}} do modelo")
    if "data:image" in texto:
        erros.append("imagem em base64 no texto: salve em _anexos/ e use ![[arquivo.png|descrição|largura]]")
    if re.search(r"!\[[^\]]*\](\((?!https?:)|\[)", corpo_sem_codigo):
        erros.append("imagem em sintaxe Markdown ![](...): use ![[arquivo.png|descrição|largura]]")
    if re.search(r"^#\s", corpo_sem_bloco, re.M):
        erros.append("título # no corpo: o título vem do `title` do cabeçalho; comece em ##")
    if re.search(r"\\[+\-*_#.()!]", corpo_sem_codigo):
        avisos.append("escapes de exportação (\\+, \\-, \\( ...) sobrando no texto")
    if re.search(r"\{#[^}]*\}", corpo_sem_codigo):
        erros.append("âncora {#...} do Google Docs sobrando")
    if EMOJI.search(corpo_sem_codigo):
        avisos.append("emoji no corpo: o portal usa callouts, não emoji")
    if tem_mermaid:
        erros.append("Mermaid não renderiza na intranet")
    anexos = vault / "_anexos"
    for arq, alt, _ in EMBED.findall(corpo_sem_codigo):
        if Path(arq).suffix.lower() in EXT_IMAGEM:
            if not (anexos / arq).is_file():
                erros.append(f"imagem `{arq}` não existe em _anexos/")
            if not (alt or "").strip():
                erros.append(f"imagem `{arq}` sem descrição (texto lido por leitor de tela)")
    if re.search(r"\[\[(00_Rascunhos|02_Restrito_Admin)/", corpo_sem_codigo) and "01_Oficial" in nota.parts:
        erros.append("documento oficial linkando rascunho/restrito (link quebrado para o N1)")
    return erros, avisos


def _area_da_nota(rel_path):
    partes = rel_path.parts
    return partes[0] if partes else ""


def _ignorar_caminho(rel_path):
    for parte in rel_path.parts[:-1]:
        if parte in PASTAS_IGNORADAS or parte.startswith("."):
            return True
    return rel_path.name.startswith(".")


def _indexar_vault(vault):
    """Indexa notas e anexos do vault para resolução de wikilinks no padrão Obsidian/Quartz."""
    por_caminho = {}  # caminho normalizado sem .md -> set(areas)
    por_stem = {}     # nome do arquivo sem .md -> set(areas)
    caminhos_notas = []

    for arq in vault.rglob("*.md"):
        rel = arq.relative_to(vault)
        if _ignorar_caminho(rel):
            continue
        area = _area_da_nota(rel)
        chave_rel = rel.with_suffix("").as_posix().lower()
        por_caminho.setdefault(chave_rel, set()).add(area)
        caminhos_notas.append((chave_rel, area))
        if len(rel.parts) > 1:
            sem_area = Path(*rel.parts[1:]).with_suffix("").as_posix().lower()
            por_caminho.setdefault(sem_area, set()).add(area)
        stem = rel.stem.lower()
        por_stem.setdefault(stem, set()).add(area)

    anexos = set()
    pasta_anexos = vault / "_anexos"
    if pasta_anexos.is_dir():
        for arq in pasta_anexos.rglob("*"):
            if arq.is_file():
                anexos.add(arq.relative_to(pasta_anexos).as_posix().lower())
                anexos.add(arq.name.lower())

    return {
        "por_caminho": por_caminho,
        "por_stem": por_stem,
        "caminhos_notas": caminhos_notas,
        "anexos": anexos,
    }


def _resolver_wikilink(alvo_bruto, indice):
    """Retorna o conjunto de áreas onde o alvo existe, ou None se não existir."""
    # Remove alias (com suporte a \| em tabelas Markdown) e âncora #seção
    alvo = re.split(r"\\?\||#", alvo_bruto, maxsplit=1)[0].strip()
    if not alvo:
        return {"_self"}  # link apenas para âncora na própria nota ([[#Seção]])

    norm = alvo.replace("\\", "/").strip("/")
    if norm.startswith("./"):
        norm = norm[2:]
    norm_lower = norm.lower()

    # Anexo explícito (ex.: [[arquivo.pdf]] ou [[print.png]])
    if Path(norm_lower).suffix and Path(norm_lower).suffix != ".md":
        if norm_lower in indice["anexos"] or Path(norm_lower).name in indice["anexos"]:
            return {"_anexo"}
        return None

    if norm_lower.endswith(".md"):
        norm_lower = norm_lower[:-3]

    if norm_lower in indice["por_caminho"]:
        return indice["por_caminho"][norm_lower]

    if "/" not in norm_lower:
        return indice["por_stem"].get(norm_lower)

    # Tentativa por sufixo de caminho (comportamento de shortest-path do Obsidian/Quartz)
    sufixo = "/" + norm_lower
    areas = {area for chave, area in indice["caminhos_notas"] if chave.endswith(sufixo)}
    return areas or None


def _checar_wikilinks(nota, corpo, offset_linha, area_atual, indice):
    erros = []
    corpo_sem_bloco, _ = _mascarar_codigo(corpo)
    for idx, linha in enumerate(corpo_sem_bloco.splitlines(), offset_linha):
        linha_limpa = _sem_inline_code(linha)
        for m in WIKILINK.finditer(linha_limpa):
            conteudo = m.group(1).strip()
            alvo_exibicao = re.split(r"\\?\|", conteudo, maxsplit=1)[0].strip()
            areas_destino = _resolver_wikilink(conteudo, indice)
            if areas_destino is None:
                erros.append(f"linha {idx}: link interno quebrado `[[{alvo_exibicao}]]`")
            elif (
                area_atual == "01_Oficial"
                and "_self" not in areas_destino
                and "_anexo" not in areas_destino
                and "01_Oficial" not in areas_destino
            ):
                erros.append(
                    f"linha {idx}: link `[[{alvo_exibicao}]]` aponta apenas para rascunho/restrito (quebrado para o N1)"
                )
    return erros


def _checar_pendencias(corpo, offset_linha):
    pendencias = []
    corpo_sem_bloco, _ = _mascarar_codigo(corpo)

    # 1. Marcações explícitas ([PENDENTE...], TODO, TBD, FIXME, XXX)
    for idx, linha in enumerate(corpo_sem_bloco.splitlines(), offset_linha):
        linha_limpa = _sem_inline_code(linha)
        for m in PENDENTE_TAG.finditer(linha_limpa):
            pendencias.append({
                "linha": idx,
                "tipo": "pendente",
                "trecho": m.group(0).strip(),
            })
        for m in PENDENTE_MARCADOR.finditer(linha_limpa):
            trecho = linha_limpa.strip()
            if len(trecho) > 90:
                trecho = trecho[:87] + "..."
            pendencias.append({
                "linha": idx,
                "tipo": "marcador",
                "trecho": f"{m.group(0)} — {trecho}",
            })

    # 2. Seções vazias (título ##..###### seguido de outro título de nível <= ou fim do arquivo)
    linhas_orig = corpo.splitlines()
    linhas_mascaradas = corpo_sem_bloco.splitlines()
    cabecalhos = []
    for i, linha in enumerate(linhas_mascaradas):
        m = CABECALHO_MD.match(linha)
        if m:
            cabecalhos.append((i, len(m.group(1)), m.group(2).strip()))

    for pos, (linha_idx, nivel, titulo) in enumerate(cabecalhos):
        limite = len(linhas_orig)
        proximo_e_subsecao = False
        if pos + 1 < len(cabecalhos):
            prox_idx, prox_nivel, _ = cabecalhos[pos + 1]
            limite = prox_idx
            proximo_e_subsecao = prox_nivel > nivel

        tem_conteudo = False
        for j in range(linha_idx + 1, limite):
            trecho = linhas_orig[j].strip()
            if not trecho:
                continue
            if trecho.startswith("<!--") and trecho.endswith("-->"):
                continue
            tem_conteudo = True
            break

        if not tem_conteudo and not proximo_e_subsecao:
            pendencias.append({
                "linha": offset_linha + linha_idx,
                "tipo": "secao_vazia",
                "trecho": f"seção vazia: {'#' * nivel} {titulo}",
            })

    pendencias.sort(key=lambda item: (item["linha"], item["tipo"]))
    return pendencias


def _checar_pdfs(vault, nota):
    """Guia com `versao_usuario: true` precisa dos dois PDFs em _pdf/ (o portal só mostra o link do que existir)."""
    avisos = []
    for sufixo, rotulo in (("", "PDF Suporte"), ("-usuario", "PDF Usuário")):
        if not (vault / "_pdf" / f"{nota.stem}{sufixo}.pdf").exists():
            avisos.append(f"{rotulo} ausente em _pdf/{nota.stem}{sufixo}.pdf: gere com `npm run pop:pdf -- <caminho do .md>`")
    return avisos


def auditar(vault, pasta=None):
    vault = vault.resolve()
    if not vault.is_dir():
        raise FileNotFoundError(f"Pasta do vault não encontrada: {vault}")

    indice = _indexar_vault(vault)

    if pasta:
        alvo = (vault / pasta).resolve()
        if not alvo.exists():
            raise FileNotFoundError(f"Subpasta não encontrada no vault: {pasta}")
        candidatos = [alvo] if alvo.is_file() else list(alvo.rglob("*.md"))
    else:
        candidatos = list(vault.rglob("*.md"))

    notas = []
    for arq in candidatos:
        rel = arq.relative_to(vault)
        if _ignorar_caminho(rel):
            continue
        if not pasta and _area_da_nota(rel) not in AREAS_ORDEM:
            continue
        notas.append((arq, rel))

    def _chave_ordem(item):
        _, rel = item
        area = _area_da_nota(rel)
        prioridade = AREAS_ORDEM.index(area) if area in AREAS_ORDEM else len(AREAS_ORDEM)
        return (prioridade, rel.as_posix().lower())

    notas.sort(key=_chave_ordem)

    resumo_por_area = {}
    arquivos = []

    for arq, rel in notas:
        area = _area_da_nota(rel)
        texto = arq.read_text(encoding="utf-8")
        fm, corpo, offset_linha = _extrair_frontmatter(texto)

        erros, avisos = validar(arq, vault)
        erros_links = _checar_wikilinks(arq, corpo, offset_linha, area, indice)
        if erros_links:
            # Remove a mensagem genérica sem número de linha quando o validador de links já detalhou
            erros = [e for e in erros if not e.startswith("documento oficial linkando rascunho/restrito")]
            erros.extend(erros_links)

        pendencias = _checar_pendencias(corpo, offset_linha)

        if area == "01_Oficial" and fm and re.search(r"^versao_usuario:\s*true", fm, re.M):
            avisos.extend(_checar_pdfs(vault, arq))

        if CONFLITO_DRIVE.search(arq.name):
            erros.append(f"nome `{arq.name}` indica conflito de sincronização do Google Drive")
        elif not NOME_ARQUIVO_VALIDO.match(arq.name):
            avisos.append(f"nome `{arq.name}` fora do padrão (use minúsculas, sem acento e hífens)")

        rev_m = re.search(r"^ultima_revisao:\s*(\S+)", fm, re.M) if fm else None
        draft_m = re.search(r"^draft:\s*(true|false)", fm, re.M) if fm else None

        reg = {
            "arquivo": rel.as_posix(),
            "area": area,
            "ultima_revisao": rev_m.group(1) if rev_m else None,
            "draft": bool(draft_m and draft_m.group(1) == "true"),
            "erros": erros,
            "pendencias": pendencias,
            "avisos": avisos,
        }
        arquivos.append(reg)

        st = resumo_por_area.setdefault(
            area,
            {"arquivos": 0, "com_problemas": 0, "erros": 0, "pendencias": 0, "avisos": 0},
        )
        st["arquivos"] += 1
        if erros or pendencias or avisos:
            st["com_problemas"] += 1
        st["erros"] += len(erros)
        st["pendencias"] += len(pendencias)
        st["avisos"] += len(avisos)

    resumo_geral = {
        "arquivos": len(arquivos),
        "com_problemas": sum(1 for a in arquivos if a["erros"] or a["pendencias"] or a["avisos"]),
        "erros": sum(len(a["erros"]) for a in arquivos),
        "pendencias": sum(len(a["pendencias"]) for a in arquivos),
        "avisos": sum(len(a["avisos"]) for a in arquivos),
    }

    return {
        "vault": str(vault),
        "filtro_pasta": pasta,
        "resumo_geral": resumo_geral,
        "resumo_por_area": resumo_por_area,
        "arquivos": arquivos,
    }


def _imprimir_auditoria(resultado):
    rg = resultado["resumo_geral"]
    print("=== Auditoria Palacio Docs ===")
    if resultado["filtro_pasta"]:
        print(f"Escopo: {resultado['filtro_pasta']}")
    print(
        f"Total: {rg['arquivos']} arquivo(s) | "
        f"{rg['erros']} erro(s) | {rg['pendencias']} pendência(s) | {rg['avisos']} aviso(s)"
    )
    print()

    if resultado["resumo_por_area"]:
        print("Resumo por área:")
        for area, st in resultado["resumo_por_area"].items():
            print(
                f"  - {area}: {st['arquivos']} arquivo(s) | "
                f"{st['erros']} erro(s) | {st['pendencias']} pendência(s) | {st['avisos']} aviso(s)"
            )
        print()

    com_itens = [a for a in resultado["arquivos"] if a["erros"] or a["pendencias"] or a["avisos"]]
    if not com_itens:
        print("Nenhum erro, pendência ou aviso encontrado.")
        return

    area_atual = None
    for item in com_itens:
        if item["area"] != area_atual:
            area_atual = item["area"]
            print(f"--- {area_atual} ---")
        sufixo_draft = " [draft]" if item["draft"] else ""
        print(f"{item['arquivo']}{sufixo_draft}")
        for e in item["erros"]:
            print(f"  ERRO      {e}")
        for p in item["pendencias"]:
            print(f"  PENDENTE  linha {p['linha']}: {p['trecho']}")
        for av in item["avisos"]:
            print(f"  AVISO     {av}")
        print()


def autoteste():
    import tempfile

    with tempfile.TemporaryDirectory() as d:
        v = Path(d)
        (v / "_anexos").mkdir()
        (v / "_anexos" / "ok.png").write_bytes(b"x")
        boa = v / "boa.md"
        boa.write_text(
            "---\ntitle: Navegador — Limpar cache\ndescription: x\ntags:\n  - cache\nnivel: N1\n"
            "responsavel: Equipe de Documentacao\nultima_revisao: 2026-12-04\n---\n\n## Objetivo\n"
            "![[ok.png|Janela do Chrome|500]]\n",
            encoding="utf-8",
        )
        assert validar(boa, v) == ([], []), validar(boa, v)
        ruim = v / "ruim.md"
        ruim.write_text(
            "---\ntitle: [Nome]\ntags:\n  - Limpeza Cache\nnivel: N2\nultima_revisao: {{date}}\n---\n"
            "# Título\n### 📝 Passos {#x}\nCtrl \\+ Shift\n![][image1]\n![[falta.png]]\n",
            encoding="utf-8",
        )
        erros, avisos = validar(ruim, v)
        for trecho in ("description", "começa com", "AAAA-MM-DD", "nivel", "tag", "{{date}}",
                       "título #", "{#", "sintaxe Markdown", "falta.png` não existe", "sem descrição"):
            assert any(trecho in e for e in erros), (trecho, erros)
        assert any("emoji" in a for a in avisos) and any("escapes" in a for a in avisos), avisos
        usuario = v / "usuario.md"
        cab = ("---\ntitle: VPN — Conectar\ndescription: x\ntags:\n  - vpn\nnivel: N1\n"
               "responsavel: Equipe de Documentacao\nultima_revisao: 2026-12-04\nversao_usuario: true\n---\n\n")
        sensivel = r"Servidor 10.0.0.5 e \\srv01\vpn"
        usuario.write_text(cab + f"> [!interno] Somente TI\n> {sensivel}\n\nTexto.\n", encoding="utf-8")
        assert validar(usuario, v) == ([], []), validar(usuario, v)
        usuario.write_text(cab + sensivel + "\n", encoding="utf-8")
        avisos = validar(usuario, v)[1]
        assert any("endereço IP" in a for a in avisos) and any("caminho de rede" in a for a in avisos), avisos
        usuario.write_text(cab.replace("true", "sim"), encoding="utf-8")
        assert any("versao_usuario" in e for e in validar(usuario, v)[0])

        # Testes do subcomando auditar
        (v / "_templates").mkdir()
        (v / "_templates" / "template-pop.md").write_text(
            "---\ntitle: [Nome]\nultima_revisao: {{date}}\n---\n[PENDENTE: ignorar template]\n",
            encoding="utf-8",
        )
        (v / "01_Oficial" / "05-POPs").mkdir(parents=True)
        (v / "00_Rascunhos").mkdir()
        (v / "02_Restrito_Admin").mkdir()

        # Página de índice válida (exige apenas title e description)
        (v / "01_Oficial" / "05-POPs" / "index.md").write_text(
            "---\ntitle: POPs\ndescription: Procedimentos operacionais.\n---\n\nEstante de POPs.\n",
            encoding="utf-8",
        )
        # Nota em rascunho usada como alvo para testar vazamento de link
        (v / "00_Rascunhos" / "em-revisao.md").write_text(
            cab + "## Objetivo\nTodo o procedimento está em rascunho.\n",
            encoding="utf-8",
        )
        # Nota oficial com pendências, seção vazia, link quebrado e link para rascunho
        (v / "01_Oficial" / "05-POPs" / "guia-com-problemas.md").write_text(
            cab.replace("nivel: N1", "nivel: N1\nversao_usuario: true")
            + "## Objetivo\nVeja [[05-POPs/index|POPs]] e [[nao-existe]] e [[em-revisao]].\n\n"
            + "## Pré-requisitos\n\n"
            + "## Passo a passo\n### 1. Abertura\n[PENDENTE: adicionar print]\nTODO verificar porta\n"
            + "```markdown\n[[exemplo-no-codigo]]\n[PENDENTE: exemplo]\n# Título em exemplo\n```\n"
            + "## Erros Comuns\n"
            + "## Itens de accordion\n"
            + "> [!faq]- Erro 0x80 curto\n> Causa → ação.\n\n"
            + "> [!faq]- Erro longo\n> " + "a" * 600 + "\n",
            encoding="utf-8",
        )
        # Nota restrita limpa com exemplo em inline code
        (v / "02_Restrito_Admin" / "guia-limpo.md").write_text(
            cab.replace("nivel: N1", "nivel: Admin")
            + "## Objetivo\nUse `[[exemplo-inline]]` e `TODO` apenas como referência.\n",
            encoding="utf-8",
        )

        res = auditar(v)
        assert res["resumo_geral"]["arquivos"] == 4, res["resumo_geral"]
        # Prioridade: 01_Oficial primeiro
        assert res["arquivos"][0]["area"] == "01_Oficial", res["arquivos"]
        por_arq = {a["arquivo"]: a for a in res["arquivos"]}
        assert not any("_templates" in k for k in por_arq)

        idx_info = por_arq["01_Oficial/05-POPs/index.md"]
        assert idx_info["erros"] == [] and idx_info["pendencias"] == [], idx_info

        rasc_info = por_arq["00_Rascunhos/em-revisao.md"]
        assert rasc_info["pendencias"] == [], rasc_info  # "Todo" em português não é TODO

        limpo_info = por_arq["02_Restrito_Admin/guia-limpo.md"]
        assert limpo_info["erros"] == [] and limpo_info["pendencias"] == [], limpo_info

        prob_info = por_arq["01_Oficial/05-POPs/guia-com-problemas.md"]
        assert any("nao-existe" in e for e in prob_info["erros"]), prob_info["erros"]
        assert any("em-revisao" in e and "rascunho/restrito" in e for e in prob_info["erros"]), prob_info["erros"]
        assert not any("exemplo-no-codigo" in e for e in prob_info["erros"]), prob_info["erros"]
        assert any(p["tipo"] == "pendente" and "adicionar print" in p["trecho"] for p in prob_info["pendencias"]), prob_info["pendencias"]
        assert any(p["tipo"] == "marcador" and "TODO" in p["trecho"] for p in prob_info["pendencias"]), prob_info["pendencias"]
        assert any(p["tipo"] == "secao_vazia" and "Pré-requisitos" in p["trecho"] for p in prob_info["pendencias"]), prob_info["pendencias"]
        assert any(p["tipo"] == "secao_vazia" and "Erros Comuns" in p["trecho"] for p in prob_info["pendencias"]), prob_info["pendencias"]
        # Passo a passo tem subseção ### 1. Abertura, então NÃO é seção vazia
        assert not any("Passo a passo" in p["trecho"] for p in prob_info["pendencias"]), prob_info["pendencias"]

        # versao_usuario: true sem os PDFs em _pdf/ gera aviso; com os dois, some
        assert any("PDF Suporte ausente" in a for a in prob_info["avisos"]), prob_info["avisos"]
        # Só o item de accordion acima do limite gera aviso
        assert sum("item de troubleshooting" in a for a in prob_info["avisos"]) == 1, prob_info["avisos"]
        (v / "_pdf").mkdir()
        for nome in ("guia-com-problemas.pdf", "guia-com-problemas-usuario.pdf"):
            (v / "_pdf" / nome).write_bytes(b"%PDF")
        prob_ok = {a["arquivo"]: a for a in auditar(v)["arquivos"]}["01_Oficial/05-POPs/guia-com-problemas.md"]
        assert not any("PDF" in a for a in prob_ok["avisos"]), prob_ok["avisos"]

        # Filtro por pasta
        res_filtrado = auditar(v, pasta="01_Oficial")
        assert res_filtrado["resumo_geral"]["arquivos"] == 2, res_filtrado["resumo_geral"]

    print("autoteste ok")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("extrair")
    e.add_argument("origens", nargs="+", type=Path)
    e.add_argument("--saida", type=Path, required=True)
    v = sub.add_parser("validar")
    v.add_argument("nota", type=Path)
    v.add_argument("--vault", type=Path, required=True)
    au = sub.add_parser("auditar")
    au.add_argument("--vault", type=Path, required=True)
    au.add_argument("--pasta", type=str, default=None, help="Filtra a varredura para uma subpasta do vault (ex.: 01_Oficial)")
    au.add_argument("--json", action="store_true", dest="como_json", help="Imprime o resultado estruturado em JSON")
    au.add_argument("--strict", action="store_true", help="Retorna código de saída 1 se houver erros")
    sub.add_parser("autoteste")
    a = ap.parse_args()
    if a.cmd == "extrair":
        extrair(a.origens, a.saida)
    elif a.cmd == "validar":
        erros, avisos = validar(a.nota, a.vault)
        for x in erros:
            print("ERRO  ", x)
        for x in avisos:
            print("AVISO ", x)
        print("ok" if not erros else f"{len(erros)} erro(s)")
        sys.exit(1 if erros else 0)
    elif a.cmd == "auditar":
        try:
            resultado = auditar(a.vault, pasta=a.pasta)
        except FileNotFoundError as exc:
            print(f"ERRO: {exc}", file=sys.stderr)
            sys.exit(2)
        if a.como_json:
            print(json.dumps(resultado, ensure_ascii=False, indent=2))
        else:
            _imprimir_auditoria(resultado)
        if a.strict and resultado["resumo_geral"]["erros"] > 0:
            sys.exit(1)
    else:
        autoteste()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
