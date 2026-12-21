// Varredor próprio (G5, G11, G12 e o tipo global `Express.*` da G6), sobre a AST do compilador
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
// Membros de `process` que podem ser lidos fora de config/ (nenhum deles dá acesso ao ambiente).
// Qualquer outro membro (`process.report`, `process.binding`, `process[nome]`...) e qualquer uso de
// `process` como valor (argumento, spread, propriedade de objeto, retorno) é G5.
const MEMBROS_SEGUROS = new Set([
  'exit', 'exitCode', 'on', 'once', 'off', 'addListener', 'removeListener', 'emitWarning',
  'argv', 'execArgv', 'execPath', 'cwd', 'platform', 'arch', 'version', 'versions', 'pid', 'ppid', 'title',
  'stdin', 'stdout', 'stderr', 'nextTick', 'hrtime', 'memoryUsage', 'uptime', 'kill',
])
const GLOBAIS = new Set(['globalThis', 'global', 'window', 'self'])

function ehRequireDe(n, modulos) {
  n = desembrulhar(n)
  return (
    n && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'require' &&
    n.arguments.length === 1 && modulos.has(textoLiteral(n.arguments[0]))
  )
}

// Texto do módulo importado: import/export ... from 'x', import('x'), require('x'), import x = require('x'), typeof import('x').
function especificador(n) {
  if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) return textoLiteral(n.moduleSpecifier)
  if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) return textoLiteral(n.moduleReference.expression)
  if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) return textoLiteral(n.argument.literal)
  if (ts.isCallExpression(n) && n.arguments.length >= 1 &&
    (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) {
    return textoLiteral(n.arguments[0])
  }
  return undefined
}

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
  let importaExpress = false

  const ehProcess = (n) => {
    n = desembrulhar(n)
    if (!n) return false
    if (ts.isIdentifier(n)) return procs.has(n.text)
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

  // Nó que vale o objeto `process` em uso de valor: identificador `process` (ou apelido) que não é
  // nome de declaração, de membro ou de tipo; `globalThis.process`; `require('process')`.
  const ehReferenciaAProcess = (n) => {
    if (ts.isIdentifier(n)) {
      if (!procs.has(n.text)) return false
      const p = n.parent
      if (!p || ts.isQualifiedName(p) || ts.isTypeQueryNode(p) || ts.isTypeReferenceNode(p)) return false
      if (ts.isShorthandPropertyAssignment(p)) return true
      if (ts.isExportSpecifier(p)) return !p.parent?.parent?.moduleSpecifier
      if (ts.isPropertyAccessExpression(p)) return p.expression === n
      if (p.name === n || p.propertyName === n) return false
      return true
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      const alvo = desembrulhar(n.expression)
      return nomeDoMembro(n) === 'process' && ts.isIdentifier(alvo) && GLOBAIS.has(alvo.text)
    }
    return ts.isCallExpression(n) && ehRequireDe(n, MODULOS_PROCESS)
  }

  const coletar = (n) => {
    if (ts.isImportDeclaration(n) && n.importClause) {
      const modulo = textoLiteral(n.moduleSpecifier)
      const c = n.importClause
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
      if (/^@prisma\/client(\/|$)|^\.prisma\/client/.test(modulo ?? '')) {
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
      if (MODULOS_PROCESS.has(textoLiteral(n.moduleReference.expression))) procs.add(n.name.text)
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
  const ehNomeDePorta = (t) => /^(port|PORT)$|[a-z0-9]Port$|_(PORT|port)$/.test(t ?? '')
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
    if (!naConfig && ehReferenciaAProcess(n)) {
      let t = n
      while (t.parent && ehEmbrulho(t.parent) && t.parent.expression === t) t = t.parent
      const p = t.parent
      if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === t) {
        const membro = nomeDoMembro(p)
        if (membro === undefined) achar('G5', p, `acesso dinâmico a process (${textoDoNo(p)})`)
        else if (membro !== 'env' && !MEMBROS_SEGUROS.has(membro)) achar('G5', p, `process.${membro} não está na lista de membros permitidos`)
      } else if (ts.isTypeOfExpression(p)) {
        // typeof process === 'undefined'
      } else if (ts.isVariableDeclaration(p) && p.initializer === t && ts.isIdentifier(p.name)) {
        // apelido (const p = process): os usos de `p` neste arquivo são conferidos como os de
        // `process`; exportado, o apelido escaparia da conferência.
        const declaracao = p.parent?.parent
        if (declaracao && ts.isVariableStatement(declaracao) && declaracao.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
          achar('G5', p, `apelido de process exportado (${textoDoNo(p)})`)
        }
      } else if (ts.isVariableDeclaration(p) && p.initializer === t && ts.isObjectBindingPattern(p.name)) {
        for (const e of p.name.elements) {
          const chave = e.propertyName ? (ts.isIdentifier(e.propertyName) ? e.propertyName.text : textoLiteral(e.propertyName)) : ts.isIdentifier(e.name) ? e.name.text : undefined
          if (e.dotDotDotToken) achar('G5', e, `resto de process desestruturado (${textoDoNo(e)})`)
          else if (chave === undefined) achar('G5', e, `chave dinâmica desestruturada de process (${textoDoNo(e)})`)
          else if (chave !== 'env' && !MEMBROS_SEGUROS.has(chave)) achar('G5', e, `process.${chave} não está na lista de membros permitidos`)
        }
      } else {
        achar('G5', t, `process usado como valor (${textoDoNo(p).replace(/\s+/g, ' ').slice(0, 60)})`)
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

    // G12: new PrismaClient() fora de api/src/repositories/prisma.ts
    if (naApi && arquivo !== PRISMA_UNICO && ts.isNewExpression(n)) {
      const e = desembrulhar(n.expression)
      const nome = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : undefined
      if (nome && prismas.has(nome)) achar('G12', n, `new ${textoDoNo(e)}() fora de ${PRISMA_UNICO}`)
    }

    // G8 (reforço do dependency-cruiser, vale mesmo quando o import não resolve):
    // qualquer especificador relativo em web/ (src e configs) que aponte para dentro de api/.
    if (emWeb) {
      const spec = especificador(n)
      if (spec && spec.startsWith('.')) {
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
