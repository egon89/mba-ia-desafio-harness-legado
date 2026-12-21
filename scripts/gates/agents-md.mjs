// G13: documentação para agentes não cita caminho nem comando que não existe.
// Docs conferidos: AGENTS.md e CLAUDE.md da raiz e os de qualquer subpasta de api/ e web/
// (o agente lê o arquivo de instruções mais próximo da pasta em que trabalha).
// O AGENTS.md da raiz tem no máximo 60 linhas (limite do enunciado): `G13 AGENTS.md mais de 60 linhas (N)`.
// Em cada doc, confere os trechos entre crases, os links `[x](caminho)` e, no CLAUDE.md, os `@arquivo`:
// - caminho (tem `/` ou termina numa extensão conhecida) existe NO CONTEXTO em que é citado, numa
//   única base (ou é gerado e está no .gitignore, ex.: `api/.env`):
//   1. `./x` e `../x`: a partir da pasta do doc;
//   2. com mais de um segmento e o primeiro é um item da raiz (`api/src/x`, `docs/gates.md`,
//      `.githooks/pre-commit`, `.run/logs/`): a partir da raiz, e só dela;
//   3. caminho curto (`domain/errors.ts`, `utils/`, `main.ts`) num item de lista que começa por uma
//      pasta seguida de dois-pontos (`` `api/src/`: `main.ts`, `utils/` ``): a partir dessa pasta, e só
//      dela, até o fim do item;
//   4. caminho curto sem essa base: no doc da raiz, a partir da raiz (então `domain/errors.ts` solto é
//      G13: escreva o caminho completo); num doc de subpasta, a pasta do doc e, se não houver lá, a raiz.
//   `{a,b}`: cada alternativa precisa existir; `*`/`**`: precisa casar com algum arquivo do repositório;
// - comando (`npm run x`, `npm test`, `npm ci`, `cd pasta`, `node/bash/sh arquivo`, encadeados com
//   `&&`), rodado na pasta do doc: o script existe no package.json da pasta em que o comando roda,
//   e a pasta e o arquivo existem;
// - `<...>` é placeholder e é aceito (o doc precisa explicar como preenchê-lo).
// Uso direto: node scripts/gates/agents-md.mjs (imprime JSON).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const EXT = /\.(md|ts|tsx|mts|cts|js|mjs|cjs|jsx|json|sh|ya?ml|toml|prisma|sql|css|html|txt)$/
export const LIMITE_LINHAS = 60
const NOMES_DOCS = new Set(['AGENTS.md', 'CLAUDE.md'])
const posix = path.posix

const placeholder = (t) => /<[^>]+>/.test(t)

function expandirChaves(t) {
  const m = t.match(/^(.*?)\{([^{}]*)\}(.*)$/)
  if (!m) return [t]
  return m[2].split(',').flatMap((alt) => expandirChaves(m[1] + alt + m[3]))
}

function globParaRegex(g) {
  let re = ''
  for (let i = 0; i < g.length; i++) {
    const c = g[i]
    if (c === '*' && g[i + 1] === '*') {
      re += '.*'
      i++
      if (g[i + 1] === '/') i++
    } else if (c === '*') re += '[^/]*'
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}/?$`)
}

function arquivosDoRepo(root) {
  try {
    return execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
  } catch {
    return null
  }
}

function ignoradoPeloGit(root, rel) {
  try {
    execFileSync('git', ['-C', root, 'check-ignore', '-q', '--no-index', rel], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

// Docs de agente: os da raiz e os de qualquer subpasta de api/ e web/ (menos node_modules).
export function listarDocs(root) {
  const docs = [...NOMES_DOCS].filter((n) => fs.existsSync(path.join(root, n)))
  const andar = (relDir) => {
    const abs = path.join(root, relDir)
    if (!fs.existsSync(abs)) return
    for (const item of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = posix.join(relDir, item.name)
      if (item.isDirectory() && item.name !== 'node_modules' && item.name !== '.git') andar(rel)
      else if (item.isFile() && NOMES_DOCS.has(item.name)) docs.push(rel)
    }
  }
  andar('api')
  andar('web')
  return docs
}

function conferirDoc(root, doc, lista) {
  const problemas = []
  const dirDoc = posix.dirname(doc)
  const linhas = fs.readFileSync(path.join(root, doc), 'utf8').split('\n')
  const existe = (rel) => fs.existsSync(path.join(root, rel))

  // Itens da raiz (pastas e arquivos do topo); um caminho que começa por um deles é "ancorado".
  const entradasRaiz = new Set(fs.readdirSync(root).filter((n) => n !== '.git'))
  const ancorado = (t) => {
    const seg = t.split('/')[0]
    return entradasRaiz.has(seg) || ignoradoPeloGit(root, seg)
  }
  const multiSegmento = (t) => t.replace(/\/+$/, '').includes('/')

  // Bases (em ordem) para um caminho, dado o contexto `base` (pasta do item de lista, ou null).
  const basesPara = (t, base) => {
    if (t.startsWith('./') || t.startsWith('../')) return [dirDoc]
    if (multiSegmento(t) && ancorado(t)) return ['.']
    if (base) return [base]
    if (dirDoc === '.') return ['.']
    return [dirDoc, '.']
  }
  const existeEm = (b, limpo) => {
    const alvo = posix.normalize(posix.join(b, limpo))
    if (alvo.startsWith('..')) return false
    if (limpo.includes('*')) {
      if (!lista) return false
      const re = globParaRegex(alvo)
      return lista.some((f) => re.test(f))
    }
    return existe(alvo) || ignoradoPeloGit(root, alvo)
  }
  const existeCaminho = (t, base) => {
    const limpo = t.replace(/[.,;:]+$/, '')
    return basesPara(limpo, base).some((b) => existeEm(b, limpo))
  }
  const explicar = (t, base) => {
    const limpo = t.replace(/[.,;:]+$/, '')
    const bases = basesPara(limpo, base)
    if (bases.length === 1 && bases[0] === base) return `caminho inexistente: ${posix.join(base, limpo)} (curto, citado sob \`${base}/\`)`
    if (bases.length === 1 && bases[0] === '.' && dirDoc === '.' && !ancorado(limpo)) {
      return `caminho inexistente na raiz: ${limpo} (caminho curto sem pasta-base no item: escreva o caminho completo)`
    }
    return `caminho inexistente: ${limpo}`
  }
  const pareceCaminho = (t) =>
    !/\s/.test(t) && !placeholder(t) && !/^[a-z]+:\/\//i.test(t) && !t.startsWith('@') && !t.startsWith('-') &&
    (t.includes('/') || EXT.test(t))

  const scriptsDe = (dir) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json'), 'utf8')).scripts ?? {}
    } catch {
      return null
    }
  }

  const conferirComando = (cmd, registrar) => {
    let cwd = dirDoc
    for (const parte of cmd.split(/&&|\|\||;|\|/).map((p) => p.trim()).filter(Boolean)) {
      const tokens = parte.split(/\s+/).filter((t) => !/^[A-Z_][A-Z0-9_]*=/.test(t))
      if (tokens.length === 0) continue
      const [prog, ...args] = tokens
      if (prog === 'cd') {
        const alvo = args[0]
        if (alvo && !placeholder(alvo)) {
          const novo = posix.normalize(posix.join(cwd, alvo))
          if (!existe(novo)) registrar(`pasta inexistente em \`${cmd}\`: ${alvo}`)
          cwd = novo
        }
      } else if (prog === 'npm') {
        const sub = args[0]
        const scripts = scriptsDe(cwd)
        if (scripts === null) {
          registrar(`\`${cmd}\`: não há package.json em ${cwd}`)
        } else if (sub === 'run' || sub === 'run-script') {
          const nome = args[1]
          if (nome && !placeholder(nome) && !(nome in scripts)) registrar(`script inexistente em ${posix.join(cwd, 'package.json')}: npm run ${nome}`)
        } else if (['test', 't', 'stop', 'restart'].includes(sub)) {
          const nome = sub === 't' ? 'test' : sub
          if (!(nome in scripts)) registrar(`script inexistente em ${posix.join(cwd, 'package.json')}: npm ${sub}`)
        } else if (sub === 'ci') {
          if (!existe(posix.join(cwd, 'package-lock.json'))) registrar(`\`${cmd}\`: ${posix.join(cwd, 'package-lock.json')} não existe`)
        }
      } else if (['node', 'bash', 'sh'].includes(prog)) {
        const i = args.findIndex((a) => !a.startsWith('-'))
        const alvo = args[i]
        if (alvo && !placeholder(alvo) && !existe(posix.join(cwd, alvo))) registrar(`arquivo inexistente em \`${cmd}\`: ${alvo}`)
        for (const a of args.slice(i + 1)) {
          if (pareceCaminho(a) && !existe(posix.join(cwd, a))) registrar(`caminho inexistente em \`${cmd}\`: ${a}`)
        }
      }
    }
  }

  // Contexto: um item de lista que começa por `pasta/`: dá a base dos caminhos curtos até o fim do item.
  // O item acaba no próximo item, num título ou numa linha em branco.
  let base = null
  linhas.forEach((texto, i) => {
    if (/^\s*([-*+]|\d+\.)\s/.test(texto) || /^\s*#/.test(texto) || texto.trim() === '') base = null
    const trechos = []
    for (const m of texto.matchAll(/`([^`]+)`/g)) {
      trechos.push({ t: m[1].trim(), pos: m.index, cabeca: texto[m.index + m[0].length] === ':' })
    }
    for (const m of texto.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (!/^([a-z]+:|#)/i.test(m[1])) trechos.push({ t: m[1].split('#')[0], caminho: true, pos: m.index })
    }
    if (posix.basename(doc) === 'CLAUDE.md') {
      const semCodigo = texto.replace(/`[^`]*`/g, (c) => ' '.repeat(c.length))
      for (const m of semCodigo.matchAll(/(?:^|\s)@([^\s`]+)/g)) trechos.push({ t: m[1], caminho: true, pos: m.index })
    }
    trechos.sort((a, b) => a.pos - b.pos)
    for (const { t, caminho, cabeca } of trechos) {
      const registrar = (detalhe) => problemas.push({ regra: 'G13', arquivo: doc, linha: i + 1, termo: t, detalhe })
      if (!caminho && (/^(npm|cd|node|bash|sh)\s/.test(t) || /^[A-Z_][A-Z0-9_]*=\S*\s+(npm|node|bash|sh)\s/.test(t))) {
        conferirComando(t, registrar)
      } else if (caminho || pareceCaminho(t)) {
        for (const alt of expandirChaves(t)) {
          if (!existeCaminho(alt, base)) registrar(explicar(alt, base))
        }
        if (cabeca && t.endsWith('/') && !t.includes('*') && !/[{}]/.test(t)) {
          base = posix.normalize(posix.join(basesPara(t, base)[0], t)).replace(/\/+$/, '')
        }
      }
    }
  })
  return problemas
}

export function conferirDocsDeAgentes(root) {
  const docs = listarDocs(root)
  if (!docs.includes('AGENTS.md')) {
    return [{ regra: 'G13', arquivo: 'AGENTS.md', linha: 0, termo: 'AGENTS.md', detalhe: 'AGENTS.md não existe na raiz' }]
  }
  const lista = arquivosDoRepo(root)
  const problemas = docs.flatMap((doc) => conferirDoc(root, doc, lista))
  // Mesma conta do `wc -l`: número de quebras de linha.
  const n = (fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').match(/\n/g) ?? []).length
  if (n > LIMITE_LINHAS) {
    problemas.push({ regra: 'G13', arquivo: 'AGENTS.md', linha: n, termo: `mais de ${LIMITE_LINHAS} linhas (${n})`, detalhe: `o AGENTS.md da raiz tem ${n} linhas; o limite é ${LIMITE_LINHAS}` })
  }
  return problemas
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  console.log(JSON.stringify(conferirDocsDeAgentes(root), null, 2))
}
