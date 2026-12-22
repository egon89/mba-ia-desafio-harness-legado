#!/usr/bin/env node
// Mudança de dependência sem reescrever o package-lock.json (incidentes 7 e 9 de docs/incidentes.md).
// O npm desta máquina (11.x) recalcula metadados (`"peer": true`, `license`...) de pacotes que ninguém
// tocou em qualquer `npm install`/`npm uninstall`: tirar o lodash virou um diff de 51 linhas no lock.
//
//   node scripts/lockfile.mjs preservar <pasta>
//     Depois de `npm uninstall x`/`npm install x` em <pasta>: devolve a cada pacote do lock que continua
//     na mesma versão (mesmo version, resolved e integrity) a entrada exata do lock do HEAD. Sobram no
//     diff só as entradas adicionadas, removidas ou que mudaram de versão, e a entrada da raiz ("").
//   node scripts/lockfile.mjs conferir
//     Usado pelo .githooks/pre-commit: recusa se algum package-lock.json do commit (índice) muda uma
//     entrada que tem a mesma versão no HEAD, isto é, só metadado de pacote não tocado.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const git = (args, cwd) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return r.status === 0 ? r.stdout : null
}

const mesmaVersao = (a, b) =>
  a && b && a.version === b.version && a.resolved === b.resolved && a.integrity === b.integrity && a.link === b.link

// Chaves de `packages` (fora a raiz "") presentes nos dois locks, na mesma versão, com conteúdo diferente.
function soMetadado(antigo, novo) {
  const a = antigo.packages ?? {}
  const n = novo.packages ?? {}
  return Object.keys(n).filter(
    (k) => k !== '' && k in a && mesmaVersao(a[k], n[k]) && JSON.stringify(a[k]) !== JSON.stringify(n[k]),
  )
}

function preservar(pasta) {
  if (!pasta) throw new Error('uso: node scripts/lockfile.mjs preservar <pasta>')
  const lock = path.resolve(pasta, 'package-lock.json')
  const raiz = git(['rev-parse', '--show-toplevel'], path.dirname(lock))?.trim()
  if (!raiz || !fs.existsSync(lock)) throw new Error(`${lock} não existe ou não está num repositório git`)
  const rel = path.relative(raiz, lock).split(path.sep).join('/')
  const doHead = git(['show', `HEAD:${rel}`], raiz)
  if (doHead === null) throw new Error(`${rel} não existe no HEAD: nada a preservar`)
  const antigo = JSON.parse(doHead)
  const novo = JSON.parse(fs.readFileSync(lock, 'utf8'))
  const chaves = soMetadado(antigo, novo)
  for (const k of chaves) novo.packages[k] = antigo.packages[k]
  fs.writeFileSync(lock, JSON.stringify(novo, null, 2) + '\n')
  console.log(`${rel}: ${chaves.length} entrada(s) de pacote não tocado devolvida(s) ao conteúdo do HEAD.`)
  console.log(`Confira: git diff --stat -- ${rel} e (cd ${path.dirname(rel)} && npm ci).`)
}

function conferir() {
  const raiz = git(['rev-parse', '--show-toplevel'], process.cwd())?.trim()
  if (!raiz) throw new Error('fora de um repositório git')
  const locks = (git(['diff', '--cached', '--name-only', '--diff-filter=M'], raiz) ?? '')
    .split('\n')
    .filter((f) => f === 'package-lock.json' || f.endsWith('/package-lock.json'))
  let problemas = 0
  for (const rel of locks) {
    const doHead = git(['show', `HEAD:${rel}`], raiz)
    const doIndice = git(['show', `:${rel}`], raiz)
    if (doHead === null || doIndice === null) continue
    let chaves
    try {
      chaves = soMetadado(JSON.parse(doHead), JSON.parse(doIndice))
    } catch {
      console.error(`${rel}: JSON inválido no HEAD ou no índice.`)
      problemas++
      continue
    }
    if (chaves.length === 0) continue
    problemas++
    const dir = path.posix.dirname(rel)
    console.error(`${rel}: ${chaves.length} pacote(s) na mesma versão com metadado reescrito pelo npm, ex.:`)
    for (const k of chaves.slice(0, 5)) console.error(`  ${k}`)
    console.error(`  corrija com: node scripts/lockfile.mjs preservar ${dir} && git add ${rel}`)
  }
  return problemas === 0
}

const [cmd, arg] = process.argv.slice(2)
try {
  if (cmd === 'preservar') preservar(arg)
  else if (cmd === 'conferir') process.exit(conferir() ? 0 : 1)
  else {
    console.error('uso: node scripts/lockfile.mjs preservar <pasta> | conferir')
    process.exit(2)
  }
} catch (err) {
  console.error(err.message)
  process.exit(2)
}
