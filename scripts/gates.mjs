// `npm run gates [-- --only G1,G2]`: roda todas as verificações (nunca para na primeira falha),
// mostra o detalhe de cada uma e termina com a lista `G<n> <arquivo>`, uma violação por linha
// (dependência sem uso: `G10 <package.json> <dependência>`). Sai com 1 se houver qualquer
// violação ou se alguma ferramenta não rodar (ferramenta quebrada nunca conta como "passou").
// Ferramentas e motivação de cada regra: docs/gates.md.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { conferirDocsDeAgentes } from './gates/agents-md.mjs'
import { dependenciasOpcionaisSemUso } from './gates/dependencias.mjs'
import { listarArquivos, varrer } from './gates/varredor.mjs'

const root = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
const REGRAS = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11', 'G12', 'G13']
const bin = {
  tsc: path.join(root, 'node_modules/typescript/bin/tsc'),
  eslint: path.join(root, 'node_modules/eslint/bin/eslint.js'),
  depcruise: path.join(root, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
  knip: path.join(root, 'node_modules/knip/bin/knip.js'),
  vitest: path.join(root, 'api/node_modules/vitest/vitest.mjs'),
}

// ---------- argumentos ----------
function lerOnly(argv) {
  const i = argv.findIndex((a) => a === '--only' || a.startsWith('--only='))
  if (i === -1) return new Set(REGRAS)
  const valor = argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1]
  const pedidas = (valor ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  const invalidas = pedidas.filter((r) => !REGRAS.includes(r))
  if (pedidas.length === 0 || invalidas.length) {
    console.error(`--only inválido: ${valor ?? '(vazio)'}. Regras: ${REGRAS.join(',')}`)
    process.exit(2)
  }
  return new Set(pedidas)
}
const selecionadas = lerOnly(process.argv.slice(2))

// ---------- utilitários ----------
const rel = (abs) => path.relative(root, abs).split(path.sep).join('/')

function executar(cmd, args, { cwd = root, timeoutMs = 10 * 60 * 1000, env = {} } = {}) {
  return new Promise((resolve) => {
    const filho = spawn(cmd, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env } })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => filho.kill('SIGTERM'), timeoutMs)
    filho.stdout.on('data', (d) => (stdout += d))
    filho.stderr.on('data', (d) => (stderr += d))
    filho.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: stderr + String(e) })
    })
    filho.on('close', (code, sinal) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr: stderr + (sinal ? `\n(encerrado por ${sinal})` : '') })
    })
  })
}

const resumo = (t, n = 15) => t.trim().split('\n').slice(-n).join('\n')

function exigir(arquivo, dica) {
  if (!fs.existsSync(arquivo)) throw new Error(`${rel(arquivo)} não existe (${dica})`)
}
const DICA_RAIZ = 'rode `npm run up` ou `npm ci` na raiz'
const DICA_API = 'rode `npm run up` para instalar api/'

// Cada verificação devolve { violacoes: [{regra, arquivo, extra?, detalhe}], falhas: [{regra, alvo, motivo}] }.

// ---------- G1: tsc ----------
async function g1(pasta) {
  exigir(bin.tsc, DICA_RAIZ)
  exigir(path.join(root, pasta, 'node_modules'), `rode \`npm run up\` para instalar ${pasta}/`)
  // Em paralelo: o tsc do tsconfig (como qualquer um rodaria) e o complemento (arquivo fora da
  // compilação, nossos .d.ts com skipLibCheck: false, sanidade do strict), em scripts/gates/programa-ts.mjs.
  const [r, extra] = await Promise.all([
    executar(process.execPath, [bin.tsc, '-p', path.join(root, pasta, 'tsconfig.json'), '--noEmit', '--pretty', 'false']),
    executar(process.execPath, [path.join(root, 'scripts/gates/programa-ts.mjs'), root, pasta]),
  ])
  const violacoes = []
  const soltos = []
  for (const l of (r.stdout + '\n' + r.stderr).split('\n')) {
    const m = l.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/)
    if (m) violacoes.push({ regra: 'G1', arquivo: rel(path.resolve(root, m[1])), detalhe: `${m[2]}:${m[3]} ${m[4]} ${m[5]}` })
    else if (/error TS\d+/.test(l)) soltos.push(l.trim())
  }
  const falhas = []
  try {
    const c = JSON.parse(extra.stdout)
    violacoes.push(...c.violacoes)
    falhas.push(...c.falhas)
  } catch {
    falhas.push({ regra: 'G1', alvo: `${pasta}/tsconfig.json`, motivo: `programa-ts.mjs não rodou (código ${extra.code}): ${resumo(extra.stderr || extra.stdout)}` })
  }
  if (soltos.length) falhas.push({ regra: 'G1', alvo: `${pasta}/tsconfig.json`, motivo: soltos.join(' | ') })
  if (r.code !== 0 && violacoes.length === 0 && soltos.length === 0) {
    falhas.push({ regra: 'G1', alvo: `${pasta}/tsconfig.json`, motivo: `tsc saiu com ${r.code}: ${resumo(r.stdout + r.stderr)}` })
  }
  return { violacoes, falhas }
}

// ---------- G2: eslint ----------
async function g2() {
  exigir(bin.eslint, DICA_RAIZ)
  // `--config` explícito: sem ele o ESLint 10 procura a configuração a partir da pasta de cada arquivo,
  // e um `api/eslint.config.js` (ou `eslint.config.js` na raiz, que vem antes do .mjs) trocaria as regras.
  const r = await executar(process.execPath, [bin.eslint, '--config', 'eslint.config.mjs', '--max-warnings=0', '--format', 'json', 'api', 'web'])
  let resultados
  try {
    resultados = JSON.parse(r.stdout)
  } catch {
    return { violacoes: [], falhas: [{ regra: 'G2', alvo: 'eslint.config.mjs', motivo: `eslint não rodou (código ${r.code}): ${resumo(r.stderr || r.stdout)}` }] }
  }
  const violacoes = []
  for (const f of resultados) {
    for (const m of f.messages) {
      violacoes.push({ regra: 'G2', arquivo: rel(f.filePath), detalhe: `${m.line ?? 0}:${m.column ?? 0} ${m.ruleId ?? (m.fatal ? 'erro de sintaxe' : 'aviso')} ${m.message}` })
    }
  }
  const falhas = []
  if (r.code !== 0 && violacoes.length === 0) falhas.push({ regra: 'G2', alvo: 'eslint.config.mjs', motivo: `eslint saiu com ${r.code}: ${resumo(r.stderr)}` })
  if (resultados.length === 0) falhas.push({ regra: 'G2', alvo: 'eslint.config.mjs', motivo: 'eslint não analisou nenhum arquivo' })
  // Nenhum arquivo de api/src e web/src fora do lint (um `ignores` novo, uma extensão sem `files`).
  const lintados = new Set(resultados.map((f) => rel(f.filePath)))
  for (const f of listarArquivos(root)) {
    if (!lintados.has(f)) violacoes.push({ regra: 'G2', arquivo: f, detalhe: 'fora do lint: o ESLint não analisou este arquivo (ignores/files do eslint.config.mjs)' })
  }
  falhas.push(...(await sanidadeEslint()))
  return { violacoes, falhas }
}

// Sanidade do ESLint: as regras que sustentam G2 estão ligadas como `error` num arquivo de cada pasta,
// e comentário de configuração (`eslint-disable`) não tem efeito.
const REGRAS_ESLINT = ['@typescript-eslint/no-explicit-any', '@typescript-eslint/no-unused-vars', '@typescript-eslint/ban-ts-comment']
async function sanidadeEslint() {
  const falhas = []
  for (const amostra of ['api/src/main.ts', 'web/src/main.tsx']) {
    const r = await executar(process.execPath, [bin.eslint, '--config', 'eslint.config.mjs', '--print-config', amostra])
    let cfg
    try {
      cfg = JSON.parse(r.stdout)
    } catch {
      falhas.push({ regra: 'G2', alvo: 'eslint.config.mjs', motivo: `--print-config ${amostra} não rodou: ${resumo(r.stderr || r.stdout)}` })
      continue
    }
    const nivel = (v) => (Array.isArray(v) ? v[0] : v)
    const desligadas = REGRAS_ESLINT.filter((k) => ![2, 'error'].includes(nivel(cfg.rules?.[k])))
    if (desligadas.length) falhas.push({ regra: 'G2', alvo: 'eslint.config.mjs', motivo: `regras fora de "error" em ${amostra}: ${desligadas.join(', ')}` })
    if (cfg.linterOptions?.noInlineConfig !== true) falhas.push({ regra: 'G2', alvo: 'eslint.config.mjs', motivo: `noInlineConfig desligado em ${amostra}` })
  }
  return falhas
}

// ---------- G3: vitest (testes unitários da API) ----------
async function g3() {
  exigir(bin.vitest, DICA_API)
  const saida = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gates-vitest-')), 'resultado.json')
  // `--allowOnly=false`: fora de CI o vitest aceita `.only` e roda só aquele teste, escondendo os outros.
  // Dois reporters: o JSON (status por arquivo) e o padrão (erro não capturado diz o arquivo de origem).
  const r = await executar(process.execPath, [
    bin.vitest, 'run', '--config', 'vitest.config.mts', '--allowOnly=false',
    '--reporter=json', `--outputFile.json=${saida}`, '--reporter=default',
  ], { cwd: path.join(root, 'api'), env: { CI: '1' } })
  let rel_
  try {
    rel_ = JSON.parse(fs.readFileSync(saida, 'utf8'))
  } catch {
    return { violacoes: [], falhas: [{ regra: 'G3', alvo: 'api/vitest.config.mts', motivo: `vitest não rodou (código ${r.code}): ${resumo(r.stderr || r.stdout)}` }] }
  } finally {
    fs.rmSync(path.dirname(saida), { recursive: true, force: true })
  }
  const violacoes = []
  const rodados = new Set()
  for (const t of rel_.testResults ?? []) {
    rodados.add(rel(t.name))
    // Teste pulado (`skip`, `skipIf`, `runIf`, `ctx.skip()`) ou `todo` também reprova: esconde o que testaria.
    const naoPassou = (t.assertionResults ?? []).filter((a) => a.status !== 'passed')
    if (t.status === 'passed' && naoPassou.length === 0) continue
    const falhos = naoPassou.filter((a) => a.status === 'failed').map((a) => a.fullName)
    const pulados = naoPassou.filter((a) => a.status !== 'failed').map((a) => `${a.fullName} (${a.status})`)
    const motivo = falhos.length ? `falhou: ${falhos.join('; ')}` : pulados.length ? `pulado/todo: ${pulados.join('; ')}` : (t.message || t.status).split('\n')[0]
    violacoes.push({ regra: 'G3', arquivo: rel(t.name), detalhe: motivo })
  }
  // Erro não capturado (setTimeout que lança, Promise rejeitada sem await): o vitest marca o arquivo
  // como "passed" e só sai com 1; o reporter padrão diz de que arquivo veio.
  const saidaTexto = r.stdout + '\n' + r.stderr
  const origens = new Set()
  for (const m of saidaTexto.matchAll(/This error originated in "([^"]+)" test file/g)) origens.add(m[1])
  if (origens.size === 0 && /Unhandled (Errors?|Rejection)/.test(saidaTexto)) {
    for (const m of saidaTexto.matchAll(/(?:^|\s)(src\/[^\s:]+\.[cm]?[tj]sx?):\d+:\d+/gm)) origens.add(m[1])
  }
  for (const o of origens) {
    const arquivo = rel(path.resolve(root, 'api', o))
    if (fs.existsSync(path.join(root, arquivo))) violacoes.push({ regra: 'G3', arquivo, detalhe: 'erro não capturado durante o teste (Unhandled Error/Rejection)' })
  }
  // Nenhum *.test.ts de api/src fora da execução (include do vitest.config.mts, pasta com ponto).
  for (const f of listarArquivos(root, ['api/src']).filter((f) => f.endsWith('.test.ts'))) {
    if (!rodados.has(f)) violacoes.push({ regra: 'G3', arquivo: f, detalhe: 'fora da execução: o vitest não rodou este arquivo de teste' })
  }
  const falhas = []
  if ((rel_.numTotalTestSuites ?? 0) === 0) falhas.push({ regra: 'G3', alvo: 'api/vitest.config.mts', motivo: 'nenhum arquivo de teste encontrado' })
  if (r.code !== 0 && violacoes.length === 0) {
    falhas.push({ regra: 'G3', alvo: 'api/vitest.config.mts', motivo: `vitest saiu com ${r.code} sem arquivo falhando (erro fora dos testes?): ${resumo(r.stderr || r.stdout)}` })
  }
  return { violacoes, falhas }
}

// ---------- G4, G6, G7, G8, G9: dependency-cruiser ----------
// Analisa a pasta inteira (src, prisma, test, configs como vite.config.ts), menos `node_modules/` e
// `dist/` no topo: G7 vale para todo api/ e G8 para todo web/. As outras regras filtram por
// `^api/src/` / `^(api|web)/src/` no `from`. Os alvos são passados um a um em vez de `exclude`,
// que descartaria as arestas para os pacotes (ver .dependency-cruiser.cjs).
const REGRAS_DEPCRUISE = ['G4', 'G6', 'G7', 'G8', 'G9']
const FORA_DO_PACOTE = new Set(['node_modules', 'dist'])
const EXT_CODIGO = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
function alvosDoPacote(pasta) {
  return fs.readdirSync(path.join(root, pasta), { withFileTypes: true })
    .filter((i) => !FORA_DO_PACOTE.has(i.name) && (i.isDirectory() || (i.isFile() && EXT_CODIGO.test(i.name) && !i.name.endsWith('.d.ts'))))
    .map((i) => `${pasta}/${i.name}`)
    .sort()
}
async function depcruise(pasta) {
  exigir(bin.depcruise, DICA_RAIZ)
  const r = await executar(process.execPath, [
    bin.depcruise, ...alvosDoPacote(pasta), '--config', '.dependency-cruiser.cjs', '--ts-config', `${pasta}/tsconfig.json`, '--output-type', 'json',
  ])
  let res
  try {
    res = JSON.parse(r.stdout)
  } catch {
    return { violacoes: [], falhas: REGRAS_DEPCRUISE.map((regra) => ({ regra, alvo: `${pasta}/`, motivo: `dependency-cruiser não rodou (código ${r.code}): ${resumo(r.stderr || r.stdout)}` })) }
  }
  const violacoes = []
  const falhas = []
  for (const v of res.summary?.violations ?? []) {
    const regra = v.rule.name.split('-')[0]
    if (!REGRAS.includes(regra)) {
      falhas.push({ regra: 'G9', alvo: '.dependency-cruiser.cjs', motivo: `regra sem ID: ${v.rule.name}` })
      continue
    }
    if (v.cycle?.length) {
      const membros = v.cycle.map((c) => (typeof c === 'string' ? c : c.name))
      const caminho = [v.from, ...membros].join(' → ')
      for (const m of new Set([v.from, ...membros])) {
        if (/^(api|web)\/src\//.test(m)) violacoes.push({ regra, arquivo: m, detalhe: `ciclo: ${caminho}` })
      }
    } else {
      violacoes.push({ regra, arquivo: v.from, detalhe: `importa ${v.to} (${v.rule.name})` })
    }
  }
  // Sanidade: a configuração usada tem uma regra `error` para cada ID e as opções que sustentam as regras
  // (`module.exports = {}` ou uma regra apagada passariam calados).
  const usadas = res.summary?.ruleSetUsed?.forbidden ?? []
  for (const regra of REGRAS_DEPCRUISE) {
    if (!usadas.some((u) => u.name?.startsWith(`${regra}-`) && u.severity === 'error')) {
      falhas.push({ regra, alvo: '.dependency-cruiser.cjs', motivo: `nenhuma regra ${regra}-* com severity "error" no ruleSet usado` })
    }
  }
  const op = res.summary?.optionsUsed ?? {}
  if (op.tsPreCompilationDeps !== true) falhas.push({ regra: 'G6', alvo: '.dependency-cruiser.cjs', motivo: 'tsPreCompilationDeps precisa ser true (sem ela imports só de tipo somem)' })
  for (const k of ['exclude', 'includeOnly', 'focus', 'reaches', 'collapse']) {
    if (op[k] !== undefined) falhas.push({ regra: 'G9', alvo: '.dependency-cruiser.cjs', motivo: `opção ${k} descarta módulos ou arestas do grafo` })
  }
  const modulos = res.summary?.totalCruised ?? res.modules?.length ?? 0
  if (modulos === 0) falhas.push({ regra: 'G9', alvo: `${pasta}/`, motivo: 'dependency-cruiser não analisou nenhum módulo' })
  return { violacoes, falhas }
}

// ---------- G10: knip ----------
async function g10() {
  exigir(bin.knip, DICA_RAIZ)
  const r = await executar(process.execPath, [
    bin.knip, '--config', 'knip.json', '--no-progress', '--no-config-hints', '--no-gitignore', '--workspace', 'api', '--workspace', 'web',
    '--include', 'files,exports,types,nsExports,nsTypes,dependencies,devDependencies,optionalPeerDependencies',
    '--reporter', 'json',
  ])
  let res
  try {
    res = JSON.parse(r.stdout)
  } catch {
    return { violacoes: [], falhas: [{ regra: 'G10', alvo: 'knip.json', motivo: `knip não rodou (código ${r.code}): ${resumo(r.stderr || r.stdout)}` }] }
  }
  const violacoes = []
  for (const issue of res.issues ?? []) {
    for (const f of issue.files ?? []) violacoes.push({ regra: 'G10', arquivo: f.name ?? issue.file, detalhe: 'arquivo sem uso' })
    for (const tipo of ['dependencies', 'devDependencies', 'optionalPeerDependencies']) {
      for (const d of issue[tipo] ?? []) violacoes.push({ regra: 'G10', arquivo: issue.file, extra: d.name, detalhe: `${tipo} sem uso: ${d.name}` })
    }
    for (const tipo of ['exports', 'types', 'nsExports', 'nsTypes']) {
      for (const e of issue[tipo] ?? []) violacoes.push({ regra: 'G10', arquivo: issue.file, detalhe: `${e.line ?? 0}:${e.col ?? 0} ${tipo === 'types' || tipo === 'nsTypes' ? 'tipo exportado' : 'export'} sem uso: ${e.name}` })
    }
  }
  const falhas = []
  if (r.code !== 0 && violacoes.length === 0) falhas.push({ regra: 'G10', alvo: 'knip.json', motivo: `knip saiu com ${r.code}: ${resumo(r.stderr || r.stdout)}` })
  falhas.push(...sanidadeKnip())
  violacoes.push(...dependenciasOpcionaisSemUso(root))
  return { violacoes, falhas }
}

// Sanidade do knip.json: só as chaves conhecidas, nenhuma que esconda resultado (ignore*, tags,
// exclude...), `includeEntryExports` ligado e a única exceção documentada (exports do vite.config.ts).
const CHAVES_KNIP = new Set(['$schema', 'includeEntryExports', 'workspaces'])
const CHAVES_WORKSPACE = new Set(['entry', 'project', 'vitest', 'vite'])
function sanidadeKnip() {
  const falha = (motivo) => ({ regra: 'G10', alvo: 'knip.json', motivo })
  let cfg
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(root, 'knip.json'), 'utf8'))
  } catch (e) {
    return [falha(`knip.json ilegível: ${e.message}`)]
  }
  const falhas = []
  for (const k of Object.keys(cfg)) if (!CHAVES_KNIP.has(k)) falhas.push(falha(`chave não permitida: ${k}`))
  if (cfg.includeEntryExports !== true) falhas.push(falha('includeEntryExports precisa ser true'))
  for (const [nome, w] of Object.entries(cfg.workspaces ?? {})) {
    for (const k of Object.keys(w)) {
      if (CHAVES_WORKSPACE.has(k)) continue
      if (nome === 'web' && k === 'ignoreIssues' && JSON.stringify(w[k]) === JSON.stringify({ 'vite.config.ts': ['exports'] })) continue
      falhas.push(falha(`chave não permitida em workspaces.${nome}: ${k}`))
    }
  }
  return falhas
}

// ---------- G5, G6 (tipo global Express), G11, G12: varredor próprio ----------
async function varredor() {
  return { violacoes: varrer(root).map((a) => ({ ...a, detalhe: `${a.linha} ${a.detalhe}` })), falhas: [] }
}

// ---------- G13: AGENTS.md ----------
async function g13() {
  return { violacoes: conferirDocsDeAgentes(root).map((p) => ({ regra: 'G13', arquivo: p.arquivo, extra: p.termo, detalhe: `${p.linha} ${p.detalhe}` })), falhas: [] }
}

// ---------- orquestração ----------
const VERIFICACOES = [
  { nome: 'tsc api/', regras: ['G1'], rodar: () => g1('api') },
  { nome: 'tsc web/', regras: ['G1'], rodar: () => g1('web') },
  { nome: 'eslint api/ web/', regras: ['G2'], rodar: g2 },
  { nome: 'vitest api/src/**/*.test.ts', regras: ['G3'], rodar: g3 },
  { nome: 'dependency-cruiser api/ (menos node_modules, dist)', regras: REGRAS_DEPCRUISE, rodar: () => depcruise('api') },
  { nome: 'dependency-cruiser web/ (menos node_modules, dist)', regras: REGRAS_DEPCRUISE, rodar: () => depcruise('web') },
  { nome: 'knip api/ web/', regras: ['G10'], rodar: g10 },
  { nome: 'varredor (AST) api/src web/src (G8: web/ inteiro)', regras: ['G3', 'G4', 'G5', 'G6', 'G8', 'G10', 'G11', 'G12'], rodar: varredor },
  { nome: 'AGENTS.md e CLAUDE.md', regras: ['G13'], rodar: g13 },
]

const inicio = Date.now()
const escolhidas = VERIFICACOES.filter((v) => v.regras.some((r) => selecionadas.has(r)))
const resultados = await Promise.all(
  escolhidas.map(async (v) => {
    try {
      const r = await v.rodar()
      return { ...v, ...r }
    } catch (e) {
      return { ...v, violacoes: [], falhas: v.regras.map((regra) => ({ regra, alvo: v.nome, motivo: e?.message ?? String(e) })) }
    }
  }),
)

const linhas = new Set()
const falhasTodas = []
for (const r of resultados) {
  const viol = r.violacoes.filter((x) => selecionadas.has(x.regra))
  const falhas = r.falhas.filter((x) => selecionadas.has(x.regra))
  const estado = falhas.length ? 'FALHOU AO RODAR' : viol.length ? `${viol.length} problema(s)` : 'ok'
  console.log(`== ${r.nome} [${r.regras.filter((x) => selecionadas.has(x)).join(',')}]: ${estado}`)
  for (const x of viol) {
    console.log(`   [${x.regra}] ${x.arquivo}: ${x.detalhe}`)
    linhas.add(`${x.regra} ${x.arquivo}${x.extra ? ` ${x.extra}` : ''}`)
  }
  for (const f of falhas) {
    console.log(`   [${f.regra}] FALHA AO RODAR ${f.alvo}: ${f.motivo}`)
    falhasTodas.push(f)
  }
}

const numero = (l) => Number(l.split(' ')[0].slice(1))
const lista = [...linhas].sort((a, b) => numero(a) - numero(b) || a.localeCompare(b))
const segundos = ((Date.now() - inicio) / 1000).toFixed(1)
console.log()
if (lista.length === 0 && falhasTodas.length === 0) {
  console.log(`Gates OK (${[...selecionadas].join(',')}) em ${segundos}s.`)
  process.exit(0)
}
for (const l of new Set(falhasTodas.map((f) => `${f.regra} ${f.alvo} FALHA-AO-RODAR`))) lista.push(l)
console.log(`Violações (${lista.length}) em ${segundos}s:`)
for (const l of lista) console.log(l)
process.exit(1)
