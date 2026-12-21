// Varredor próprio (G5, G11, G12, o tipo global `Express.*` da G6 e reforços de G3, G4, G8 e G10), sobre a AST do compilador
// do TypeScript: comentário não conta, e as várias formas de escrever o mesmo acesso contam.
// Lê api/src e web/src; para G8 lê também o resto de web/ (configs como vite.config.ts), menos
// node_modules/ e dist/. Uso direto: node scripts/gates/varredor.mjs (imprime JSON).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const EXTENSOES = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])
const PASTAS = ['api/src', 'web/src']
// Exceções que definem as próprias regras.
const CONFIG = ['api/src/config/', 'web/src/config/']
const PRISMA_UNICO = 'api/src/repositories/prisma.ts'

// Arquivos de web/ fora de web/src (só G8 vale neles), sem node_modules/ e dist/ do topo.
const PACOTE_SO_G8 = 'web'
const FORA_DO_PACOTE = new Set(['node_modules', 'dist', 'src'])
function listarRestoDoPacote(root, pasta) {
  const saida = []
  for (const item of fs.readdirSync(path.join(root, pasta), { withFileTypes: true })) {
    if (FORA_DO_PACOTE.has(item.name)) continue
    const rel = `${pasta}/${item.name}`
    if (item.isDirectory()) saida.push(...listarArquivos(root, [rel]))
    else if (EXTENSOES.has(path.extname(item.name))) saida.push(rel)
  }
  return saida.sort()
}

export function listarArquivos(root, pastas = PASTAS) {
  const saida = []
  const andar = (abs) => {
    if (!fs.existsSync(abs)) throw new Error(`pasta não encontrada: ${path.relative(root, abs)}`)
    for (const item of fs.readdirSync(abs, { withFileTypes: true })) {
      const filho = path.join(abs, item.name)
      if (item.isDirectory()) {
        if (item.name !== 'node_modules') andar(filho)
      } else if (EXTENSOES.has(path.extname(item.name))) {
        saida.push(path.relative(root, filho).split(path.sep).join('/'))
      }
    }
  }
  for (const p of pastas) andar(path.join(root, p))
  return saida.sort()
}

function scriptKind(arquivo) {
  const ext = path.extname(arquivo)
  if (ext === '.tsx') return ts.ScriptKind.TSX
  if (ext === '.jsx') return ts.ScriptKind.JSX
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

const ehEmbrulho = (n) =>
  ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) ||
  ts.isSatisfiesExpression?.(n) || ts.isTypeAssertionExpression(n)

const desembrulhar = (n) => {
  while (
    n &&
    (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) ||
      ts.isSatisfiesExpression?.(n) || ts.isTypeAssertionExpression(n))
  ) {
    n = n.expression
  }
  return n
}

const textoLiteral = (n) =>
  n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined

// Nome do membro acessado: `a.b` → 'b'; `a['b']` → 'b'; `a?.b` → 'b'.
function nomeDoMembro(n) {
  if (ts.isPropertyAccessExpression(n)) return n.name.text
  if (ts.isElementAccessExpression(n)) return textoLiteral(desembrulhar(n.argumentExpression))
  return undefined
}

const MODULOS_PROCESS = new Set(['process', 'node:process'])
const MODULOS_OS = new Set(['os', 'node:os'])
const MODULOS_PRISMA = /^@prisma\/client(\/|$)|^\.prisma\/client/

// O identificador está em posição de tipo (anotação, `typeof X` de tipo, `implements X`, `interface ... extends X`,
// `import type`/`export type`)? Lá ele não cria nada em tempo de execução.
function emPosicaoDeTipo(n) {
  for (let p = n.parent, filho = n; p; filho = p, p = p.parent) {
    if (p.kind >= ts.SyntaxKind.FirstTypeNode && p.kind <= ts.SyntaxKind.LastTypeNode) return true
    if (ts.isExpressionWithTypeArguments(p)) {
      const h = p.parent
      if (h && ts.isHeritageClause(h)) return h.token === ts.SyntaxKind.ImplementsKeyword || ts.isInterfaceDeclaration(h.parent)
      return false
    }
    if (ts.isExportSpecifier(p)) return p.isTypeOnly || p.parent.parent.isTypeOnly
    if (ts.isImportSpecifier(p) || ts.isImportClause(p)) return true
    if (ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)) return true
    if (ts.isExpression(p) && !ts.isExpressionWithTypeArguments(filho) || ts.isStatement(p)) return false
  }
  return false
}
// Membros de `process` proibidos fora de config/: os que dão acesso ao ambiente ou a outro jeito de
// chegar nele (`report` inclui o ambiente, `binding`/`_linkedBinding` expõem o interno do Node,
// `getBuiltinModule('process')` devolve o próprio process, `loadEnvFile` carrega .env). Qualquer outro
// membro (`exit`, `cpuUsage`, `removeAllListeners`...) é permitido. Acesso dinâmico (`process[nome]`)
// e qualquer uso de `process` como valor (argumento, spread, propriedade, retorno) continuam G5.
const MEMBROS_PROIBIDOS = new Set(['env', 'binding', '_linkedBinding', 'report', 'mainModule', 'getBuiltinModule', 'loadEnvFile'])
const GLOBAIS = new Set(['globalThis', 'global', 'window', 'self'])

// Nomes declarados por um nome de ligação (`x`, `{ a, b: c }`, `[d, ...e]`).
function nomesDeLigacao(nome) {
  if (!nome) return []
  if (ts.isIdentifier(nome)) return [nome.text]
  if (ts.isObjectBindingPattern(nome) || ts.isArrayBindingPattern(nome)) {
    return nome.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : nomesDeLigacao(e.name)))
  }
  return []
}

function ehRequireDe(n, modulos) {
  n = desembrulhar(n)
  return (
    n && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'require' &&
    n.arguments.length === 1 && modulos.has(textoLiteral(n.arguments[0]))
  )
}

const ehImportMetaLiteral = (n) =>
  n && ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword && n.name.text === 'meta'

// Textos de módulo/caminho que um nó cita: import/export ... from 'x', import('x'), require('x'),
// import x = require('x'), typeof import('x'), e as formas do Vite/ESM que também carregam arquivo:
// import.meta.glob('x' | ['x', '!y']), import.meta.resolve('x'), new URL('x', import.meta.url).
export function especificadores(n) {
  if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) return [textoLiteral(n.moduleSpecifier)].filter(Boolean)
  if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) return [textoLiteral(n.moduleReference.expression)].filter(Boolean)
  if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) return [textoLiteral(n.argument.literal)].filter(Boolean)
  if (ts.isCallExpression(n) && n.arguments.length >= 1) {
    const f = desembrulhar(n.expression)
    if (f.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(f) && f.text === 'require')) return [textoLiteral(n.arguments[0])].filter(Boolean)
    if (ts.isPropertyAccessExpression(f) && ehImportMetaLiteral(desembrulhar(f.expression)) && /^(glob|globEager|resolve)$/.test(f.name.text)) {
      const a = desembrulhar(n.arguments[0])
      const lista = ts.isArrayLiteralExpression(a) ? a.elements.map((e) => textoLiteral(desembrulhar(e))) : [textoLiteral(a)]
      return lista.filter(Boolean).map((t) => t.replace(/^!/, ''))
    }
  }
  if (ts.isNewExpression(n) && n.arguments?.length >= 2) {
    const f = desembrulhar(n.expression)
    const base = desembrulhar(n.arguments[1])
    if (ts.isIdentifier(f) && f.text === 'URL' && ts.isPropertyAccessExpression(base) && base.name.text === 'url' &&
      ehImportMetaLiteral(desembrulhar(base.expression))) {
      return [textoLiteral(desembrulhar(n.arguments[0]))].filter(Boolean)
    }
  }
  return []
}

// Comentário que esconde export sem uso do knip (G10): o knip nunca reporta export marcado com
// `@public`, `@beta` ou `@alias` (fixo no código dele, sem opção para desligar), e `@internal` muda o
// resultado com `--production`. Em api/src e web/src essas tags são proibidas em qualquer comentário.
const TAG_QUE_ESCONDE_EXPORT = /(^|[\s*{])@(public|beta|alias|internal)\b/
// Modificadores de teste que escondem falha (G3): `.only` (com outro teste falhando), `.skip`,
// `.skipIf`, `.runIf`, `.todo` e `.fails` (que passa quando o teste falha).
const MODIFICADOR_DE_TESTE = new Set(['only', 'skip', 'skipIf', 'runIf', 'todo', 'fails'])
const FUNCOES_DE_TESTE = new Set(['it', 'test', 'describe', 'suite', 'bench'])
const REPOSITORIOS = 'api/src/repositories'

export function varrerArquivo(arquivo, codigo, { soG8 = false } = {}) {
  const achados = []
  const sf = ts.createSourceFile(arquivo, codigo, ts.ScriptTarget.Latest, true, scriptKind(arquivo))
  const linha = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const achar = (regra, n, detalhe) => {
    if (!soG8 || regra === 'G8') achados.push({ regra, arquivo, linha: linha(n), detalhe })
  }

  const naConfig = CONFIG.some((c) => arquivo.startsWith(c))
  const naApi = arquivo.startsWith('api/src/')
  const emServicos = arquivo.startsWith('api/src/services/')
  const emWeb = arquivo.startsWith('web/')

  // --- apelidos: nomes que valem `process`, `import.meta` ou `PrismaClient` neste arquivo ---
  const procs = new Set(['process'])
  const metas = new Set()
  const prismas = new Set(['PrismaClient'])
  const prismaNs = new Set() // import * as P / import P from '@prisma/client', const P = require(...)
  const modulosOs = new Set() // import os from 'node:os', import * as os, const os = require('os')
  let importaExpress = false

  const ehProcess = (n) => {
    n = desembrulhar(n)
    if (!n) return false
    if (ts.isIdentifier(n)) return procs.has(n.text) && !sombreado(n)
    if (ehRequireDe(n, MODULOS_PROCESS)) return true
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      const alvo = desembrulhar(n.expression)
      return nomeDoMembro(n) === 'process' && ts.isIdentifier(alvo) && GLOBAIS.has(alvo.text)
    }
    return false
  }
  const ehImportMeta = (n) => {
    n = desembrulhar(n)
    if (!n) return false
    if (ts.isMetaProperty(n)) return n.keywordToken === ts.SyntaxKind.ImportKeyword && n.name.text === 'meta'
    return ts.isIdentifier(n) && metas.has(n.text)
  }

  // `process` sombreado: o nome foi declarado de novo num escopo que contém o uso (parâmetro, variável,
  // função, classe, catch, import de outro módulo) e não é um apelido de process. Ex.:
  // `function etapa(process: { id: string }) { return process.id }` não é o process do Node.
  const sombreado = (id) => {
    const nome = id.text
    const declara = (decl) => decl && decl !== id && nomesDeLigacao(decl.name).includes(nome)
    const declaraSemSerApelido = (d) => declara(d) && !(d.initializer && ehProcess(d.initializer))
    const nasInstrucoes = (instrucoes) => instrucoes.some((st) => {
      if (ts.isVariableStatement(st)) return st.declarationList.declarations.some(declaraSemSerApelido)
      if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) return st.name?.text === nome
      if (ts.isImportDeclaration(st) && st.importClause && !MODULOS_PROCESS.has(textoLiteral(st.moduleSpecifier))) {
        const c = st.importClause
        if (c.isTypeOnly) return false
        if (c.name?.text === nome) return true
        if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) return c.namedBindings.name.text === nome
        return !!c.namedBindings?.elements?.some((e) => !e.isTypeOnly && e.name.text === nome)
      }
      return false
    })
    for (let p = id.parent; p; p = p.parent) {
      if (ts.isFunctionLike(p)) {
        if (p.parameters?.some((par) => declara(par))) return true
        if ((ts.isFunctionExpression(p) || ts.isClassExpression(p)) && p.name?.text === nome) return true
      }
      if (ts.isBlock(p) || ts.isSourceFile(p) || ts.isModuleBlock(p) || ts.isCaseClause(p) || ts.isDefaultClause(p)) {
        if (nasInstrucoes(p.statements)) return true
      }
      if (ts.isCatchClause(p) && declara(p.variableDeclaration)) return true
      if ((ts.isForStatement(p) || ts.isForInStatement(p) || ts.isForOfStatement(p)) && p.initializer &&
        ts.isVariableDeclarationList(p.initializer) && p.initializer.declarations.some(declaraSemSerApelido)) return true
    }
    return false
  }

  // Identificador que é USO (valor) de um dos `nomes`: não é nome de declaração, de membro nem de tipo.
  const ehUsoDoNome = (n, nomes) => {
    if (!ts.isIdentifier(n) || !nomes.has(n.text)) return false
    const p = n.parent
    if (!p || ts.isQualifiedName(p) || ts.isTypeQueryNode(p) || ts.isTypeReferenceNode(p)) return false
    if (ts.isShorthandPropertyAssignment(p)) return true
    if (ts.isExportSpecifier(p)) return !p.parent?.parent?.moduleSpecifier
    if (ts.isPropertyAccessExpression(p)) return p.expression === n
    if (p.name === n || p.propertyName === n) return false
    return true
  }
  // Nó que vale o objeto `process` em uso de valor: identificador `process` (ou apelido) que não é
  // nome de declaração, de membro ou de tipo; `globalThis.process`; `require('process')`.
  const ehReferenciaAProcess = (n) => {
    if (ts.isIdentifier(n)) return ehUsoDoNome(n, procs) && !sombreado(n)
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      const alvo = desembrulhar(n.expression)
      return nomeDoMembro(n) === 'process' && ts.isIdentifier(alvo) && GLOBAIS.has(alvo.text)
    }
    return ts.isCallExpression(n) && ehRequireDe(n, MODULOS_PROCESS)
  }
  // Nó que vale `import.meta` em uso de valor: o próprio `import.meta` ou um apelido local dele.
  const ehReferenciaAImportMeta = (n) => ehImportMetaLiteral(n) || (ts.isIdentifier(n) && ehUsoDoNome(n, metas))

  // Mesma regra para `process` e `import.meta`: `ref` só pode ser usado para ler um membro permitido,
  // em `typeof`, ou num apelido local (cujos usos são conferidos do mesmo jeito). Qualquer outro uso
  // é G5: como valor (argumento, spread, propriedade, retorno, array), acesso dinâmico, membro
  // proibido, resto ou chave dinâmica na desestruturação, apelido exportado.
  const conferirUsoComoValor = (n, nome, proibido) => {
    let t = n
    while (t.parent && ehEmbrulho(t.parent) && t.parent.expression === t) t = t.parent
    const p = t.parent
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === t) {
      const membro = nomeDoMembro(p)
      if (membro === undefined) achar('G5', p, `acesso dinâmico a ${nome} (${textoDoNo(p)})`)
      else if (membro !== 'env' && proibido(membro)) achar('G5', p, `${nome}.${membro} não é permitido fora de config/`)
    } else if (ts.isTypeOfExpression(p)) {
      // typeof process === 'undefined'
    } else if (ts.isVariableDeclaration(p) && p.initializer === t && ts.isIdentifier(p.name)) {
      const declaracao = p.parent?.parent
      if (declaracao && ts.isVariableStatement(declaracao) && declaracao.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
        achar('G5', p, `apelido de ${nome} exportado (${textoDoNo(p)})`)
      }
    } else if (ts.isVariableDeclaration(p) && p.initializer === t && ts.isObjectBindingPattern(p.name)) {
      for (const e of p.name.elements) {
        const chave = e.propertyName ? (ts.isIdentifier(e.propertyName) ? e.propertyName.text : textoLiteral(e.propertyName)) : ts.isIdentifier(e.name) ? e.name.text : undefined
        if (e.dotDotDotToken) achar('G5', e, `resto de ${nome} desestruturado (${textoDoNo(e)})`)
        else if (chave === undefined) achar('G5', e, `chave dinâmica desestruturada de ${nome} (${textoDoNo(e)})`)
        else if (chave !== 'env' && proibido(chave)) achar('G5', e, `${nome}.${chave} não é permitido fora de config/`)
      }
    } else {
      achar('G5', t, `${nome} usado como valor (${textoDoNo(p).replace(/\s+/g, ' ').slice(0, 60)})`)
    }
  }

  const nomesDoVitest = new Set()
  const deRepositorios = new Set()
  const apontaParaRepositorios = (spec) => {
    if (!spec || !spec.startsWith('.')) return false
    const destino = path.posix.normalize(path.posix.join(path.posix.dirname(arquivo), spec))
    return destino === REPOSITORIOS || destino.startsWith(`${REPOSITORIOS}/`)
  }

  const constantes = new Map()
  const ehRequirePrisma = (n) => {
    n = desembrulhar(n)
    return n && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'require' &&
      MODULOS_PRISMA.test(textoLiteral(n.arguments[0]) ?? '')
  }

  const coletar = (n) => {
    if (ts.isImportDeclaration(n) && n.importClause) {
      const modulo = textoLiteral(n.moduleSpecifier)
      const c = n.importClause
      const locais = [c.name, c.namedBindings && ts.isNamespaceImport(c.namedBindings) ? c.namedBindings.name : undefined,
        ...(c.namedBindings && ts.isNamedImports(c.namedBindings) ? c.namedBindings.elements.map((e) => e.name) : [])].filter(Boolean)
      if (modulo === 'vitest') for (const l of locais) nomesDoVitest.add(l.text)
      if (apontaParaRepositorios(modulo)) for (const l of locais) deRepositorios.add(l.text)
      if (MODULOS_PROCESS.has(modulo)) {
        if (c.name) procs.add(c.name.text)
        if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) procs.add(c.namedBindings.name.text)
        if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
          for (const e of c.namedBindings.elements) {
            const original = (e.propertyName ?? e.name).text
            if (original === 'default') procs.add(e.name.text)
          }
        }
      }
      if (MODULOS_OS.has(modulo) && !c.isTypeOnly) {
        if (c.name) modulosOs.add(c.name.text)
        if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) modulosOs.add(c.namedBindings.name.text)
      }
      if (/^@prisma\/client(\/|$)|^\.prisma\/client/.test(modulo ?? '')) {
        if (c.name) prismaNs.add(c.name.text)
        if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) prismaNs.add(c.namedBindings.name.text)
        if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
          for (const e of c.namedBindings.elements) {
            if ((e.propertyName ?? e.name).text === 'PrismaClient') prismas.add(e.name.text)
          }
        }
      }
      const nomes = []
      if (c.name) nomes.push(c.name.text)
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) nomes.push(c.namedBindings.name.text)
      if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
        for (const e of c.namedBindings.elements) nomes.push(e.name.text)
      }
      if (nomes.includes('Express')) importaExpress = true
    }
    if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
      const modulo = textoLiteral(n.moduleReference.expression)
      if (MODULOS_PROCESS.has(modulo)) procs.add(n.name.text)
      if (MODULOS_OS.has(modulo)) modulosOs.add(n.name.text)
      if (MODULOS_PRISMA.test(modulo ?? '')) prismaNs.add(n.name.text)
    }
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) {
      if (ehRequireDe(n.initializer, MODULOS_OS)) modulosOs.add(n.name.text)
      if (ehRequirePrisma(n.initializer)) prismaNs.add(n.name.text)
      const ini = desembrulhar(n.initializer)
      // const PADRAO = 4001 / '4001' / Number('4001'): o valor é seguido em .listen(PADRAO) e PORT || PADRAO
      if (n.parent && ts.isVariableDeclarationList(n.parent) && (n.parent.flags & ts.NodeFlags.Const)) constantes.set(n.name.text, ini)
    }
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) {
      if (ehProcess(n.initializer)) procs.add(n.name.text)
      if (ehImportMeta(n.initializer)) metas.add(n.name.text)
      const ini = desembrulhar(n.initializer)
      if (ini && (ts.isIdentifier(ini) || ts.isPropertyAccessExpression(ini))) {
        const nome = ts.isIdentifier(ini) ? ini.text : ini.name.text
        if (prismas.has(nome)) prismas.add(n.name.text)
      }
    }
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isObjectBindingPattern(n.name)) {
      // const { default: p } = require('process') / const { PrismaClient: P } = require('@prisma/client')
      for (const e of n.name.elements) {
        const chave = e.propertyName && ts.isIdentifier(e.propertyName) ? e.propertyName.text : textoLiteral(e.propertyName) ?? (ts.isIdentifier(e.name) ? e.name.text : undefined)
        if (chave === 'process' && ts.isIdentifier(e.name)) {
          const ini = desembrulhar(n.initializer)
          if (ts.isIdentifier(ini) && GLOBAIS.has(ini.text)) procs.add(e.name.text)
        }
        if (chave === 'PrismaClient' && ts.isIdentifier(e.name)) prismas.add(e.name.text)
      }
    }
    if (ts.isClassDeclaration(n) && n.name && n.heritageClauses) {
      // class Banco extends PrismaClient {} → `new Banco()` também cria um cliente.
      for (const h of n.heritageClauses) {
        for (const t of h.types) {
          const e = desembrulhar(t.expression)
          const nome = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : undefined
          if (h.token === ts.SyntaxKind.ExtendsKeyword && prismas.has(nome)) prismas.add(n.name.text)
        }
      }
    }
    ts.forEachChild(n, coletar)
  }
  // Duas passadas pegam apelido de apelido (const a = process; const b = a).
  coletar(sf)
  coletar(sf)

  // --- verificação ---
  const PADROES_ENDERECO = [
    [/\blocalhost\b/i, 'localhost'],
    [/\b127(?:\.\d{1,3}){3}\b/, '127.x.x.x'],
    [/\b0\.0\.0\.0\b/, '0.0.0.0'],
    [/\[::1?\]/, '[::1]'],
    [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/'"`]+:\d{2,5}\b/i, 'URL com porta'],
    [/(^|[^\w.-])\/(var\/)?tmp(\/|$)/, '/tmp'],
  ]
  // Nome de porta: `port`/`PORT`, ou terminado em `Port`/`_PORT`/`_port` (`apiPort`, `DB_PORT`).
  // Não casa `maxReportRows`, `tempoPorTicket`, `suporte`, `transporte`, `exportar`...
  // Nome de porta: alguma PALAVRA do nome (camelCase ou _) é port/ports/porta/portas: `port`, `PORT`,
  // `apiPort`, `DB_PORT`, `PORT_DEFAULT`, `porta`, `PORTA_API`, `API_PORTA`, `segundaPorta`.
  // Não casa `maxReportRows`, `tempoPorTicket`, `suporte`, `transporte`, `oportunidade`, `exportLimit`.
  const ehNomeDePorta = (t) => {
    if (!t || /^\d/.test(t)) return false
    const palavras = t.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').split(/[^A-Za-z0-9]+/)
    return palavras.some((w) => /^(ports?|portas?)$/i.test(w))
  }
  const ehPorta = (v) => Number.isInteger(v) && v >= 1024 && v <= 65535
  // Valor de porta de uma expressão quando ele vem de forma indireta: string numérica ('4001'),
  // Number('4001') / parseInt('4001') / +'4001', ou um identificador declarado `const X = <isso ou número>`
  // neste arquivo. Segue `||`/`??` (lado direito) e `?:`. O número escrito direto é tratado abaixo.
  const portaIndireta = (e, profundidade = 0) => {
    e = desembrulhar(e)
    if (!e || profundidade > 5) return undefined
    const num = (x, ind) => {
      x = desembrulhar(x)
      if (x && ts.isNumericLiteral(x)) return { v: Number(x.text), ind }
      if (x && (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) && /^\s*\d+\s*$/.test(x.text)) return { v: Number(x.text), ind: true }
      return undefined
    }
    const direto = num(e, false)
    if (direto) return direto.ind && ehPorta(direto.v) ? direto.v : undefined
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && /^(Number|parseInt|parseFloat)$/.test(e.expression.text) && e.arguments.length >= 1) {
      const a = num(e.arguments[0], true) ?? { v: portaIndireta(e.arguments[0], profundidade + 1) }
      return ehPorta(a.v) ? a.v : undefined
    }
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.PlusToken) {
      const a = num(e.operand, true)
      return a && ehPorta(a.v) ? a.v : undefined
    }
    if (ts.isIdentifier(e) && constantes.has(e.text)) {
      const ini = desembrulhar(constantes.get(e.text))
      const a = num(ini, true)
      if (a) return ehPorta(a.v) ? a.v : undefined
      return portaIndireta(ini, profundidade + 1)
    }
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
      return portaIndireta(e.right, profundidade + 1)
    }
    if (ts.isConditionalExpression(e)) return portaIndireta(e.whenTrue, profundidade + 1) ?? portaIndireta(e.whenFalse, profundidade + 1)
    return undefined
  }
  // Último nome de uma expressão: `PORT` → 'PORT'; `process.env.API_PORT` → 'API_PORT'; `cfg['port']` → 'port'.
  const ultimoNome = (n) => {
    n = desembrulhar(n)
    if (!n) return undefined
    if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) return n.text
    if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) return n.text
    if (ts.isComputedPropertyName(n)) return ultimoNome(n.expression)
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) return nomeDoMembro(n)
    return undefined
  }
  const textoDoNo = (n) => (n ? n.getText(sf) : '')

  const visitar = (n) => {
    // G5: process.env / process['env'] / globalThis.process.env / require('process').env / import.meta.env
    if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && nomeDoMembro(n) === 'env') {
      if (!naConfig && ehProcess(n.expression)) achar('G5', n, `acesso a process.env (${textoDoNo(n)})`)
      if (!naConfig && ehImportMeta(n.expression)) achar('G5', n, `acesso a import.meta.env (${textoDoNo(n)})`)
    }
    // G5: const { env } = process / import.meta
    if (!naConfig && ts.isVariableDeclaration(n) && n.initializer && ts.isObjectBindingPattern(n.name)) {
      if (ehProcess(n.initializer) || ehImportMeta(n.initializer)) {
        for (const e of n.name.elements) {
          const chave = e.propertyName ? (ts.isIdentifier(e.propertyName) ? e.propertyName.text : textoLiteral(e.propertyName)) : ts.isIdentifier(e.name) ? e.name.text : undefined
          if (chave === 'env') achar('G5', e, `env desestruturado (${textoDoNo(n)})`)
        }
      }
    }
    // G5: import { env } from 'node:process' / export { env } from 'process'
    if (!naConfig && (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier &&
      MODULOS_PROCESS.has(textoLiteral(n.moduleSpecifier))) {
      const nomeados = ts.isImportDeclaration(n) ? n.importClause?.namedBindings : n.exportClause
      if (nomeados && (ts.isNamedImports(nomeados) || ts.isNamedExports(nomeados))) {
        for (const e of nomeados.elements) {
          if ((e.propertyName ?? e.name).text === 'env') achar('G5', e, `env importado de ${textoLiteral(n.moduleSpecifier)}`)
        }
      }
      if (ts.isExportDeclaration(n) && !n.exportClause) achar('G5', n, 'export * de process')
    }

    // G5: formas indiretas. `process` (ou apelido) usado como valor: `Reflect.get(process, 'env')`,
    // `Object.entries(process)`, `{ ...process }`, `f(process)`, `process[nome]`, membro fora da lista.
    if (!naConfig && ehReferenciaAProcess(n)) conferirUsoComoValor(n, 'process', (m) => MEMBROS_PROIBIDOS.has(m))
    // G5: `import.meta` como valor (`ler(import.meta)`, `{ m: import.meta }`, `{ ...import.meta }`).
    // Membros como `url`, `glob`, `hot`, `resolve`, `dirname` continuam permitidos.
    if (!naConfig && ehReferenciaAImportMeta(n)) conferirUsoComoValor(n, 'import.meta', () => false)
    // G5: import() dinâmico de process (`await import('node:process')`, `.then(m => m.default.env)`):
    // o módulo chega como valor que o varredor não segue, então o próprio import() é proibido.
    if (!naConfig && ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword &&
      MODULOS_PROCESS.has(textoLiteral(n.arguments[0]))) {
      achar('G5', n, `import() dinâmico de process (${textoDoNo(n)})`)
    }

    // G3: modificador de teste que esconde falha (`it.only`, `describe.skip`, `it.fails`...), em api/src.
    if (naApi && (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && MODIFICADOR_DE_TESTE.has(nomeDoMembro(n))) {
      let raiz = n.expression
      while (raiz && (ts.isPropertyAccessExpression(raiz) || ts.isElementAccessExpression(raiz) || ts.isCallExpression(raiz) || ehEmbrulho(raiz))) raiz = raiz.expression
      if (raiz && ts.isIdentifier(raiz) && (FUNCOES_DE_TESTE.has(raiz.text) || nomesDoVitest.has(raiz.text))) {
        achar('G3', n, `modificador de teste que esconde falha (${textoDoNo(n)})`)
      }
    }

    // G4: reexport de api/src/repositories/ fora de repositories/ (ponte para http/ chegar ao repositório
    // por um arquivo intermediário): `export { x } from '../repositories/y'`, `export * from`,
    // `export type { X } from`, e `export { x }`/`export default x` de um nome importado de lá.
    if (naApi && !arquivo.startsWith(`${REPOSITORIOS}/`)) {
      if (ts.isExportDeclaration(n) && n.moduleSpecifier && apontaParaRepositorios(textoLiteral(n.moduleSpecifier))) {
        achar('G4', n, `reexporta ${textoLiteral(n.moduleSpecifier)} (repositories/ só é exportado pelos próprios arquivos)`)
      }
      if (ts.isExportSpecifier(n) && !n.parent?.parent?.moduleSpecifier && deRepositorios.has((n.propertyName ?? n.name).text)) {
        achar('G4', n, `reexporta ${(n.propertyName ?? n.name).text}, importado de repositories/`)
      }
      if (ts.isExportAssignment(n) && ts.isIdentifier(desembrulhar(n.expression)) && deRepositorios.has(desembrulhar(n.expression).text)) {
        achar('G4', n, `reexporta ${desembrulhar(n.expression).text}, importado de repositories/`)
      }
    }

    // G11: endereço fixo em texto (string, template, JSX)
    // Template com substituição é conferido inteiro, com cada `${...}` trocado por SUB:
    // `http://${host}:4000` vira `http://SUB:4000` e casa com "URL com porta".
    if (!naConfig && (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n) || ts.isJsxText(n))) {
      const texto = ts.isTemplateExpression(n)
        ? n.head.text + n.templateSpans.map((s) => 'SUB' + s.literal.text).join('')
        : n.text
      for (const [re, nome] of PADROES_ENDERECO) {
        if (re.test(texto)) {
          achar('G11', n, `endereço fixo (${nome}): ${JSON.stringify(texto.trim().slice(0, 60))}`)
          break
        }
      }
    }
    // G11: porta fixa (número de porta passado a .listen(), em `port: 4000`, `PORT || 4000`, `const port = 4000`,
    // `const apiPort = x || 4000`, `port = 4000`, `{ port = 4000 }`, `apiPort ?? (cond ? 4000 : 4001)`)
    if (!naConfig && ts.isNumericLiteral(n)) {
      const valor = Number(n.text)
      if (valor >= 1024 && valor <= 65535) {
        const PADRAO = [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]
        let suspeito = false
        // Sobe enquanto o número é o valor da expressão: parênteses/`as`, lado direito de `||`/`??`
        // (o padrão), ramos de `?:`. Em cada `a || n` confere se `a` é nome de porta.
        let atual = n
        let pai = n.parent
        for (;;) {
          if (ts.isParenthesizedExpression(pai) || ts.isAsExpression(pai) || ts.isNonNullExpression(pai) ||
            ts.isSatisfiesExpression?.(pai) || ts.isTypeAssertionExpression(pai)) {
            // segue subindo
          } else if (ts.isBinaryExpression(pai) && pai.right === atual && PADRAO.includes(pai.operatorToken.kind)) {
            if (ehNomeDePorta(ultimoNome(pai.left))) suspeito = true
          } else if (ts.isConditionalExpression(pai) && pai.condition !== atual) {
            // segue subindo
          } else break
          atual = pai
          pai = pai.parent
        }
        if (ts.isCallExpression(pai) && pai.arguments.includes(atual)) {
          const f = desembrulhar(pai.expression)
          if (ts.isPropertyAccessExpression(f) && f.name.text === 'listen') suspeito = true
        } else if ((ts.isPropertyAssignment(pai) || ts.isVariableDeclaration(pai) || ts.isParameter(pai) ||
          ts.isBindingElement(pai) || ts.isPropertyDeclaration(pai)) && pai.initializer === atual) {
          if (ehNomeDePorta(ultimoNome(pai.name))) suspeito = true
        } else if (ts.isBinaryExpression(pai) && pai.right === atual && pai.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          if (ehNomeDePorta(ultimoNome(pai.left))) suspeito = true
        }
        if (suspeito) achar('G11', n, `porta fixa ${n.text}`)
      }
    }

    // G11: porta fixa indireta (string, Number('n'), constante do arquivo): `.listen(segunda)` com
    // `const segunda = 4001`, `.listen('4001')`, `PORT || PADRAO`, `const porta = '4000'`.
    if (!naConfig) {
      let expr
      if (ts.isCallExpression(n) && n.arguments.length >= 1) {
        const f = desembrulhar(n.expression)
        if (ts.isPropertyAccessExpression(f) && f.name.text === 'listen') expr = n.arguments[0]
      } else if ((ts.isPropertyAssignment(n) || ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n) ||
        ts.isPropertyDeclaration(n)) && n.initializer && ehNomeDePorta(ultimoNome(n.name))) {
        expr = n.initializer
      } else if (ts.isBinaryExpression(n) && ehNomeDePorta(ultimoNome(n.left)) &&
        [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.EqualsToken].includes(n.operatorToken.kind)) {
        expr = n.right
      }
      const v = expr && portaIndireta(expr)
      if (v) achar('G11', expr, `porta fixa ${v} (${textoDoNo(expr).slice(0, 40)})`)
    }
    // G11: pasta temporária do sistema (`os.tmpdir()`, `import { tmpdir } from 'node:os'`): é a pasta
    // compartilhada entre cópias, o bug dos anexos em /tmp/balcao/uploads.
    if (!naConfig) {
      if (ts.isImportDeclaration(n) && MODULOS_OS.has(textoLiteral(n.moduleSpecifier)) && n.importClause?.namedBindings &&
        ts.isNamedImports(n.importClause.namedBindings)) {
        for (const e of n.importClause.namedBindings.elements) {
          if ((e.propertyName ?? e.name).text === 'tmpdir') achar('G11', e, `tmpdir importado de ${textoLiteral(n.moduleSpecifier)} (pasta compartilhada entre cópias)`)
        }
      }
      if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && nomeDoMembro(n) === 'tmpdir') {
        const alvo = desembrulhar(n.expression)
        if ((ts.isIdentifier(alvo) && modulosOs.has(alvo.text)) || ehRequireDe(alvo, MODULOS_OS)) achar('G11', n, `${textoDoNo(n)} (pasta compartilhada entre cópias)`)
      }
      if (ts.isVariableDeclaration(n) && n.initializer && ts.isObjectBindingPattern(n.name)) {
        const ini = desembrulhar(n.initializer)
        if ((ts.isIdentifier(ini) && modulosOs.has(ini.text)) || ehRequireDe(ini, MODULOS_OS)) {
          for (const e of n.name.elements) {
            const chave = e.propertyName ? ultimoNome(e.propertyName) : ts.isIdentifier(e.name) ? e.name.text : undefined
            if (chave === 'tmpdir' || e.dotDotDotToken || chave === undefined) achar('G11', e, `tmpdir desestruturado de os (pasta compartilhada entre cópias)`)
          }
        }
      }
    }

    // G12: PrismaClient como VALOR fora de api/src/repositories/prisma.ts (extends, argumento,
    // Reflect.construct, .prototype, array, atribuição, reexport). Em posição de tipo é permitido.
    if (naApi && arquivo !== PRISMA_UNICO) {
      if (ts.isIdentifier(n) && prismas.has(n.text) && ehUsoDoNome(n, prismas) && !emPosicaoDeTipo(n)) {
        achar('G12', n, `${n.text} (PrismaClient) usado como valor: ${textoDoNo(n.parent).replace(/\s+/g, ' ').slice(0, 60)}`)
      }
      if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && nomeDoMembro(n) === 'PrismaClient') {
        const alvo = desembrulhar(n.expression)
        if ((ts.isIdentifier(alvo) && prismaNs.has(alvo.text)) || ehRequirePrisma(alvo)) achar('G12', n, `${textoDoNo(n)} usado como valor`)
      }
      if (ts.isExportDeclaration(n) && !n.isTypeOnly && MODULOS_PRISMA.test(textoLiteral(n.moduleSpecifier) ?? '')) {
        if (!n.exportClause) achar('G12', n, 'export * de @prisma/client (reexporta PrismaClient)')
        else if (ts.isNamespaceExport(n.exportClause)) achar('G12', n, 'export * as de @prisma/client (reexporta PrismaClient)')
        else for (const e of n.exportClause.elements) {
          if (!e.isTypeOnly && (e.propertyName ?? e.name).text === 'PrismaClient') achar('G12', e, `reexport de PrismaClient como valor (${textoDoNo(e)})`)
        }
      }
      if (ts.isVariableDeclaration(n) && n.initializer && ts.isObjectBindingPattern(n.name)) {
        const ini = desembrulhar(n.initializer)
        if ((ts.isIdentifier(ini) && prismaNs.has(ini.text)) || ehRequirePrisma(ini)) {
          for (const e of n.name.elements) {
            const chave = e.propertyName ? ultimoNome(e.propertyName) : ts.isIdentifier(e.name) ? e.name.text : undefined
            if (chave === 'PrismaClient' || e.dotDotDotToken) achar('G12', e, `PrismaClient desestruturado como valor (${textoDoNo(e)})`)
          }
        }
      }
    }

    // G12: new PrismaClient() fora de api/src/repositories/prisma.ts
    if (naApi && arquivo !== PRISMA_UNICO && ts.isNewExpression(n)) {
      const e = desembrulhar(n.expression)
      const nome = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : undefined
      if (nome && prismas.has(nome)) achar('G12', n, `new ${textoDoNo(e)}() fora de ${PRISMA_UNICO}`)
    }

    // G8 (reforço do dependency-cruiser, vale mesmo quando o import não resolve):
    // qualquer especificador relativo em web/ (src e configs) que aponte para dentro de api/.
    if (emWeb) {
      for (const spec of especificadores(n)) {
        if (!spec.startsWith('.')) continue
        const destino = path.posix.normalize(path.posix.join(path.posix.dirname(arquivo), spec))
        if (destino === 'api' || destino.startsWith('api/')) achar('G8', n, `importa ${spec} (aponta para ${destino})`)
      }
    }

    // G6: tipo global do Express (`Express.Multer.File`, `Express.Request`) usado sem import em services/
    if (emServicos && !importaExpress && (ts.isQualifiedName(n) || ts.isPropertyAccessExpression(n))) {
      let esq = n
      while (ts.isQualifiedName(esq) || ts.isPropertyAccessExpression(esq)) esq = ts.isQualifiedName(esq) ? esq.left : esq.expression
      const ehRaiz = !(ts.isQualifiedName(n.parent) || ts.isPropertyAccessExpression(n.parent))
      if (ehRaiz && ts.isIdentifier(esq) && esq.text === 'Express') achar('G6', n, `tipo global do Express (${textoDoNo(n)})`)
    }
    // G6: import('express') / import('../http/x') como tipo, em services/ (reforço do dependency-cruiser)
    if (emServicos && ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) {
      const alvo = textoLiteral(n.argument.literal) ?? ''
      if (/^(@types\/)?(express|express-serve-static-core|multer)(\/|$)/.test(alvo) || /(^|\/)http(\/|$)/.test(alvo)) {
        achar('G6', n, `import('${alvo}') em services/`)
      }
    }

    ts.forEachChild(n, visitar)
  }
  visitar(sf)

  // G10: tags de JSDoc que escondem export sem uso do knip, em qualquer comentário.
  if (!soG8) {
    const vistos = new Set()
    const comentarios = (n) => {
      for (const c of ts.getLeadingCommentRanges(codigo, n.pos) ?? []) {
        if (vistos.has(c.pos)) continue
        vistos.add(c.pos)
        const texto = codigo.slice(c.pos, c.end)
        const m = texto.match(TAG_QUE_ESCONDE_EXPORT)
        if (m) {
          achados.push({ regra: 'G10', arquivo, linha: sf.getLineAndCharacterOfPosition(c.pos).line + 1, detalhe: `tag @${m[2]} em comentário (faz o knip ignorar export sem uso)` })
        }
      }
      for (const filho of n.getChildren(sf)) comentarios(filho)
    }
    comentarios(sf)
  }
  return achados
}

export function varrer(root) {
  const achados = []
  for (const arquivo of listarArquivos(root)) {
    achados.push(...varrerArquivo(arquivo, fs.readFileSync(path.join(root, arquivo), 'utf8')))
  }
  for (const arquivo of listarRestoDoPacote(root, PACOTE_SO_G8)) {
    achados.push(...varrerArquivo(arquivo, fs.readFileSync(path.join(root, arquivo), 'utf8'), { soG8: true }))
  }
  return achados
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  console.log(JSON.stringify(varrer(root), null, 2))
}
