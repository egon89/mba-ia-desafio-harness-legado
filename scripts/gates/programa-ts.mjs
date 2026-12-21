// G1, complemento do `tsc -p <pasta>/tsconfig.json` (rodado por scripts/gates.mjs, um processo por pasta):
// 1. nenhum arquivo .ts/.tsx/.mts/.cts de <pasta>/src fica fora da compilação. O `include` do tsconfig
//    não pega arquivos e pastas que começam com ponto (`src/services/.conta.test.ts`, `src/.casos/x.ts`)
//    em toda profundidade; arquivo fora da compilação vira `G1 <arquivo>`, mesmo sem erro de tipo;
// 2. os NOSSOS `.d.ts` (de <pasta>/, fora de node_modules) são checados com `skipLibCheck: false`.
//    O `skipLibCheck: true` do tsconfig existe para não checar os `.d.ts` de node_modules, mas também
//    pulava `web/src/global.d.ts` e afins. Aqui o programa é montado com `skipLibCheck: false` e os
//    diagnósticos são pedidos só para os nossos `.d.ts`: os de node_modules nunca são checados;
// 3. os configs de ferramenta no topo da pasta (`web/vite.config.ts`, `api/vitest.config.mts`...),
//    que nenhum tsconfig inclui: checados com as opções da pasta, em módulo NodeNext e sem `types`
//    globais (são executados pelo Node, não pelo navegador nem pelo build da API);
// 4. sanidade do tsconfig: `strict: true`, nenhuma opção do `strict` desligada, sem `noCheck`.
// Uso: node scripts/gates/programa-ts.mjs <raiz> <pasta>  → JSON { violacoes, falhas }.
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { listarArquivos } from './varredor.mjs'

const EXT_TS = /\.(ts|tsx|mts|cts)$/
const OPCOES_DO_STRICT = [
  'noImplicitAny', 'noImplicitThis', 'strictNullChecks', 'strictFunctionTypes', 'strictBindCallApply',
  'strictPropertyInitialization', 'strictBuiltinIteratorReturn', 'alwaysStrict', 'useUnknownInCatchVariables',
]

export function conferirPrograma(root, pasta) {
  const rel = (abs) => path.relative(root, path.resolve(abs)).split(path.sep).join('/')
  const violacoes = []
  const falhas = []
  const alvo = `${pasta}/tsconfig.json`
  const erroDeConfig = []
  const cfg = ts.getParsedCommandLineOfConfigFile(path.join(root, alvo), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => erroDeConfig.push(ts.flattenDiagnosticMessageText(d.messageText, ' ')),
  })
  if (!cfg) return { violacoes, falhas: [{ regra: 'G1', alvo, motivo: `tsconfig ilegível: ${erroDeConfig.join(' | ')}` }] }

  const o = cfg.options
  const desligadas = OPCOES_DO_STRICT.filter((k) => o[k] === false)
  if (o.strict !== true) falhas.push({ regra: 'G1', alvo, motivo: '`strict: true` ausente (o G1 exige o modo estrito)' })
  if (desligadas.length) falhas.push({ regra: 'G1', alvo, motivo: `opções do strict desligadas: ${desligadas.join(', ')}` })
  if (o.noCheck) falhas.push({ regra: 'G1', alvo, motivo: '`noCheck` desliga a checagem de tipos' })

  const programa = ts.createProgram({
    rootNames: cfg.fileNames,
    options: { ...o, skipLibCheck: false, noEmit: true },
    projectReferences: cfg.projectReferences,
  })
  const naCompilacao = new Set(programa.getSourceFiles().map((sf) => rel(sf.fileName)))
  for (const f of listarArquivos(root, [`${pasta}/src`]).filter((f) => EXT_TS.test(f))) {
    if (!naCompilacao.has(f)) {
      violacoes.push({ regra: 'G1', arquivo: f, detalhe: `fora da compilação: ${alvo} não inclui este arquivo (nome ou pasta com ponto?)` })
    }
  }
  for (const sf of programa.getSourceFiles()) {
    const r = rel(sf.fileName)
    if (!sf.isDeclarationFile || !r.startsWith(`${pasta}/`) || r.split('/').includes('node_modules')) continue
    for (const d of [...programa.getSyntacticDiagnostics(sf), ...programa.getSemanticDiagnostics(sf)]) {
      const { line, character } = sf.getLineAndCharacterOfPosition(d.start ?? 0)
      violacoes.push({
        regra: 'G1',
        arquivo: r,
        detalhe: `${line + 1}:${character + 1} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')} (.d.ts nosso, checado com skipLibCheck: false)`,
      })
    }
  }

  const configs = fs.readdirSync(path.join(root, pasta)).filter((n) => /\.config\.(ts|mts|cts)$/.test(n)).map((n) => path.join(root, pasta, n))
  if (configs.length) {
    const progConfigs = ts.createProgram({
      rootNames: configs,
      options: { ...o, types: [], module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, noEmit: true },
    })
    for (const d of ts.getPreEmitDiagnostics(progConfigs)) {
      const r = d.file ? rel(d.file.fileName) : alvo
      if (d.file && (r.split('/').includes('node_modules') || !r.startsWith(`${pasta}/`))) continue
      const pos = d.file ? d.file.getLineAndCharacterOfPosition(d.start ?? 0) : { line: 0, character: 0 }
      violacoes.push({ regra: 'G1', arquivo: r, detalhe: `${pos.line + 1}:${pos.character + 1} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')} (config de ferramenta)` })
    }
  }
  return { violacoes, falhas }
}

if (process.argv[2] && process.argv[3]) {
  console.log(JSON.stringify(conferirPrograma(path.resolve(process.argv[2]), process.argv[3])))
}
