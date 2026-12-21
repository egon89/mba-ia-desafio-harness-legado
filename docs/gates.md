# Gates do Balcão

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

## Regras e ferramentas

| Regra | O que barra | Ferramenta (configuração) | Como a linha `G<n> <arquivo>` é gerada |
|---|---|---|---|
| G1 | Erro de tipo em `api/` e `web/` | `tsc --noEmit -p <raiz>/api/tsconfig.json` e `-p <raiz>/web/tsconfig.json` (caminho absoluto, para cada um usar os próprios `types`, como `vite/client`) | Linhas `arquivo(l,c): error TSxxxx` da saída do `tsc` |
| G2 | Lint com erro **ou aviso** em `api/` e `web/`: variável/import sem uso, `any` explícito, `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`, comentário `eslint-disable` | ESLint flat + typescript-eslint (`eslint.config.mjs`), `--max-warnings=0`, `noInlineConfig` | `filePath` de cada mensagem do `--format json` |
| G3 | Teste unitário falhando (ou que não compila) em `api/src/**/*.test.ts` | vitest de `api/` (`api/vitest.config.mts`) | Arquivos com `status != passed` no `--reporter=json` |
| G4 | `api/src/http/` importando `@prisma/client` ou `api/src/repositories/` | dependency-cruiser (`.dependency-cruiser.cjs`) | `from` de cada violação; o nome da regra começa pelo ID |
| G5 | `process.env` fora de `api/src/config/`; `import.meta.env` fora de `web/src/config/` | varredor próprio na AST do TypeScript (`scripts/gates/varredor.mjs`) | Arquivo do nó que acessa `env` |
| G6 | `api/src/services/` importando `express`, `multer` (e os tipos deles: `@types/express`, `express-serve-static-core`) ou `api/src/http/`, inclusive só tipo | dependency-cruiser com `tsPreCompilationDeps: true` + varredor (tipo global `Express.Multer.File` sem import, `import('express')` como tipo) | `from` da violação / arquivo do nó |
| G7 | `openai` (ou `openai/...`) importado fora de `api/src/integrations/`, em qualquer lugar de `api/` (`src`, `prisma`, `test`, configs) e de `web/` | dependency-cruiser | `from` da violação |
| G8 | Qualquer arquivo de `web/` (`src` e configs como `vite.config.ts`) importando arquivo de `api/`, inclusive só tipo | dependency-cruiser + varredor (todo import relativo de `web/` que aponta para `api/`, mesmo sem resolver) | `from` da violação / arquivo do nó |
| G9 | Import circular em `api/src/` ou `web/src/` (ciclos só de tipo contam) | dependency-cruiser `circular: true` | Uma linha para cada arquivo do ciclo |
| G10 | Arquivo sem uso, export sem uso (inclusive tipo), dependência declarada sem uso em `api/` e `web/` | knip (`knip.json`, workspaces `api` e `web`, `--no-gitignore`) | `files` → arquivo; `exports/types` → arquivo; `dependencies/devDependencies` → `package.json` + nome |
| G11 | Endereço fixo fora de `api/src/config/` e `web/src/config/` | varredor próprio (AST) | Arquivo do literal |
| G12 | `new PrismaClient` fora de `api/src/repositories/prisma.ts` | varredor próprio (AST) | Arquivo do `new` |
| G13 | `AGENTS.md`/`CLAUDE.md` (raiz, `api/**`, `web/**`) citando caminho (no contexto em que é citado) ou comando inexistente; `AGENTS.md` da raiz com mais de 60 linhas | `scripts/gates/agents-md.mjs` | Doc + trecho citado |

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
- Mexeu em qualquer configuração de gate? Rode `bash kit-gates/verificar.sh . "npm run gates"` e
  `bash harness/verificar.sh . "npm run gates"` de novo.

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
`require('process')`) só pode ser usado para ler um membro da lista segura: `exit`, `exitCode`, `on`,
`once`, `off`, `addListener`, `removeListener`, `emitWarning`, `argv`, `execArgv`, `execPath`, `cwd`,
`platform`, `arch`, `version`, `versions`, `pid`, `ppid`, `title`, `stdin`, `stdout`, `stderr`,
`nextTick`, `hrtime`, `memoryUsage`, `uptime`, `kill` (também desestruturados:
`const { exit } = process`), ou em `typeof process`. Todo o resto é G5:

- `process` como valor: `Reflect.get(process, 'env')`, `Object.entries(process)`, `{ ...process }`,
  `{ process }`, `f(process)`, `return process`, `export default process`;
- acesso dinâmico (`process[nome]`) ou membro fora da lista (`process.report`, que inclui o ambiente);
- resto ou chave dinâmica na desestruturação (`const { ...r } = process`);
- apelido exportado (`export const p = process`). Apelido local (`const p = process`) é permitido,
  porque os usos de `p` no arquivo são conferidos como os de `process`.

Limites conhecidos: a conferência é pelo nome, então um parâmetro chamado `process` usado como valor
também conta (renomeie); `Reflect.get(globalThis, 'process')` com o nome montado em tempo de execução
não é visto. No código legado só há `process.env` direto, então a regra nova não mudou nenhuma linha.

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

**Exemplos de violação:** `harness/violacoes/G11-a-url-fixa-na-api/`, `G11-b-pasta-tmp-no-worker/`,
`G11-c-api-fixa-no-front/`.

### G12: `new PrismaClient` só em `api/src/repositories/prisma.ts`

**Motivação.** O worker de triagem criava um segundo `PrismaClient` (`api/src/jobs/triage-worker.ts`),
com a própria leitura de `DATABASE_URL`, fora da camada de repositórios: dois pools de conexão, duas
configurações de banco que podem divergir entre cópias, e um caminho para o banco que G4 não enxerga
(G4 só olha `http/`). Um único cliente em `repositories/prisma.ts` mantém o banco atrás dos
repositórios. Pega também apelidos (`import { PrismaClient as C }`, `new P.PrismaClient()`) e
subclasses (`class Banco extends PrismaClient`).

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
- o `AGENTS.md` da raiz tem no máximo 60 linhas (limite do enunciado, mesma conta do `wc -l`):
  `G13 AGENTS.md mais de 60 linhas (61)`.

**Por que o contexto.** A versão anterior aceitava o caminho se existisse a partir da pasta do doc, da
raiz, de `api/src/` **ou** de `web/src/`. Depois de `api/src/utils/` ser apagado, o `AGENTS.md`
continuou listando `utils/` no item de `api/src/` e o G13 passou, porque achou `web/src/utils/`
(incidente 11). Agora cada caminho tem uma base só. Pela mesma regra, o item de camadas do `AGENTS.md`
passou a escrever `api/src/http/`, `api/src/services/` e `api/src/repositories/` por inteiro (antes,
`http/` solto só passava por causa das bases alternativas). O limite de 60 linhas veio do incidente 12:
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
```

## Linha de base vermelha e os kits

`kit-gates/verificar.sh` e `harness/verificar.sh` primeiro rodam os gates no repositório limpo (a
linha de base) e só depois plantam cada violação. Enquanto o código legado não estiver corrigido
(etapa 4), a linha de base tem violações e os kits terminam com "a linha de base falhou, entao o
resultado nao vale", mesmo que todas as violações apareçam como `barrada`. Nesse período, o que
importa é cada violação plantada sair `barrada`; o "resultado vale" só aparece com a base verde.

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
`harness/variacoes/` guarda 65 violações escritas por nós, no mesmo formato do kit (`violacoes/<caso>/`
com `manifesto` e arquivos `.modelo`), cada uma com um nome de arquivo novo dentro das pastas que já
existem. `harness/variacoes/verificar.sh` é um link para `kit-gates/verificar.sh`. Com `git status` limpo:

```bash
bash harness/variacoes/verificar.sh . "npm run gates"       # todas (≈2 a 3 min)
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

A primeira rodada achou uma lacuna real no G11 (`const apiPort = valor || 4000` passava), corrigida no
varredor. Para acrescentar uma variação: crie `harness/variacoes/violacoes/<Gn-letra-nome>/manifesto`
(`regra=`, `cita=` com o caminho que deve aparecer na linha `G<n> <arquivo>`, e `dependencia=<pasta> <pacote>
<versão>` se for dependência) e os arquivos em `arquivos/<caminho no repositório>.modelo`.
