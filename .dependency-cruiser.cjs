// G4, G6, G7, G8 e G9 (rodado por `npm run gates`, uma vez em api/src e outra em web/src).
// O nome de cada regra começa pelo ID: é assim que scripts/gates.mjs monta a linha `G<n> <arquivo>`.
//
// Cuidado ao mexer nas opções:
// - NÃO use `exclude`/`includeOnly` com node_modules: isso descarta as arestas para os pacotes
//   (`@prisma/client`, `express`, `openai`) e desliga G4/G6/G7 sem nenhum aviso. Pacotes entram
//   no grafo como folhas por causa do `doNotFollow`.
// - `tsPreCompilationDeps: true` faz os imports só de tipo (`import type`, `import { type X }`,
//   `export type { X } from`, `typeof import('x')`) contarem. Sem ela, G6 e G8 ficam cegas.
// - Pacote não instalado não é resolvido e aparece pelo nome (`openai`): por isso os padrões
//   aceitam o nome puro (`^openai`) e o caminho resolvido (`node_modules/openai/`).

const pacote = (nomes) => `(^|node_modules/)(${nomes})($|/)`

module.exports = {
  forbidden: [
    {
      name: 'G4-http-importa-prisma',
      comment: 'api/src/http/ não importa @prisma/client (use um serviço).',
      severity: 'error',
      from: { path: '^api/src/http/' },
      to: { path: pacote('@prisma/client|\\.prisma/client|@prisma/[^/]+|prisma') },
    },
    {
      name: 'G4-http-importa-repositorio',
      comment: 'api/src/http/ não importa nada de api/src/repositories/ (use um serviço).',
      severity: 'error',
      from: { path: '^api/src/http/' },
      to: { path: '^api/src/repositories/' },
    },
    {
      name: 'G6-servico-importa-express',
      comment: 'api/src/services/ não importa express, multer nem os tipos deles (nem só tipo).',
      severity: 'error',
      from: { path: '^api/src/services/' },
      to: {
        path: pacote('(@types/)?(express|express-serve-static-core|multer|serve-static|body-parser)'),
      },
    },
    {
      name: 'G6-servico-importa-http',
      comment: 'api/src/services/ não importa nada de api/src/http/ (nem só tipo).',
      severity: 'error',
      from: { path: '^api/src/services/' },
      to: { path: '^api/src/http/' },
    },
    {
      name: 'G7-openai-fora-de-integrations',
      comment: 'O pacote openai só é importado em api/src/integrations/.',
      severity: 'error',
      from: { pathNot: '^api/src/integrations/' },
      to: { path: pacote('openai') },
    },
    {
      name: 'G8-web-importa-api',
      comment: 'web/ não importa arquivos de api/ (nem só tipo).',
      severity: 'error',
      from: { path: '^web/' },
      to: { path: '^api/' },
    },
    {
      name: 'G9-ciclo',
      comment: 'Nenhum import circular em api/src nem em web/src.',
      severity: 'error',
      from: { path: '^(api|web)/src/' },
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    detectJSDocImports: true,
    moduleSystems: ['es6', 'cjs', 'tsd', 'amd'],
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['types', 'typings', 'module', 'main'],
      extensions: ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.json'],
    },
  },
}
