// G10, complemento do knip: dependência declarada em `optionalDependencies` ou `peerDependencies` de
// api/package.json e web/package.json que nenhum arquivo do pacote importa. O knip não olha esses dois
// campos (só `dependencies` e `devDependencies`), então uma dependência sem uso passava ali.
// Lê todos os arquivos de código do pacote (src, prisma, test, configs), menos node_modules/ e dist/.
// Conta como uso: import/export from, import(), require(), `typeof import()`, `/// <reference types>`;
// `@types/x` conta como usado se `x` for importado.
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { especificadores, listarArquivos } from './varredor.mjs'

const PACOTES = ['api', 'web']
const CAMPOS = ['optionalDependencies', 'peerDependencies']
const FORA = new Set(['node_modules', 'dist'])
const EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/

const nomeDoPacote = (spec) => {
  if (!spec || spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) return undefined
  const partes = spec.split('/')
  return spec.startsWith('@') ? partes.slice(0, 2).join('/') : partes[0]
}

function importadosPor(root, pasta) {
  const arquivos = []
  for (const item of fs.readdirSync(path.join(root, pasta), { withFileTypes: true })) {
    if (FORA.has(item.name)) continue
    if (item.isDirectory()) arquivos.push(...listarArquivos(root, [`${pasta}/${item.name}`]))
    else if (item.isFile() && EXT.test(item.name)) arquivos.push(`${pasta}/${item.name}`)
  }
  const usados = new Set()
  for (const arquivo of arquivos) {
    const codigo = fs.readFileSync(path.join(root, arquivo), 'utf8')
    const sf = ts.createSourceFile(arquivo, codigo, ts.ScriptTarget.Latest, true)
    for (const r of sf.typeReferenceDirectives) usados.add(nomeDoPacote(r.fileName))
    const andar = (n) => {
      for (const s of especificadores(n)) usados.add(nomeDoPacote(s))
      ts.forEachChild(n, andar)
    }
    andar(sf)
  }
  usados.delete(undefined)
  return usados
}

export function dependenciasOpcionaisSemUso(root) {
  const achados = []
  for (const pasta of PACOTES) {
    const arquivo = `${pasta}/package.json`
    const pkg = JSON.parse(fs.readFileSync(path.join(root, arquivo), 'utf8'))
    const declaradas = CAMPOS.flatMap((campo) => Object.keys(pkg[campo] ?? {}).map((nome) => ({ campo, nome })))
    if (declaradas.length === 0) continue
    const usados = importadosPor(root, pasta)
    for (const { campo, nome } of declaradas) {
      const base = nome.startsWith('@types/') ? nome.slice('@types/'.length).replace(/^(.+)__(.+)$/, '@$1/$2') : nome
      if (!usados.has(nome) && !usados.has(base)) achados.push({ regra: 'G10', arquivo, extra: nome, detalhe: `${campo} sem uso: ${nome}` })
    }
  }
  return achados
}
