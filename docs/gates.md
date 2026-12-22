# Gates do Balcão

Visão geral para pessoas (tabela das regras, kits, exemplos das regras próprias): `README.md`, seção
"Gates". Aqui fica o detalhe: formas reconhecidas, armadilhas de configuração e limitações conhecidas.

`npm run gates` (`scripts/gates.mjs`) roda todas as verificações abaixo em paralelo, **nunca para na
primeira falha**, mostra o detalhe de cada ferramenta (arquivo, linha, motivo) e termina com a lista
final, uma violação por linha:

```
G4 api/src/http/routes/stats.ts
G10 api/package.json lodash        ← dependência sem uso: arquivo + nome da dependência
G13 AGENTS.md npm run migrate      ← doc que mente: arquivo + trecho citado
```

Sai com código 0 só se a lista estiver vazia. Se uma ferramenta não roda (crash, configuração
inválida, dependências não instaladas), a linha vira `G<n> <alvo> FALHA-AO-RODAR` e o comando falha:
ferramenta quebrada nunca conta como "passou".

- `npm run gates -- --only G1,G2` roda só as regras pedidas.
- Dependências das ferramentas: `devDependencies` do `package.json` da raiz, instaladas pelo
  `npm run up` com `npm ci`. G1 usa o `typescript` da raiz com o `tsconfig.json` de cada pasta;
  G3 usa o `vitest` de `api/`.

## Hook de pre-commit

`.githooks/pre-commit` roda **todos** os gates (`--only G1,...,G13`, a lista explícita no hook mostra
G1 tipo e G2 lint) na raiz da cópia em que o commit é feito (`git rev-parse --show-toplevel`, então
numa worktree roda nos arquivos dela) e bloqueia o commit se qualquer um falhar. Fica ativo com
`git config core.hooksPath .githooks`, gravado pelo `npm run up` e pelo `prepare` do `npm ci` da raiz.
Sem as dependências das ferramentas, bloqueia pedindo `npm run up`, nunca passa em silêncio.

**Árvore de trabalho × índice.** Os gates leem a árvore de trabalho, não o que está no índice. Para o
resultado valer para o commit, o hook recusa quando há, modificado e não adicionado ou novo e não
adicionado, qualquer arquivo que muda o resultado dos gates (mensagem com a lista):

- `api/` e `web/` (código, `package.json`, `tsconfig.json`, docs de agente de subpasta);
- configurações e código dos gates: `eslint.config.mjs`, `.dependency-cruiser.cjs`, `knip.json`,
  `scripts/gates.mjs`, `scripts/gates/`;
- `package.json` e `package-lock.json` da raiz (versões das ferramentas);
- `AGENTS.md` e `CLAUDE.md` da raiz (o G13 lê) e o próprio `.githooks/`.

Adicione tudo ou guarde o resto com `git stash -u --keep-index` antes de commitar. Mudanças em outros
arquivos (`docs/`, `harness/`, `scripts/ambiente.mjs`, `README.md`) não mudam o resultado dos gates e
podem ficar fora do commit.

**Nada ignorado onde tudo deve ser versionado.** O hook também recusa o commit se houver arquivo
**ignorado** pelo Git em `harness/`, `api/src/` ou `web/src/` (`git ls-files --others --ignored
--exclude-standard -- harness api/src web/src`, sem `node_modules`), listando os arquivos. Um arquivo
assim é lido pelos gates e pelos kits nesta cópia, mas nunca entra no commit: num clone limpo o
resultado é outro. Aconteceu com um `dist` sem âncora no `.gitignore`, que escondia os `.modelo` de
`harness/variacoes/violacoes/G02-i-any-em-pasta-dist` e `G10-h-arquivo-em-pasta-dist` (99/99 aqui,
97/99 no clone). Por isso o `.gitignore` só ignora as saídas de build reais, ancoradas
(`/api/dist/`, `/web/dist/`). Para ver a regra que ignora um arquivo: `git check-ignore -v <arquivo>`;
corrija o `.gitignore` e adicione o arquivo, ou apague-o se for sobra.

**Lockfile sem metadado reescrito.** O npm desta máquina (11.x) recalcula metadados de pacotes que
ninguém tocou a cada `npm install`/`npm uninstall`: tirar o `lodash` da API virou um diff de 51 linhas
no `api/package-lock.json` (`"peer": true` em dezenas de pacotes), tirar o `axios` do front, 337
(incidente 1 de `docs/incidentes.md`). O hook roda `node scripts/lockfile.mjs conferir` e recusa
o commit se algum `package-lock.json` modificado no índice muda uma entrada de `packages` que está na
**mesma versão** (mesmo `version`, `resolved` e `integrity`) no `HEAD`. Entrada nova, removida ou que
mudou de versão e a entrada da raiz (`""`) passam. Para mudar uma dependência:

```bash
cd api && npm uninstall lodash        # ou npm install <pacote>@<versão> (npm i -D para dev)
cd .. && node scripts/lockfile.mjs preservar api   # devolve ao conteúdo do HEAD as entradas não tocadas
git diff --stat -- api                # só o package.json e as entradas do pacote
(cd api && npm ci)                    # o lock continua instalável
```

Provado num clone descartável: o `preservar` depois do `npm uninstall lodash` deixou o lock idêntico
ao do commit `8682967` (8 linhas removidas, contra 51 do npm), o mesmo com o `axios` (`f2acbf4`, 332
linhas só de remoção, contra 337) e, ao adicionar um pacote, 25 linhas novas contra 68; `npm ci`
passou nos três. Sem falso positivo no histórico: os commits que mexeram em lock (`8682967`,
`f2acbf4`; `f2ff4ef` criou o lock da raiz) passam no `conferir`.

## Regras e ferramentas

| Regra | O que barra | Ferramenta (configuração) | Como a linha `G<n> <arquivo>` é gerada |
|---|---|---|---|
| G1 | Erro de tipo em `api/` e `web/`, inclusive nos nossos `.d.ts` e nos configs de ferramenta; arquivo de `src/` fora da compilação; tsconfig sem `strict` | `tsc --noEmit -p <raiz>/api/tsconfig.json` e `-p <raiz>/web/tsconfig.json` (caminho absoluto, para cada um usar os próprios `types`, como `vite/client`) + `scripts/gates/programa-ts.mjs` | Linhas `arquivo(l,c): error TSxxxx` do `tsc`; arquivo do diagnóstico ou fora da compilação |
| G2 | Lint com erro **ou aviso** em `api/` e `web/`: variável/import sem uso, `any` explícito, `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`, comentário `eslint-disable`; arquivo de `src/` fora do lint | ESLint flat + typescript-eslint (`--config eslint.config.mjs` explícito), `--max-warnings=0`, `noInlineConfig` | `filePath` de cada mensagem do `--format json`; arquivo não analisado |
| G3 | Teste unitário falhando, que não compila, pulado/`todo`, com erro não capturado, ou fora da execução em `api/src/**/*.test.ts`; `.only`/`.skip`/`.skipIf`/`.runIf`/`.todo`/`.fails` em `api/src` | vitest de `api/` (`--config vitest.config.mts --allowOnly=false`) + varredor | Arquivos com teste `!= passed` no JSON; `This error originated in "x"` do reporter padrão; arquivo do nó |
| G4 | `api/src/http/` importando `@prisma/client` ou `api/src/repositories/`; reexport de `repositories/` fora de `repositories/` (ponte) | dependency-cruiser (`.dependency-cruiser.cjs`) + varredor | `from` de cada violação (o nome da regra começa pelo ID); arquivo que reexporta |
| G5 | `process.env` fora de `api/src/config/`; `import.meta.env` fora de `web/src/config/`; `process`/`import.meta` como valor; `import()` de `process` | varredor próprio na AST do TypeScript (`scripts/gates/varredor.mjs`) | Arquivo do nó |
| G6 | `api/src/services/` importando `express`, `multer` (e os tipos deles: `@types/express`, `express-serve-static-core`) ou `api/src/http/`, inclusive só tipo | dependency-cruiser com `tsPreCompilationDeps: true` + varredor (tipo global `Express.Multer.File` sem import, `import('express')` como tipo) | `from` da violação / arquivo do nó |
| G7 | `openai` (ou `openai/...`) importado fora de `api/src/integrations/`, em qualquer lugar de `api/` (`src`, `prisma`, `test`, configs) e de `web/` | dependency-cruiser | `from` da violação |
| G8 | Qualquer arquivo de `web/` (`src` e configs como `vite.config.ts`) importando arquivo de `api/`, inclusive só tipo, `import.meta.glob`, `import.meta.resolve` e `new URL(x, import.meta.url)` | dependency-cruiser + varredor (todo especificador relativo de `web/` que aponta para `api/`, mesmo sem resolver) | `from` da violação / arquivo do nó |
| G9 | Import circular em `api/src/` ou `web/src/` (ciclos só de tipo contam) | dependency-cruiser `circular: true` | Uma linha para cada arquivo do ciclo |
| G10 | Arquivo sem uso, export sem uso (inclusive tipo), dependência declarada sem uso em `api/` e `web/` (também `optionalDependencies`/`peerDependencies`); tag `@public`/`@beta`/`@alias`/`@internal` em comentário | knip (`--config knip.json`, workspaces `api` e `web`, `--no-gitignore`) + `scripts/gates/dependencias.mjs` + varredor | `files` → arquivo; `exports/types` → arquivo; dependências → `package.json` + nome; arquivo do comentário |
| G11 | Endereço fixo (inclusive porta seguida até a constante e `os.tmpdir()`) fora de `api/src/config/` e `web/src/config/` | varredor próprio (AST) | Arquivo do literal |
| G12 | `PrismaClient` como valor (`new`, `extends`, argumento, reexport...) fora de `api/src/repositories/prisma.ts` | varredor próprio (AST) | Arquivo do nó |
| G13 | `AGENTS.md`/`CLAUDE.md` (raiz, `api/**`, `web/**`) citando caminho (no contexto em que é citado) ou comando inexistente, inclusive em bloco de código; `AGENTS.md` da raiz com mais de 60 linhas | `scripts/gates/agents-md.mjs` | Doc + trecho citado |

### Abrangência de G7 e G8

O enunciado diz "o pacote `openai` só é importado em `api/src/integrations/`" e "nada em `web/`
importa arquivos de `api/`": as duas regras valem para a pasta inteira, não só para `src/`. Por isso o
dependency-cruiser recebe cada item do topo de `api/` e de `web/` (`src/`, `prisma/`, `test/`,
`vitest.config.mts`, `vite.config.ts`...) menos `node_modules/` e `dist/`, e o varredor confere G8 também
nos arquivos de `web/` fora de `src/` (nesses arquivos só G8 vale: G5, G11 e G12 continuam só em
`api/src` e `web/src`, e a `port: 5173` do `vite.config.ts` não é G11). Nada em `kit-gates/`, `harness/`,
`blackbox/` ou `scripts/` é lido. As demais regras do dependency-cruiser filtram o `from` por
`^api/src/` (G4, G6) ou `^(api|web)/src/` (G9), então o escopo maior não muda o que elas acusam.

### O que nenhuma configuração pode fazer

- Nenhum `ignores`/`exclude`/`includeOnly` cobre `api/src` ou `web/src`. As únicas exceções são as que
  definem a regra: `api/src/config/` e `web/src/config/` em G5 e G11, `api/src/repositories/prisma.ts`
  em G12. O ESLint ignora só `node_modules/`, `api/dist/` e `web/dist/`.
- Extensões cobertas em `api/src` e `web/src`: `.ts`, `.tsx`, `.mts`, `.cts` (e `.js`, `.jsx`, `.mjs`,
  `.cjs` no lint, no knip e no varredor).
- **Armadilha do dependency-cruiser:** `exclude: node_modules` ou `includeOnly: '^api/src'` descartam as
  arestas para os pacotes e desligam G4/G6/G7 sem nenhum aviso (os gates continuam verdes). Use só
  `doNotFollow` (o pacote entra no grafo como folha). Pacote não instalado aparece pelo nome
  (`openai`), por isso os padrões aceitam o nome puro e o caminho em `node_modules/`.
- **Sem `tsPreCompilationDeps: true`**, o dependency-cruiser analisa o JavaScript já compilado, em
  que `import type` some: G6 e G8 deixam de ver os imports só de tipo.
- **Sanidade das configurações (etapa 6).** Configuração esvaziada não passa calada: o
  dependency-cruiser precisa ter, no `ruleSetUsed`, uma regra `G4-*`, `G6-*`, `G7-*`, `G8-*` e `G9-*` com
  `severity: error`, `tsPreCompilationDeps: true` e nenhum `exclude`/`includeOnly`/`focus`/`reaches`/`collapse`;
  o ESLint (`--print-config` em `api/src/main.ts` e `web/src/main.tsx`) precisa ter `no-explicit-any`,
  `no-unused-vars` e `ban-ts-comment` como `error` e `noInlineConfig`; o `knip.json` só pode ter as chaves
  conhecidas (`includeEntryExports: true`, `entry`, `project`, `vitest`, `vite` e a exceção do
  `vite.config.ts`), nenhuma `ignore*`/`tags`/`exclude`; os tsconfigs precisam de `strict: true` sem opção
  do strict desligada. Falta → `G<n> <config> FALHA-AO-RODAR`.
- **Nenhum arquivo fora das verificações.** Cada ferramenta é comparada com a lista de arquivos do disco
  (inclusive nomes e pastas que começam com ponto): `.ts/.tsx/.mts/.cts` de `api/src` e `web/src` fora do
  programa do `tsc` → `G1 <arquivo>`; arquivo de `api/src`/`web/src` que o ESLint não analisou →
  `G2 <arquivo>`; `api/src/**/*.test.ts` que o vitest não rodou → `G3 <arquivo>`. Os tsconfigs incluem
  `src/**/.*` e `src/**/.*/**/*`; o que ainda ficar fora (pasta com ponto dentro de pasta com ponto) sai G1.
  Conferido também: dependency-cruiser, knip e varredor já leem arquivos e pastas com ponto.
- **Configuração explícita.** `eslint --config eslint.config.mjs`, `knip --config knip.json`,
  `vitest --config vitest.config.mts`: sem isso, o ESLint 10 procura a configuração a partir da pasta de
  cada arquivo e um `api/eslint.config.js` com `export default []` desligava o lint da API inteira
  (achado na etapa 6, `harness/variacoes/violacoes/G02-k-config-eslint-na-subpasta/`).
- Mexeu em qualquer configuração de gate? Rode `bash kit-gates/verificar.sh . "npm run gates"`,
  `bash harness/verificar.sh . "npm run gates"` e `bash harness/variacoes/verificar.sh . "npm run gates"` de novo.

### Exports sem uso em arquivos de entrada (G10)

`knip.json` liga `includeEntryExports`: um `export` sem uso em `api/src/main.ts`,
`api/src/jobs/triage-worker.ts`, `api/prisma/seed.ts` ou `web/src/main.tsx` também é G10 (por
padrão o knip supõe que tudo que uma entrada exporta é usado por alguém de fora).

- No `web/`, o plugin `vite` do knip fica desligado: ele faz o `index.html` importar `src/main.tsx`
  como import "opaco", e isso marcava todo export de `main.tsx` como usado. Sem ele, `src/main.tsx` e
  `vite.config.ts` são entradas declaradas à mão (o import de `@vitejs/plugin-react` no
  `vite.config.ts` continua contando como uso da dependência; `vite` conta pelos scripts).
- Exceção única: `ignoreIssues` ignora exports só em `web/vite.config.ts`, cujo `export default` é
  exigido pelo Vite. Nada em `api/src` ou `web/src` é ignorado.
- Testes (`*.test.ts`) e configs do vitest são entradas criadas pelo plugin do vitest, e o knip não
  analisa os exports delas; um `export` num teste não vira G10.
- Na linha de base, ligar a opção não mudou nenhuma linha de G10 (15 antes, 15 depois).

### Formas reconhecidas pelo varredor (G5)

`process.env.X`, `process['env']`, `process?.env`, `const { env } = process`, `const p = process; p.env`,
`import { env } from 'node:process'`, `import process from 'process'` / `import * as p from 'node:process'`
seguido de `.env`, `require('process').env`, `globalThis.process.env` (e `global`/`window`/`self`),
`import.meta.env`, `import.meta['env']`, `const { env } = import.meta`. Comentários não contam.

**Formas indiretas.** Fora de `api/src/config/`, `process` (ou um apelido dele, `globalThis.process`,
`require('process')`) não pode ser usado como valor nem para ler um membro **proibido**: `env`,
`binding`, `_linkedBinding`, `report` (inclui o ambiente), `mainModule`, `getBuiltinModule`
(`getBuiltinModule('process')` devolve o próprio `process`) e `loadEnvFile`. Qualquer outro membro
(`exit`, `cwd`, `cpuUsage`, `removeAllListeners`, `memoryUsage`...) e `typeof process` são permitidos (até a
etapa 6 era o contrário, uma lista de permitidos, e `process.cpuUsage()` virava G5 falso). É G5:

- `process` como valor: `Reflect.get(process, 'env')`, `Object.entries(process)`, `{ ...process }`,
  `{ process }`, `f(process)`, `return process`, `export default process`;
- acesso dinâmico (`process[nome]`) ou membro proibido;
- resto ou chave dinâmica na desestruturação (`const { ...r } = process`);
- apelido exportado (`export const p = process`). Apelido local (`const p = process`) é permitido,
  porque os usos de `p` no arquivo são conferidos como os de `process`;
- `import('process')` / `import('node:process')` dinâmico, em qualquer forma
  (`(await import('process')).env`, `.then((m) => m.default.env)`).

`import.meta` segue a mesma regra fora de `web/src/config/`: `ler(import.meta)`, `{ m: import.meta }`,
`{ ...import.meta }`, apelido exportado, acesso dinâmico e resto na desestruturação são G5; `import.meta.url`,
`.glob`, `.hot`, `.resolve` são permitidos.

**`process` sombreado não conta.** Se `process` foi declarado de novo num escopo que contém o uso
(parâmetro, variável local, `catch (process)`, função, classe, import de outro módulo) e a declaração não é
um apelido do `process` do Node, o nome não é o `process` global: `function etapa(process: { id: string })
{ return process.id }` não é G5 (era falso positivo até a etapa 6). Para entrar nessa função o `process` real
teria de ser passado como argumento, e isso é G5 no ponto da chamada.

Limites conhecidos: `Reflect.get(globalThis, 'process')` com o nome montado em tempo de execução,
`eval`/`new Function`/`createRequire`/`module.require` não são vistos (ver "Limitações conhecidas").

## Regras próprias (o que descobrimos no Balcão)

### G11: nenhum endereço fixo fora de `config/`

**Motivação.** A pista "o Balcão acha que é a única cópia no mundo" era literal: o CORS fixo em
`http://localhost:5173` (`api/src/http/app.ts`), a porta `4000` na API, `http://localhost:4000` como
fallback em três arquivos do front e, o pior, os anexos em `/tmp/balcao/uploads` em
`attachment-service.ts`: duas cópias gravavam e serviam anexos da mesma pasta, sem nenhum erro. A
etapa 2 levou tudo isso para `api/src/config/server.ts` e `web/src/config/env.ts`, alimentados pelo
`npm run up`; G11 impede que um agente volte a escrever endereço no meio do código.

**O que conta como endereço fixo** (em string, template ou texto JSX, nunca em comentário):
`localhost`, `127.x.x.x`, `0.0.0.0`, `[::1]`, qualquer `esquema://host:porta` (em template,
`http://${host}:4000` também conta), caminhos `/tmp/...` e `/var/tmp/...`, e número de porta
(1024–65535) passado a `.listen()`, atribuído a algo chamado `port`/`PORT` (`const port = 4000`,
`port = 4000`, `{ port = 4000 }`, parâmetro ou campo de classe) ou usado como padrão em `PORT || 4000`.
O número é seguido através de parênteses, `as`, `||`/`??` e `?:`: `const apiPort = valor || 4000` e
`listen(c ? 4000 : 4001)` também contam (antes só o número direto contava; achado pelas variações
próprias, `harness/variacoes/`).

**Quando um nome é "de porta".** Só `port`, `PORT` ou nomes terminados em `Port`, `_PORT` ou `_port`
(`apiPort`, `DB_PORT`, `process.env.API_PORT ?? 4000`, a chave `port` de um objeto). Antes qualquer nome
que contivesse "port" contava, e `maxReportRows = 5000` ou `tempoPorTicket = 2000` (e `suporte`,
`transporte`, `exportLimit`...) viravam G11 falso. Número em `.listen(n)` conta sempre.

**Etapa 6.** Três lacunas fechadas:

- o nome de porta passou a ser reconhecido por **palavra** (camelCase ou `_`): `port`/`ports`/`porta`/`portas`
  em qualquer posição (`PORT_DEFAULT`, `porta`, `PORTA_API`, `API_PORTA`, `segundaPorta`, a chave `porta:`).
  `maxReportRows`, `tempoPorTicket`, `suporte`, `transporte`, `oportunidade`, `exportLimit`, `importPath`,
  `PORTFOLIO` continuam fora;
- a porta é seguida até a declaração no mesmo arquivo: em `.listen(x)`, em `x || PADRAO`/`x ?? PADRAO` (com `x`
  de porta) e no valor de um nome de porta, um identificador declarado `const X = 4001` (ou `'4001'`,
  `Number('4001')`) conta; `.listen('4001')`, `.listen(Number('4001'))` e `+'4001'` também;
- `os.tmpdir()` / `import { tmpdir } from 'node:os'` / `require('os').tmpdir` fora de `config/` é G11: é
  exatamente a pasta compartilhada entre cópias da motivação (`/tmp/balcao/uploads`).

**Exemplos de violação:** `harness/violacoes/G11-a-url-fixa-na-api/`, `G11-b-pasta-tmp-no-worker/`,
`G11-c-api-fixa-no-front/`.

### G12: `PrismaClient` como valor só em `api/src/repositories/prisma.ts`

**Motivação.** O worker de triagem criava um segundo `PrismaClient` (`api/src/jobs/triage-worker.ts`),
com a própria leitura de `DATABASE_URL`, fora da camada de repositórios: dois pools de conexão, duas
configurações de banco que podem divergir entre cópias, e um caminho para o banco que G4 não enxerga
(G4 só olha `http/`). Um único cliente em `repositories/prisma.ts` mantém o banco atrás dos
repositórios. Pega também apelidos (`import { PrismaClient as C }`, `new P.PrismaClient()`) e
subclasses (`class Banco extends PrismaClient`).

**Etapa 6: `PrismaClient` como valor.** Seguir cada forma de criar o cliente (subclasse em outro arquivo,
`Reflect.construct`, fábrica que recebe a classe) não fecha. A regra passou a ser: fora de
`api/src/repositories/prisma.ts`, `PrismaClient` (ou apelido, ou `P.PrismaClient`) só aparece em posição de
**tipo**. `extends PrismaClient`, argumento, `Reflect.construct(PrismaClient, [])`, `.prototype`, array,
atribuição, desestruturação de `require('@prisma/client')` e reexport (`export { PrismaClient as X } from
'@prisma/client'`, `export * from '@prisma/client'`) são G12. `import type { PrismaClient }`, anotação,
`typeof PrismaClient` em tipo, `implements`, `interface ... extends` e `export type` continuam permitidos.

**Exemplo de violação:** `harness/violacoes/G12-prisma-client-fora-do-repositorio/`.

### G13: documentação para agentes não cita caminho nem comando inexistente

**Motivação.** O `CLAUDE.md` original mandava rodar `npm run migrate` (não existe), citava
`api/src/controllers/` e `api/tests/` (não existem) e proibia testes em `src/` (o padrão real é
`api/src/**/*.test.ts`): cada agente que o lia começava errado. G13 confere mecanicamente cada trecho
entre crases, cada link e cada `@arquivo` do `AGENTS.md`/`CLAUDE.md` da raiz e de qualquer subpasta de
`api/` e `web/`:

- caminho (tem `/` ou extensão conhecida): existe **no contexto em que é citado**, numa única base (ou
  é gerado e está no `.gitignore`, ex.: `api/.env`, `.run/logs/`):
  1. `./x` e `../x`: a partir da pasta do doc;
  2. mais de um segmento e o primeiro é um item da raiz (`api/`, `web/`, `docs/`, `scripts/`,
     `harness/`, `kit-gates/`, `blackbox/`, `.githooks/`, ... ou um gerado como `.run/`): a partir da
     raiz, e só dela (`api/src/utils/` precisa existir em `api/src/`, não serve `web/src/utils/`);
  3. caminho curto (`domain/errors.ts`, `utils/`, `main.ts`) dentro de um item de lista que cita uma
     pasta seguida de dois-pontos (`` `api/src/`: `main.ts`, `domain/` (`domain/errors.ts`), `jobs/` ``):
     a partir dessa pasta, e só dela, até o fim do item (próximo item, título ou linha em branco);
  4. caminho curto sem essa pasta no item: no `AGENTS.md`/`CLAUDE.md` da raiz, a partir da raiz (então
     `` `domain/errors.ts` `` solto é G13: escreva `api/src/domain/errors.ts`); num doc de subpasta, a
     pasta do doc e, se não existir lá, a raiz.

  `{a,b}` exige cada alternativa; `*`/`**` exige que case com algum arquivo;
- comando (`npm run x`, `npm test`, `npm ci`, `cd pasta`, `node|bash|sh arquivo`, encadeados com `&&`),
  rodado na pasta do doc: o script existe no `package.json` da pasta em que roda, a pasta e o arquivo
  existem;
- placeholder `<...>` é aceito: o próprio doc precisa explicar como preenchê-lo (isso não é conferido
  mecanicamente);
- **etapa 6:** blocos de código cercados (```` ``` ````, ```` ```bash ````, `~~~`) e indentados (4 espaços ou tab,
  depois de linha em branco, fora de lista) são lidos linha a linha como comando (sem o prefixo `$ `; o `cd`
  vale até o fim do bloco). `npm start`/`npm stop`/`npm test` exigem o script no `package.json` da pasta;
  `npm <x>` que não é comando do npm (`npm lint`) é G13. `@arquivo` é conferido em qualquer doc (não só no
  `CLAUDE.md`); links com título (`[x](caminho "t")`), `[x](<caminho>)` e por referência (`[1]: caminho`)
  também; caminhos depois de `npx`, `tsx` e `vitest`. Sufixo de linha (`api/src/http/app.ts:12`, `:12:5`,
  `#L12`) é removido antes de conferir (era falso positivo). Caminho ignorado pelo git só vale se estiver
  na lista de gerados: `api/.env`, `web/.env.local`, `.run/` e subcaminhos (antes qualquer ignorado, como
  `api/dist/main.js` ou `api/node_modules/x`, passava);
- o `AGENTS.md` da raiz tem no máximo 60 linhas (limite do enunciado, mesma conta do `wc -l`):
  `G13 AGENTS.md mais de 60 linhas (61)`.

**Por que o contexto.** A versão anterior aceitava o caminho se existisse a partir da pasta do doc, da
raiz, de `api/src/` **ou** de `web/src/`. Depois de `api/src/utils/` ser apagado, o `AGENTS.md`
continuou listando `utils/` no item de `api/src/` e o G13 passou, porque achou `web/src/utils/`
(incidente 5 de `docs/incidentes.md`). Agora cada caminho tem uma base só. Pela mesma regra, o item de camadas do `AGENTS.md`
passou a escrever `api/src/http/`, `api/src/services/` e `api/src/repositories/` por inteiro (antes,
`http/` solto só passava por causa das bases alternativas). O limite de 60 linhas veio do incidente 6:
um agente deixou o arquivo com 61 linhas e nenhum gate acusou.

**Exemplos de violação:**

- `harness/violacoes/G13-doc-de-agente-mente/` planta um `web/AGENTS.md` novo que cita `web/src/store/` e
  `npm run lint`;
- `harness/violacoes/G13-b-pasta-curta-fora-do-contexto/` planta um `api/AGENTS.md` com o item
  `` `src/`: ..., `utils/` ``: `api/src/utils/` não existe (o G13 antigo passava por causa de `web/src/utils/`);
- `harness/violacoes/G13-c-caminho-curto-sem-base/` planta um `web/CLAUDE.md` que cita `domain/errors.ts`
  sem pasta-base: não existe em `web/` nem na raiz (o G13 antigo achava `api/src/domain/errors.ts`).

O kit só sabe criar arquivos novos (ele pula a violação se o arquivo já existe), por isso os exemplos
usam docs de subpasta, que G13 também confere. Os casos que exigem editar o `AGENTS.md` da raiz se
testam à mão, com `git status` limpo, e se desfazem com `git checkout AGENTS.md`:

```bash
printf '\n%.0s' $(seq 5) >> AGENTS.md && npm run gates -- --only G13; git checkout AGENTS.md   # mais de 60 linhas
echo 'Rode `npm run migrate`.' >> AGENTS.md && npm run gates -- --only G13; git checkout AGENTS.md
printf '\n```bash\nnpm run lint\n```\n' >> AGENTS.md && npm run gates -- --only G13; git checkout AGENTS.md   # bloco cercado
```

## Linha de base e os kits

`kit-gates/verificar.sh`, `harness/verificar.sh` e `harness/variacoes/verificar.sh` primeiro rodam os gates
no repositório limpo (a linha de base) e só depois plantam cada violação. Desde a etapa 4 a linha de base é
**verde**: `npm run gates` sai 0 no código atual, e cada kit só termina com "todas as violacoes foram
barradas" (código 0) se a linha de base passar e todas as violações saírem `barrada`. Base vermelha
invalida o resultado ("a linha de base falhou, entao o resultado nao vale"), mesmo com tudo `barrada`.

## Como aplicar os exemplos das regras próprias

Os exemplos ficam em `harness/violacoes/`, no mesmo formato do `kit-gates/` (`manifesto` com
`regra=`/`cita=` e arquivos `.modelo` em `arquivos/<caminho no repositório>`); `harness/verificar.sh` é
um link para `kit-gates/verificar.sh`, que lê a pasta `violacoes/` ao lado de si. Com `git status`
limpo:

```bash
bash harness/verificar.sh . "npm run gates"        # todos os exemplos G11–G13
bash harness/verificar.sh . "npm run gates" G12    # só uma regra
```

Cada exemplo é plantado, os gates rodam, o kit confere a linha `G<n> <arquivo>` e desfaz tudo.

## Variações próprias (`harness/variacoes/`)

O avaliador testa os gates com outras formas do mesmo erro, não com as do `kit-gates/`. A pasta
`harness/variacoes/` guarda 99 violações escritas por nós (65 até a etapa 5, 34 da etapa 6), no mesmo formato do kit (`violacoes/<caso>/`
com `manifesto` e arquivos `.modelo`), cada uma com um nome de arquivo novo dentro das pastas que já
existem. `harness/variacoes/verificar.sh` é um link para `kit-gates/verificar.sh`. Com `git status` limpo:

```bash
bash harness/variacoes/verificar.sh . "npm run gates"       # todas (≈4 a 5 min)
bash harness/variacoes/verificar.sh . "npm run gates" G6    # só uma regra
```

Sai com código 0 só se a linha de base passar e todas saírem `barrada`. O que cobre:

| Regra | Formas |
|---|---|
| G1 | retorno JSX num componente tipado `number` (`.tsx`), `.mts` no front, `.cts` na API, argumento do tipo errado |
| G2 | `Array<any>` em `.cts`, `eslint-disable-next-line`, `/* eslint-disable */` em `.tsx`, `@ts-ignore`, `@ts-nocheck`, `as any`, `any` numa pasta `api/src/services/dist/` |
| G3 | teste falhando em `api/src/http/`, teste que não compila |
| G4 | `Prisma` (valor) num middleware, `import type { Prisma }` numa rota, `import type` do `repositories/prisma` |
| G5 | `process['env']`, `const { env } = process`, `import { env } from 'node:process'`, `import process from 'process'`, `import * as proc from 'node:process'`, `globalThis.process.env`, apelido local, `require('process').env`, `process?.env`, `Reflect.get(process, 'env')`, `import.meta['env']` (`.tsx`), `const { env: e } = import.meta`, `import.meta.env` numa página |
| G6 | `import { type Request }`, `export type { x } from '../http/errors'`, `export type {} from '../http/errors'`, `typeof import('express')`, `import('express').Request`, `express-serve-static-core`, `multer` (valor), `import type {} from '@types/express'`, `Express.Multer.File` global sem import, `http/` importado de uma subpasta de `services/` |
| G7 | `openai` em `api/src/http/`, subcaminho `openai/resources/...`, `import type` no `jobs/`, `openai` no front |
| G8 | `import type` de uma subpasta de `components/`, `import { type X }` num `.tsx` |
| G9 | ciclo de 2 em `domain/`, ciclo só de tipo, ciclo de 3 arquivos no front |
| G10 | componente `.tsx` sem uso, export sem uso num arquivo testado, tipo exportado sem uso, dependência sem uso em `web/package.json`, arquivo sem uso numa pasta `dist/` |
| G11 | `127.0.0.1` com porta, `/var/tmp/...`, porta em template literal, `localhost` em texto JSX, `.listen(4010)`, chave `port:`, `const apiPort = valor \|\| 4000` |
| G12 | `import { PrismaClient as Cliente }`, `new P.PrismaClient()`, subclasse de `PrismaClient` dentro de `repositories/` |
| G13 | `@docs/arquitetura.md` num `api/CLAUDE.md`, `cd ../../blackbox && npm run e2e` num `web/src/AGENTS.md` |
| etapa 6 | G1: `.d.ts` próprio com tipo inexistente, arquivo com ponto, pasta com ponto funda; G2: `api/eslint.config.js` vazio; G3: `.only` com outro falhando, `.fails`, `describe.skip`, erro em `setTimeout`, `Promise.reject` sem await; G4: ponte que reexporta `repositories/`; G5: `import('node:process')`, `import.meta` como argumento/em objeto (`.tsx`)/espalhado, `getBuiltinModule`; G8: `import.meta.glob`, `new URL(x, import.meta.url)`; G10: `@public` num export de arquivo testado; G11: `listen(constante)`, `PORT_DEFAULT`, `porta:`, `listen(Number('4001'))`, `os.tmpdir()`, `tmpdir` importado; G12: subclasse em outro arquivo, `Reflect.construct`, reexport renomeado; G13: bloco cercado, bloco indentado, `npm start` sem script, link com título e por referência, caminho ignorado fora da lista, `@arquivo` num `AGENTS.md`, `npx tsx` com caminho |

A primeira rodada achou uma lacuna real no G11 (`const apiPort = valor || 4000` passava), corrigida no
varredor. Para acrescentar uma variação: crie `harness/variacoes/violacoes/<Gn-letra-nome>/manifesto`
(`regra=`, `cita=` com o caminho que deve aparecer na linha `G<n> <arquivo>`, e `dependencia=<pasta> <pacote>
<versão>` se for dependência) e os arquivos em `arquivos/<caminho no repositório>.modelo`.

## Etapa 6: furos fechados, testes manuais e limitações conhecidas

Um revisor adversarial achou formas que passavam. Cada uma foi reproduzida antes da correção e virou
variação em `harness/variacoes/` quando o formato do kit permite (o kit só cria arquivos novos). As que
exigem editar arquivo existente se testam à mão, com `git status` limpo (cada linha desfaz o que fez):

```bash
(cd api && npm pkg set optionalDependencies.is-odd=3.0.1) && npm run gates -- --only G10; git checkout api/package.json   # G10 api/package.json is-odd
(cd web && npm pkg set peerDependencies.is-even=1.0.0) && npm run gates -- --only G10; git checkout web/package.json      # G10 web/package.json is-even
echo 'module.exports = {}' > .dependency-cruiser.cjs && npm run gates -- --only G4; git checkout .dependency-cruiser.cjs   # G4 .dependency-cruiser.cjs FALHA-AO-RODAR
sed -i "s/'error', { args/'off', { args/" eslint.config.mjs && npm run gates -- --only G2; git checkout eslint.config.mjs  # G2 eslint.config.mjs FALHA-AO-RODAR
sed -i 's/"includeEntryExports": true/"includeEntryExports": true, "ignore": ["api\/src\/**"]/' knip.json && npm run gates -- --only G10; git checkout knip.json   # G10 knip.json FALHA-AO-RODAR
sed -i 's/"strict": true/"strict": false/' web/tsconfig.json && npm run gates -- --only G1; git checkout web/tsconfig.json   # G1 web/tsconfig.json FALHA-AO-RODAR
sed -i 's#src/\*\*/\*.test.ts#src/http/**/*.test.ts#' api/vitest.config.mts && npm run gates -- --only G3; git checkout api/vitest.config.mts   # G3 <cada teste fora>
echo 'export const x: number = "a"' >> web/vite.config.ts && npm run gates -- --only G1; git checkout web/vite.config.ts     # G1 web/vite.config.ts
echo '/** @public */ export const sobra = 1' >> web/src/utils/format.ts && npm run gates -- --only G10; git checkout web/src/utils/format.ts   # G10 web/src/utils/format.ts
```

O que mudou, por regra:

- **G1** (`scripts/gates/programa-ts.mjs`, em paralelo com o `tsc`): os nossos `.d.ts` são checados com
  `skipLibCheck: false` pedindo diagnóstico só para eles (os de `node_modules` nunca são checados, então não
  há falso positivo de biblioteca: `api/node_modules/vitest` tem erros com `skipLibCheck: false`); arquivo de
  `src/` fora da compilação é G1; `*.config.{ts,mts,cts}` do topo de `api/` e `web/` são checados em módulo
  NodeNext e sem `types` globais; sanidade do `strict`.
- **G2**: `--config` explícito; arquivo de `src/` fora do lint é G2; sanidade via `--print-config`.
- **G3**: `--allowOnly=false` (fora de CI o vitest aceitava `.only`); teste `skipped`/`todo`/`pending` no JSON
  reprova; o varredor proíbe `.only`, `.skip`, `.skipIf`, `.runIf`, `.todo` e `.fails` em `it`/`test`/`describe`/
  `suite`/`bench` (e nomes importados de `vitest`) em `api/src` (`.fails` passa quando o teste falha, então
  só a AST o vê); erro não capturado sai `G3 <arquivo do teste>` (do `This error originated in "x"` do
  reporter padrão; `FALHA-AO-RODAR` só se o arquivo não for achado); `*.test.ts` não rodado é G3. O legado
  não tinha nenhum desses modificadores.
- **G4**: reexport de `api/src/repositories/` fora de `repositories/` (`export ... from`, `export *`,
  `export type ... from`, `export { x }`/`export default x` de nome importado de lá). O código atual não faz
  isso (só `composition.ts` importa repositórios, sem reexportar).
- **G5/G8/G10/G11/G12/G13**: ver as seções de cada regra acima. G10: as tags `@public`, `@beta`, `@alias`
  (sempre ignoradas pelo knip, sem opção para desligar: `isAlwaysIgnored` no código do knip 6) e
  `@internal` são proibidas em qualquer comentário de `api/src` e `web/src`; `optionalDependencies` e
  `peerDependencies` sem import em nenhum arquivo do pacote são `G10 <package.json> <dependência>`
  (`scripts/gates/dependencias.mjs`; o knip não olha esses campos).

**Limitações conhecidas** (fora do escopo; nenhuma aparece no código atual):

- execução dinâmica: `eval`, `new Function`, `createRequire`, `module.require`, `Reflect.get(globalThis, nome)`
  com nome montado em tempo de execução;
- texto montado: `'local' + 'host'`, `path.join('/', 'tmp')`, porta calculada (`4000 + 1`) ou vinda de outro
  arquivo (a constante só é seguida no mesmo arquivo);
- symlinks dentro de `api/src`/`web/src` apontando para fora (ou de fora para dentro);
- docs de agente com outros nomes (`.claude/CLAUDE.md`, `GEMINI.md`, `CLAUDE.local.md`): G13 só lê
  `AGENTS.md` e `CLAUDE.md`;
- membro `private` de classe sem uso (nem o TypeScript sem `noUnusedLocals` nem o knip acusam);
- dependência em `optionalDependencies`/`peerDependencies` usada só como binário num script do
  `package.json` conta como sem uso (não há caso hoje);
- parâmetro chamado `process` usado como `process.env` dentro da função não é G5 (está sombreado); só a
  chamada que passa o `process` real é;
- G13 não confere caminhos de comandos arbitrários em blocos de código (`cat x`, `git checkout x`), só os de
  `npm`, `npx`, `tsx`, `vitest`, `node`, `bash`, `sh` e `cd`.
