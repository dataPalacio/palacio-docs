#!/usr/bin/env node
// Gera o PDF de um POP (Markdown do Obsidian) com cabeçalho editorial Palacio Docs (LOGIX Esh).
//
// Uso:  node scripts/pop/gerar-pdf.mjs vault/00_Rascunhos/meu-pop.md [--saida <pasta>]
//
// Os PDFs (TI e usuário) ficam juntos em <vault>/_pdf, ao lado de _anexos.
// Exceção: PDF de rascunho (.md em 00_Rascunhos) vai para _pdf/rascunhos/, que o portal nunca publica;
// assim um rascunho não sobrescreve o PDF oficial de um guia que já está no ar.
// Depois de promover o guia, gere de novo a partir do .md em 01_Oficial.
//
// Gera <slug>.pdf (versão TI, completa). Se o cabeçalho tiver `versao_usuario: true`,
// gera também <slug>-usuario.pdf: sem blocos `> [!interno]`, sem metadados e sem
// "Documentações Relacionadas".
//
// Variáveis opcionais:
//   NAVEGADOR_PATH  caminho do msedge.exe / chrome.exe (se não for achado sozinho)
//   VAULT_PATH      pasta do vault (se _anexos não for achada subindo a partir do .md)
//
// Não baixa nada: usa o Edge ou o Chrome já instalados na máquina (puppeteer-core).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { marked } from 'marked';
import puppeteer from 'puppeteer-core';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const MARCA = path.resolve(AQUI, '..', '..', 'server', 'public', 'logix-logo.jpg');

// ---------- configuração do cabeçalho editorial (personalizável) ----------
const CABECALHO_TITULO = 'PALACIO DOCS';
const CABECALHO_SUBTITULO = 'Base de Conhecimento e Procedimentos Operacionais';
const RODAPE_MARCA = 'Palacio Docs';

// ---------- utilidades ----------
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function falhar(msg) {
  console.error(`ERRO: ${msg}`);
  process.exit(1);
}

function lerArgs(argv) {
  const args = { md: null, saida: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--saida') args.saida = argv[++i];
    else if (!args.md) args.md = argv[i];
  }
  return args;
}

function acharNavegador() {
  const candidatos = [
    process.env.NAVEGADOR_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ].filter(Boolean);
  return candidatos.find((c) => fs.existsSync(c)) ?? null;
}

function acharPastaAnexos(mdAbs) {
  let dir = path.dirname(mdAbs);
  for (let i = 0; i < 8; i++) {
    const cand = path.join(dir, '_anexos');
    if (fs.existsSync(cand)) return cand;
    const pai = path.dirname(dir);
    if (pai === dir) break;
    dir = pai;
  }
  const doEnv = process.env.VAULT_PATH && path.join(process.env.VAULT_PATH, '_anexos');
  if (doEnv && fs.existsSync(doEnv)) return doEnv;
  const padrao = path.join(process.cwd(), 'vault', '_anexos');
  return fs.existsSync(padrao) ? padrao : null;
}

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function dataUri(arquivo) {
  const mime = MIME[path.extname(arquivo).toLowerCase()] ?? 'application/octet-stream';
  return `data:${mime};base64,${fs.readFileSync(arquivo).toString('base64')}`;
}

function formatarData(v) {
  const iso = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '');
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '—';
}

// ---------- conversão da sintaxe do Obsidian ----------
const TITULO_INTERNO = 'Somente TI';

// Versão do usuário: tira a seção de links do portal (inacessível ao usuário final).
export function removerSecaoRelacionadas(corpo) {
  return corpo.replace(/^## Documentações Relacionadas[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m, '');
}

export function converterObsidian(corpo, pastaAnexos, avisos, perfil = 'ti') {
  const blocos = []; // HTML que entra depois que o marked rodar
  const guardar = (html) => {
    blocos.push(html);
    return `\n\n@@BLOCO_${blocos.length - 1}@@\n\n`;
  };

  // 1) callouts: "> [!tipo] Título" + linhas seguintes começando com ">"
  const linhas = corpo.split(/\r?\n/);
  const saida = [];
  for (let i = 0; i < linhas.length; i++) {
    const m = linhas[i].match(/^>\s*\[!(\w+)\][+-]?\s*(.*)$/);
    if (!m) {
      saida.push(linhas[i]);
      continue;
    }
    const tipo = m[1].toLowerCase();
    const titulo =
      m[2].trim() || (tipo === 'interno' ? TITULO_INTERNO : tipo.charAt(0).toUpperCase() + tipo.slice(1));
    const corpoCallout = [];
    while (i + 1 < linhas.length && /^>/.test(linhas[i + 1])) {
      corpoCallout.push(linhas[++i].replace(/^>\s?/, ''));
    }
    if (tipo === 'interno' && perfil === 'usuario') continue;
    // Imagem dentro do callout vira HTML direto (os marcadores @@BLOCO@@ não são aninháveis).
    const corpoImg = converterImagens(corpoCallout.join('\n'), pastaAnexos, avisos, (h) => `\n\n${h}\n\n`);
    const html = marked.parse(converterInline(corpoImg), { async: false });
    saida.push(
      guardar(
        `<div class="callout callout-${esc(tipo)}"><div class="callout-titulo">${esc(titulo)}</div>` +
          `<div class="callout-corpo">${html}</div></div>`,
      ),
    );
  }
  let texto = saida.join('\n');

  // 2) imagens, 3) wikilinks e demais marcações
  texto = converterInline(converterImagens(texto, pastaAnexos, avisos, guardar));
  return { texto, blocos };
}

// Imagens: ![[arquivo.png|alt|largura]]
function converterImagens(texto, pastaAnexos, avisos, guardar) {
  return texto.replace(/!\[\[([^\]|]+)((?:\|[^\]|]*)*)\]\]/g, (_, arquivo, resto) => {
    const partes = resto.split('|').slice(1).map((p) => p.trim());
    let largura = null;
    if (partes.length && /^\d+$/.test(partes[partes.length - 1])) largura = Number(partes.pop());
    const alt = partes.join(' ').trim();
    const nome = arquivo.trim();
    const ext = path.extname(nome).toLowerCase();
    if (!MIME[ext]) return ''; // embed de nota, não de imagem
    const caminho = pastaAnexos && path.join(pastaAnexos, nome);
    if (caminho && fs.existsSync(caminho)) {
      const estilo = largura ? ` style="max-width:min(100%, ${largura}px)"` : '';
      return guardar(
        `<figure><img src="${dataUri(caminho)}" alt="${esc(alt)}"${estilo}></figure>`,
      );
    }
    avisos.push(`imagem não encontrada: ${nome}`);
    return guardar(
      `<div class="img-pendente"><strong>Imagem pendente:</strong> <code>${esc(nome)}</code>` +
        (alt ? `<br><small>${esc(alt)}</small>` : '') +
        `</div>`,
    );
  });
}

// shortcut: também age dentro de blocos de código; tratar se algum POP precisar de == ou %% em código.
export function converterInline(texto) {
  return texto
    .replace(/%%[\s\S]*?%%/g, '') // comentário do Obsidian: nunca vai para o PDF
    .replace(/(?<!=)==(?!=)([^=\n]+?)==(?!=)/g, '<mark>$1</mark>')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, alvo, rotulo) => {
    if (rotulo) return rotulo;
    const ultimo = alvo.split('#')[0].split('/').pop();
    return ultimo || alvo;
  });
}

// ---------- HTML do documento ----------
export function montarHtml({ fm, corpoHtml, perfil = 'ti' }) {
  const usuario = perfil === 'usuario';
  const tags = Array.isArray(fm.tags) ? fm.tags : [];
  const meta = [
    ['Nível', fm.nivel ?? '—'],
    ['Responsável', fm.responsavel ?? '—'],
    ['Última revisão', formatarData(fm.ultima_revisao)],
  ];
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(fm.title ?? 'Procedimento')}</title>
<style>
  @page { size: A4; }
  :root {
    --destaque: #8c7a55;
    --dourado: #d9c7a1;
    --azul: #4c6f7e;
    --texto: #121214;
    --cinza: #5a5752;
    --linha: #ddd7cc;
  }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: Arial, "Liberation Sans", Helvetica, sans-serif; font-size: 10.5pt;
         line-height: 1.5; color: var(--texto); margin: 0; }
  h1 { font-size: 19pt; line-height: 1.2; margin: 0 0 4pt; color: var(--texto);
       padding-bottom: 6pt; border-bottom: 3pt solid var(--dourado); }
  .descricao { color: var(--cinza); margin: 6pt 0 10pt; font-size: 10.5pt; }
  .meta { display: flex; gap: 8pt; margin: 0 0 6pt; }
  .meta div { flex: 1; border: 1px solid var(--linha); border-radius: 4pt; padding: 4pt 8pt; }
  .meta small { display: block; color: var(--cinza); font-size: 7.5pt; text-transform: uppercase;
                letter-spacing: .04em; }
  .meta strong { font-size: 10.5pt; }
  .tags { margin: 6pt 0 14pt; }
  .tags span { display: inline-block; font-size: 8pt; color: var(--cinza); border: 1px solid var(--linha);
               border-radius: 8pt; padding: 0 7pt; margin: 0 4pt 3pt 0; }
  h2 { font-size: 13.5pt; color: var(--destaque); margin: 18pt 0 6pt; padding-bottom: 3pt;
       border-bottom: 1px solid var(--linha); break-after: avoid; }
  h3 { font-size: 11.5pt; margin: 14pt 0 4pt; color: var(--texto); break-after: avoid;
       padding-left: 7pt; border-left: 4pt solid var(--dourado); }
  p { margin: 0 0 7pt; }
  ul, ol { margin: 0 0 8pt; padding-left: 20pt; }
  li { margin: 0 0 3pt; break-inside: avoid; }
  p, li { orphans: 3; widows: 3; }
  li ul, li ol { margin: 3pt 0 3pt; }
  ul.checklist { list-style: none; padding-left: 4pt; }
  code { font-family: Consolas, "Liberation Mono", monospace; font-size: 9.5pt; background: #f4f1eb;
         border: 1px solid #e0dad0; border-radius: 3pt; padding: 0 3pt; }
  pre { background: #f8f5ef; border: 1px solid #e0dad0; border-radius: 4pt; padding: 8pt 10pt;
        overflow-wrap: anywhere; white-space: pre-wrap; break-inside: avoid; margin: 0 0 8pt; }
  pre code { background: none; border: 0; padding: 0; }
  figure { margin: 8pt 0 10pt; text-align: center; break-inside: avoid; }
  /* Prints de celular (retrato) ocupavam a página inteira: teto de altura mantém a proporção
     e deixa caber texto + imagem na mesma página. */
  figure img { max-width: 100%; max-height: 9cm; width: auto; height: auto; border: 1px solid var(--linha); border-radius: 3pt; }
  .img-pendente { border: 1.5px dashed var(--dourado); background: #fff8ee; border-radius: 4pt;
                  padding: 10pt; text-align: center; margin: 8pt 0 10pt; color: #7c5800; break-inside: avoid; }
  .callout { border-left: 4pt solid var(--cinza); background: #f4f4f4; border-radius: 3pt;
             padding: 7pt 10pt; margin: 8pt 0 10pt; break-inside: avoid; }
  .callout p { margin: 0; }
  .callout figure { margin: 6pt 0 0; }
  .callout-corpo > :last-child { margin-bottom: 0; }
  .callout-titulo { font-weight: bold; margin-bottom: 2pt; }
  .callout-warning { border-color: #d48b0b; background: #fff6e8; }
  .callout-warning .callout-titulo { color: #7c5800; }
  .callout-danger { border-color: #ba1a1a; background: #ffeded; }
  .callout-danger .callout-titulo { color: #8e0000; }
  .callout-tip { border-color: #166534; background: #eaf6ee; }
  .callout-tip .callout-titulo { color: #166534; }
  .callout-info, .callout-note { border-color: var(--azul); background: #eef5fa; }
  .callout-info .callout-titulo, .callout-note .callout-titulo { color: #004c73; }
  mark { background: #fff1b8; padding: 0 2pt; border-radius: 2pt; }
  .callout-faq, .callout-question, .callout-help { border-color: var(--cinza); background: #fafafa; }
  .callout-interno { border-color: #6b5e53; background: #f1eeea; }
  .callout-interno .callout-titulo { color: #4a3f36; text-transform: uppercase; font-size: 8.5pt;
                                     letter-spacing: .05em; }
  body.usuario { font-size: 11.5pt; line-height: 1.65; }
  body.usuario h1 { margin-bottom: 14pt; }
  body.usuario h2 { margin-top: 20pt; border-bottom: 0; }
  body.usuario li { margin-bottom: 5pt; }
  body.usuario figure { margin: 10pt 0 14pt; }
  mark.pendente { background: #ffe58a; border: 1px dashed #b88a00; padding: 0 3pt; border-radius: 2pt; }
  table { border-collapse: collapse; margin: 0 0 10pt; width: 100%; break-inside: avoid; }
  th, td { border: 1px solid var(--linha); padding: 4pt 7pt; text-align: left; vertical-align: top; }
  th { background: #f4f1eb; }
  a { color: var(--azul); }
</style></head><body${usuario ? ' class="usuario"' : ''}>
<h1>${esc(fm.title ?? 'Procedimento')}</h1>
${fm.description ? `<p class="descricao">${esc(fm.description)}</p>` : ''}
${usuario ? '' : `<div class="meta">${meta.map(([r, v]) => `<div><small>${r}</small><strong>${esc(v)}</strong></div>`).join('')}</div>`}
${!usuario && tags.length ? `<div class="tags">${tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
${corpoHtml}
</body></html>`;
}

function cabecalhoHtml() {
  const logoImg = fs.existsSync(MARCA)
    ? `<img src="${dataUri(MARCA)}" style="height:32px;width:32px;border-radius:6px;object-fit:cover;display:block;flex:none;">`
    : '';
  return `<div style="width:100%;font-family:Arial,'Liberation Sans',sans-serif;
    color:#121214;padding:0 0 6px;margin:0 40px;display:flex;align-items:center;gap:10px;
    border-bottom:1.5px solid #d9c7a1;-webkit-print-color-adjust:exact;">
    ${logoImg}
    <div style="text-align:left;line-height:1.25;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;">${esc(CABECALHO_TITULO)}</div>
      <div style="font-size:9px;color:#5a5752;">${esc(CABECALHO_SUBTITULO)}</div>
    </div>
  </div>`;
}

function rodapeHtml(titulo) {
  return `<div style="width:100%;font-family:Arial,'Liberation Sans',sans-serif;font-size:9.5px;color:#5a5752;
    margin:0 40px;display:flex;justify-content:space-between;border-top:1px solid #ddd7cc;padding-top:4px;">
    <span>${esc(RODAPE_MARCA)} · ${esc(titulo)}</span>
    <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
  </div>`;
}

// ---------- principal ----------
async function main() {
  const { md, saida } = lerArgs(process.argv.slice(2));
  if (!md) falhar('informe o arquivo .md. Ex.: node scripts/pop/gerar-pdf.mjs vault/00_Rascunhos/meu-pop.md');
  const mdAbs = path.resolve(md);
  if (!fs.existsSync(mdAbs)) falhar(`arquivo não encontrado: ${md}`);

  const { data: fm, content } = matter(fs.readFileSync(mdAbs, 'utf8'));
  const avisos = [];
  const pastaAnexos = acharPastaAnexos(mdAbs);
  const titulo = fm.title ?? path.basename(mdAbs, '.md');
  const slug = path.basename(mdAbs, '.md');
  const perfis = fm.versao_usuario === true ? ['ti', 'usuario'] : ['ti'];

  const exe = acharNavegador();
  if (!exe) falhar('Navegador não encontrado. Instale o Edge ou o Chrome, ou defina NAVEGADOR_PATH com o caminho do executável.');

  // Padrão: <vault>/_pdf, irmã de _anexos (o build do portal a publica; ver scripts/lib/pdf-oficiais.mjs).
  const rascunho = mdAbs.split(path.sep).includes('00_Rascunhos');
  const pastaSaida = path.resolve(
    saida ?? path.join(pastaAnexos ? path.dirname(pastaAnexos) : path.resolve('vault'), '_pdf', rascunho ? 'rascunhos' : ''),
  );
  fs.mkdirSync(pastaSaida, { recursive: true });

  const args = ['--disable-gpu'];
  if (typeof process.getuid === 'function' && process.getuid() === 0) args.push('--no-sandbox');
  const browser = await puppeteer.launch({ executablePath: exe, headless: true, args });
  try {
    for (const perfil of perfis) {
      const html = montarHtml({ fm, corpoHtml: corpoParaHtml(content, pastaAnexos, avisos, perfil), perfil });
      const pdfPath = path.join(pastaSaida, slug + (perfil === 'usuario' ? '-usuario' : '') + '.pdf');
      await imprimir(browser, html, pdfPath, titulo);
    }
  } finally {
    await browser.close();
  }
  for (const a of new Set(avisos)) console.warn(`AVISO: ${a}`);
}

export function corpoParaHtml(content, pastaAnexos, avisos, perfil = 'ti') {
  const origem = perfil === 'usuario' ? removerSecaoRelacionadas(content) : content;
  const { texto, blocos } = converterObsidian(origem, pastaAnexos, avisos, perfil);

  let corpoHtml = marked.parse(texto, { async: false, gfm: true });
  corpoHtml = corpoHtml
    .replace(/<ul>\s*(<li><input [^>]*type="checkbox")/g, '<ul class="checklist">$1')
    .replace(/<input [^>]*checked[^>]*type="checkbox"[^>]*>|<input [^>]*type="checkbox"[^>]*checked[^>]*>/g, '☑ ')
    .replace(/<input [^>]*type="checkbox"[^>]*>/g, '☐ ')
    .replace(/\[PENDENTE:[^\]]*\]/g, (m) => `<mark class="pendente">${m}</mark>`);
  blocos.forEach((html, i) => {
    corpoHtml = corpoHtml.replace(new RegExp(`(?:<p>)?@@BLOCO_${i}@@(?:</p>)?`), () => html);
  });
  return corpoHtml;
}

async function imprimir(browser, html, pdfPath, titulo) {
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({
      path: pdfPath,
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: cabecalhoHtml(),
      footerTemplate: rodapeHtml(titulo),
      margin: { top: '2.6cm', bottom: '1.8cm', left: '1.5cm', right: '1.5cm' },
    });
  } finally {
    await page.close();
  }
  const bytes = fs.readFileSync(pdfPath);
  const paginas = (bytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length || '?';
  console.log(`PDF gerado: ${path.relative(process.cwd(), pdfPath)} (${paginas} páginas, ${(bytes.length / 1024).toFixed(0)} KB)`);
}

// Só executa quando chamado pela linha de comando (os testes importam as funções).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => falhar(e.stack ?? e.message));
}
