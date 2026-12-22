# Balcão

Central de chamados. Clientes abrem chamados, uma IA faz a triagem (categoria e prioridade) em segundo
plano, atendentes assumem, respondem e resolvem, e o admin acompanha as estatísticas.

- `api/`: API em Express + Prisma + Postgres e o worker de triagem (processo separado).
- `web/`: front em React + Vite.
- `blackbox/`: suíte caixa-preta da API (o contrato que não pode mudar).
- `scripts/`, `.githooks/`, `harness/`, `kit-gates/`: o harness (ambiente, gates, hook e os kits que
  testam os gates).

Agentes de código entram por [`AGENTS.md`](AGENTS.md) (o `CLAUDE.md` só aponta para ele). Este README é
para pessoas.

Sumário: [Como rodar](#como-rodar) · [Contas da seed](#contas-da-seed) · [Gates](#gates) ·
[Decisões](#decisões) · [Registro de incidentes](#registro-de-incidentes)

## Como rodar

### Pré-requisitos

- Linux ou macOS (no Windows, WSL).
- Node.js 22 ou superior, com o npm que vem com ele (testado com Node 24.14 e npm 11.9).
- Docker com o Compose v2 (`docker compose`; testado com Docker 29.10 e Compose v5.8), com o daemon no ar.
- Git.

Não é preciso deixar nenhuma porta livre nem criar `.env`: cada cópia escolhe portas livres e gera a
própria configuração.

### Subir, ver, derrubar

Na raiz do repositório, num clone limpo:

```bash
npm run up       # sobe tudo desta cópia; pode rodar de novo sem derrubar
npm run status   # mostra de novo os endereços e o que está no ar
npm run down     # derruba só o que a subida desta cópia iniciou
npm run down -- --clean   # derruba e apaga também o banco desta cópia e a pasta .run/
npm run gates    # roda as verificações G1 a G13 (ver "Gates")
```

`npm run up` faz, sem nenhum outro passo:

1. confere Node e Docker;
2. ativa o hook do Git (`git config core.hooksPath .githooks`);
3. instala as dependências da raiz, de `api/` e de `web/` com `npm ci` (só quando o `package-lock.json`
   mudou desde a última instalação desta cópia);
4. escolhe portas livres para o Postgres, a API e o front (reaproveita as da subida anterior se
   continuam livres) e grava `api/.env` e `web/.env.local`;
5. sobe o Postgres desta cópia num container próprio, roda `prisma generate`, as migrations e a seed
   (idempotente: rodar de novo não duplica nada e as contas continuam entrando);
6. sobe a API, o worker e o front em segundo plano, espera os três responderem e imprime o resumo.

Rodar `npm run up` com a cópia no ar reinicia os processos dela, sem perder o banco. A IA fica em modo
fake por padrão (classifica por palavras-chave, sem chave nenhuma); para usar a OpenAI, ponha
`AI_MODE=openai` e `OPENAI_API_KEY` em `api/.env` (o `up` preserva esses valores).

### O que a subida informa

Exemplo real (só o caminho da cópia foi trocado por `/home/voce/balcao`; o id e o banco vêm do caminho real):

```
→ conferindo Node e Docker
→ npm ci em raiz/
→ npm ci em api/
→ npm ci em web/
→ Postgres da cópia (projeto balcao-b292fa23, porta 5432)
→ prisma generate, migrate deploy e seed
→ subindo api
→ subindo worker
→ subindo web
→ esperando API, worker e front responderem

Balcão no ar (esta cópia).

  Cópia        b292fa23  (/home/voce/balcao)
  API          http://localhost:4000   [pid 84401]
  Worker       triagem em segundo plano   [pid 84409]
  Front        http://localhost:5173   [pid 84416]
  Banco        balcao_b292fa23 em 127.0.0.1:5432 (container do projeto compose balcao-b292fa23)
  Anexos       /home/voce/balcao/.run/uploads
  Logs         /home/voce/balcao/.run/logs/{api,worker,web,up}.log
  IA           modo fake
  Contas       admin@balcao.dev / Admin@123 · agente@balcao.dev / Agente@123 · cliente@balcao.dev / Cliente@123
  Derrubar     npm run down   (npm run down -- --clean apaga também o banco e .run/)
```

- **API**: URL base da API (saúde em `<API>/api/health`).
- **Front**: abra no navegador; ele já fala com a API desta cópia.
- **Banco**: nome da base, porta do Postgres publicada em `127.0.0.1` e o projeto compose do container.
- **Anexos**: pasta onde a API grava os anexos desta cópia.
- **Logs**: um arquivo por processo e o `up.log` com a saída do `npm ci`, das migrations e da seed. Se
  algo falhar, o `up` mostra o fim do log que interessa.

As portas acima são as da primeira cópia. Outra cópia recebe outras (4001, 5174, 5433...): use sempre os
endereços impressos.

### Várias cópias ao mesmo tempo

Cada clone ou worktree é uma cópia independente, com portas, banco, pasta de anexos e worker próprios:

```bash
git worktree add ../balcao-b
cd ../balcao-b
npm run up       # outras portas, outro banco, outra pasta de anexos
npm run down     # derruba só esta; a primeira continua no ar
```

Duas cópias podem rodar `npm run up` ao mesmo tempo: uma trava entre cópias serializa a escolha das
portas (ver [Decisões](#decisões)).

### Testes

- **Unitários da API** (`api/src/**/*.test.ts`, sem banco): `cd api && npm test`. Também rodam no G3.
- **Caixa-preta** (precisa da API e do worker no ar), com a URL da API impressa pelo `up`:

  ```bash
  cd blackbox && npm ci && API_URL=http://localhost:4000 npm test   # 51 testes
  ```

- **Integração** (`api/test/integration/`, `cd api && npm run test:integration`): continuam como
  vieram. O `up` grava `DATABASE_URL_TEST` em `api/.env` apontando para uma base `balcao_test` no
  Postgres da cópia, mas não cria nem migra essa base; eles não fazem parte do `up` nem dos gates.

## Contas da seed

| Papel | Nome | E-mail | Senha |
|---|---|---|---|
| admin | Admin | `admin@balcao.dev` | `Admin@123` |
| atendente (`agent`) | Ana Atendente | `agente@balcao.dev` | `Agente@123` |
| cliente (`customer`) | Carlos Cliente | `cliente@balcao.dev` | `Cliente@123` |

A seed (`api/prisma/seed.ts`) grava as contas por `upsert` e cria três chamados de exemplo do cliente
só se ainda não existirem.

## Gates

`npm run gates` (`scripts/gates.mjs`) roda todas as verificações em paralelo, **sem parar na primeira
falha**, mostra o detalhe de cada ferramenta e termina com a lista de violações, uma por linha, com o ID
da regra e o arquivo (para dependência sem uso, também o nome da dependência; para o G13, o trecho
citado):

```
== knip api/ web/ [G10]: 1 problema(s)
   [G10] api/src/services/link-do-chamado.ts: arquivo sem uso
== varredor (AST) api/src web/src (G8: web/ inteiro) [G3,G4,G5,G6,G8,G10,G11,G12]: 1 problema(s)
   [G11] api/src/services/link-do-chamado.ts: 2 endereço fixo (localhost): "http://localhost:5173/tickets/SUB"
== AGENTS.md e CLAUDE.md [G13]: ok

Violações (2) em 2.3s:
G10 api/src/services/link-do-chamado.ts
G11 api/src/services/link-do-chamado.ts
```

Sai com código 0 só se a lista estiver vazia (`Gates OK (G1,...,G13)`); qualquer violação dá código 1.
Ferramenta que não roda (crash, configuração inválida, dependência não instalada) vira
`G<n> <alvo> FALHA-AO-RODAR` e também reprova. `npm run gates -- --only G1,G2` roda só as regras pedidas.
As ferramentas ficam nas `devDependencies` do `package.json` da raiz e são instaladas pelo `npm run up`.

### Regras

| Regra | O que barra | Ferramenta | Onde está configurada |
|---|---|---|---|
| G1 | Erro de tipo em `api/` e `web/` (inclusive `.d.ts` próprios e configs de ferramenta; arquivo de `src/` fora da compilação; tsconfig sem `strict`) | `tsc --noEmit` + checagem própria | `api/tsconfig.json`, `web/tsconfig.json`, `scripts/gates/programa-ts.mjs` |
| G2 | Lint com erro ou aviso: variável/import sem uso, `any` explícito, `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`, comentário `eslint-disable` | ESLint + typescript-eslint, `--max-warnings=0`, `noInlineConfig` | `eslint.config.mjs` |
| G3 | Teste unitário da API falhando, pulado, com `.only`/`.skip`/`.todo`/`.fails`, ou fora da execução | vitest de `api/` + varredor | `api/vitest.config.mts`, `scripts/gates/varredor.mjs` |
| G4 | `api/src/http/` importando `@prisma/client` ou `api/src/repositories/` | dependency-cruiser + varredor | `.dependency-cruiser.cjs` |
| G5 | `process.env` fora de `api/src/config/`; `import.meta.env` fora de `web/src/config/` (e as formas indiretas) | varredor próprio na AST do TypeScript | `scripts/gates/varredor.mjs` |
| G6 | `api/src/services/` importando `express`, `multer` ou `api/src/http/`, inclusive só tipo | dependency-cruiser (`tsPreCompilationDeps: true`) + varredor | `.dependency-cruiser.cjs` |
| G7 | `openai` importado fora de `api/src/integrations/` | dependency-cruiser | `.dependency-cruiser.cjs` |
| G8 | `web/` importando arquivo de `api/`, inclusive só tipo | dependency-cruiser + varredor | `.dependency-cruiser.cjs` |
| G9 | Import circular em `api/src/` ou `web/src/` (inclusive ciclo só de tipo) | dependency-cruiser | `.dependency-cruiser.cjs` |
| G10 | Arquivo, export (inclusive tipo) ou dependência declarada sem uso em `api/` e `web/`; tag `@public`/`@beta`/`@alias`/`@internal` | knip + checagem própria + varredor | `knip.json`, `scripts/gates/dependencias.mjs` |
| G11 | Endereço fixo (`localhost`, `127.x`, `esquema://host:porta`, `/tmp/...`, porta fixa, `os.tmpdir()`) fora de `api/src/config/` e `web/src/config/` | varredor próprio (regra nossa) | `scripts/gates/varredor.mjs` |
| G12 | `PrismaClient` usado como valor (`new`, `extends`, reexport...) fora de `api/src/repositories/prisma.ts` | varredor próprio (regra nossa) | `scripts/gates/varredor.mjs` |
| G13 | `AGENTS.md`/`CLAUDE.md` (raiz, `api/`, `web/`) citando caminho ou comando que não existe; `AGENTS.md` da raiz com mais de 60 linhas | checagem própria (regra nossa) | `scripts/gates/agents-md.mjs` |

Nenhuma configuração exclui arquivo de `api/src` ou `web/src`, e não há comentário de supressão no
código; as únicas exceções são as que definem a regra (`config/` em G5 e G11,
`repositories/prisma.ts` em G12). O detalhe de cada regra, as formas reconhecidas, as armadilhas de
configuração e as **limitações conhecidas** estão em [`docs/gates.md`](docs/gates.md).

### Hook de pre-commit

`.githooks/pre-commit` roda **todos** os gates, G1 (tipo) e G2 (lint) incluídos, na lista explícita do
próprio hook, e bloqueia o commit se algum falhar. Fica ativo depois do `npm run up` (que grava
`core.hooksPath`), sem passo extra. Ele também recusa o commit quando:

- algum arquivo que os gates leem (`api/`, `web/`, configurações dos gates, `scripts/gates*`,
  `package.json`/`package-lock.json` da raiz, `AGENTS.md`/`CLAUDE.md`, `.githooks/`) está modificado ou novo e
  fora do commit, porque os gates leem a árvore de trabalho;
- há arquivo ignorado pelo Git em `harness/`, `api/src/` ou `web/src/`;
- um `package-lock.json` do commit tem metadado reescrito pelo npm em pacote que não mudou de versão
  (para mudar dependência: `npm uninstall x` ou `npm install x` na pasta e depois
  `node scripts/lockfile.mjs preservar api`, ou `web`).

Sem as dependências instaladas ele bloqueia pedindo `npm run up`, nunca passa calado.

### Os três kits que testam os gates

Cada kit planta violações uma de cada vez em arquivos novos, roda `npm run gates`, confere a linha
`G<n> <arquivo>` na lista final e desfaz tudo. Exigem `git status` limpo e saem 0 só se a linha de base
(gates sem violação) passar e todas as violações saírem `barrada`:

```bash
bash kit-gates/verificar.sh . "npm run gates"            # kit do enunciado, G1 a G10
bash harness/verificar.sh . "npm run gates"              # exemplos das regras próprias G11 a G13
bash harness/variacoes/verificar.sh . "npm run gates"    # 99 variações nossas de G1 a G13 (≈4 a 5 min)
bash harness/verificar.sh . "npm run gates" G12          # só uma regra
```

`harness/verificar.sh` e `harness/variacoes/verificar.sh` são links para `kit-gates/verificar.sh`, que
lê a pasta `violacoes/` ao lado de si.

### Regras próprias: motivação e exemplos de violação

Os exemplos ficam em `harness/violacoes/`, no formato do `kit-gates/`: um `manifesto` (`regra=`,
`cita=`) e o arquivo da violação em `arquivos/<caminho no repositório>.modelo`. Para aplicar todos de
uma vez e ver cada um barrado:

```bash
bash harness/verificar.sh . "npm run gates"
```

Para aplicar um exemplo à mão (com `git status` limpo): copie o `.modelo` para o caminho que ele
indica, sem o `.modelo`, rode `npm run gates`, veja a linha da regra e desfaça apagando o arquivo.

**G11: nenhum endereço fixo fora de `config/`.** A pista "o Balcão acha que é a única cópia no mundo"
era literal: CORS fixo em `http://localhost:5173`, porta `4000` na API, `http://localhost:4000` como
fallback em três arquivos do front e, o pior, anexos gravados em `/tmp/balcao/uploads`, a mesma pasta
para todas as cópias, sem nenhum erro. Tudo isso foi para `api/src/config/server.ts` e
`web/src/config/env.ts`, alimentados pelo `npm run up`. O G11 impede que alguém volte a escrever endereço
no meio do código.

```bash
cp harness/violacoes/G11-a-url-fixa-na-api/arquivos/api/src/services/link-do-chamado.ts.modelo api/src/services/link-do-chamado.ts
npm run gates        # sai 1; a lista tem "G11 api/src/services/link-do-chamado.ts" (e G10: arquivo sem uso)
rm api/src/services/link-do-chamado.ts
```

Outros exemplos: `G11-b-pasta-tmp-no-worker` (`/tmp/...` no worker) e `G11-c-api-fixa-no-front`
(`` `http://${host}:4000/...` `` em template, no front).

**G12: `PrismaClient` só em `api/src/repositories/prisma.ts`.** O worker criava um segundo
`PrismaClient` com a própria leitura de `DATABASE_URL`, fora dos repositórios: dois pools de conexão,
duas configurações de banco que podem divergir entre cópias, e um caminho para o banco que o G4 não vê
(o G4 só olha `http/`). Com um cliente só, o banco fica atrás da camada de repositórios.

```bash
cp harness/violacoes/G12-prisma-client-fora-do-repositorio/arquivos/api/src/jobs/limpeza-noturna.ts.modelo api/src/jobs/limpeza-noturna.ts
npm run gates        # sai 1; a lista tem "G12 api/src/jobs/limpeza-noturna.ts" (e G10)
rm api/src/jobs/limpeza-noturna.ts
```

**G13: documentação para agentes não cita caminho nem comando que não existe.** O `CLAUDE.md` original
mandava rodar `npm run migrate` (não existe), citava `api/src/controllers/`, `api/tests/` e
`web/src/store/` (não existem) e proibia testes em `src/` (o padrão é `api/src/**/*.test.ts`): cada
agente que o lia começava errado. O G13 confere cada caminho, comando, link e `@arquivo` dos
`AGENTS.md`/`CLAUDE.md`, e o limite de 60 linhas do `AGENTS.md` da raiz.

```bash
cp harness/violacoes/G13-doc-de-agente-mente/arquivos/web/AGENTS.md.modelo web/AGENTS.md
npm run gates        # sai 1; a lista tem "G13 web/AGENTS.md npm run lint" e "G13 web/AGENTS.md web/src/store/"
rm web/AGENTS.md
```

Outros exemplos: `G13-b-pasta-curta-fora-do-contexto` e `G13-c-caminho-curto-sem-base`. Os casos que
exigem editar o `AGENTS.md` da raiz (mais de 60 linhas, comando inexistente) estão em `docs/gates.md`.

## Decisões

### Como as cópias foram isoladas

O Balcão achava que era a única cópia no mundo: Postgres na 5432 com o mesmo banco `balcao`, API na
4000, front na 5173 com `strictPort`, CORS e URL da API fixos, anexos em `/tmp/balcao/uploads` e uma seed
que quebrava na segunda vez. O ambiente (`scripts/ambiente.mjs`, commits `a02f93c`, `4b6c291`, `cdf404e`,
`d82e190`, `acc7f57`) resolve assim:

- **Identidade pelo caminho.** O id da cópia é o hash do caminho absoluto da raiz
  (`scripts/lib/copia.mjs`); duas worktrees têm caminhos diferentes, logo ids diferentes. Dele saem o
  projeto compose `balcao-<id>` e o banco `balcao_<id>`.
- **Um Postgres por cópia.** `docker compose -p balcao-<id>` dá container e volume próprios; a porta é
  publicada só em `127.0.0.1` e escolhida pelo `up` (`docker-compose.yml` lê `BALCAO_PG_PORT`).
- **Portas dinâmicas.** A partir de 5432/4000/5173, a primeira livre em IPv4 e IPv6 (pulando a 3000),
  salva em `.run/state.json` e reaproveitada na subida seguinte (`scripts/lib/portas.mjs`).
- **Trava entre cópias.** Testar a porta e fazer bind não é atômico, e duas subidas simultâneas
  disputavam a mesma porta (incidente 4). Uma trava TCP em `127.0.0.1` (`scripts/lib/trava.mjs`) serializa
  a escolha até os serviços responderem; se ainda assim um serviço falhar por porta ocupada, o `up` tenta
  outra porta, até 5 vezes.
- **Configuração por cópia, gerada.** `api/.env` (banco, porta, `WEB_ORIGIN` para o CORS,
  `UPLOAD_DIR`) e `web/.env.local` (`VITE_API_URL`) são escritos pelo `up`. O código lê tudo isso só em
  `api/src/config/` e `web/src/config/`; o `up` confere que o front servido traz a `VITE_API_URL` desta
  cópia.
- **Anexos e logs em `.run/`.** Anexos em `.run/uploads`, logs em `.run/logs/`, estado em
  `.run/state.json`, tudo dentro da cópia e ignorado pelo Git.
- **Processos por grupo.** API, worker e front sobem cada um no seu grupo de processos; o PID e a hora
  de início ficam em `.run/state.json`, e só se para um grupo que ainda é nosso
  (`scripts/lib/processos.mjs`). Nunca se mata processo por porta.
- **`down` só da cópia.** Para os três grupos desta cópia e o projeto compose dela; `--clean` apaga o
  volume e `.run/`. Outras cópias não são tocadas.
- **Seed idempotente.** Contas por `upsert`, chamados de exemplo só se não existirem (`cdf404e`); o
  `up` roda a seed toda vez.
- **Instalação reprodutível.** `npm ci` guiado pelo hash do lock (`scripts/deps.sh`), nunca
  `npm install`, que reescrevia o lockfile (incidente 1).

### Como as violações que já existiam foram corrigidas

Os gates foram escritos primeiro (etapa 3) e acenderam 49 violações no código legado. A correção foi
guiada pela lista dos gates, sem supressão e sem excluir arquivo, com a caixa-preta (51/51) e os testes
unitários como cinto de segurança, em duas frentes paralelas, cada uma na sua worktree:

- **API** (`9468877`, `e22ed8b`, `d001e68`):
  - **configuração única**: tudo que vinha de `process.env` espalhado (porta, CORS, anexos, JWT, IA,
    intervalo da triagem) foi para `api/src/config/` (`server.ts`, `auth.ts`, `ai.ts`, `triage.ts`);
  - **erros de domínio**: os serviços lançavam `HttpError` e conheciam o Express; agora lançam erros de
    `api/src/domain/errors.ts`, e `api/src/http/errors.ts` traduz cada um no mesmo status e código de
    antes (testado em `d001e68`);
  - **composição**: `api/src/composition.ts` liga serviços a repositórios e integrações, usada pela API
    e pelo worker;
  - **rotas como fábricas**: cada rota recebe os serviços de que precisa (`healthRoutes(healthService)`),
    em vez de importar repositórios ou o `prisma` direto; `stats` e `health` ganharam serviço e
    repositório próprios;
  - **IA atrás de `integrations/`**: a rota de sugestão importava `openai`; agora usa
    `SuggestionService` e o cliente de `api/src/integrations/ai-client.ts`;
  - **worker com o `PrismaClient` único**: o segundo cliente do worker sumiu; o worker usa
    `buildTriageService()` da composição (origem do G12);
  - **código morto**: `lodash`, que nenhum arquivo importava (`8682967`), e `utils/legacy-sla.ts`
    (`2c13692`).
- **Front** (`6332a64`, `35564e7`, `76f7ec3`, `f2acbf4`):
  - **config/env**: a URL da API vinha de `import.meta.env` e de `http://localhost:4000` em três
    arquivos; agora só de `web/src/config/env.ts` (`4b6c291`);
  - **tipos próprios**: a página de detalhe importava tipos de `api/src/domain/`; o front ganhou
    `web/src/domain/ticket.ts` (G8);
  - **sem `any`**: `catch (err: any)` virou `unknown` com um utilitário de mensagem;
  - **sem exports e dependências sem uso**: `ApiError`, `formatCurrency` e o `axios`, que o front não
    usava.

Comportamento conferido no fim de cada frente: caixa-preta 51/51 nas duas cópias e 142 requisições
comparadas entre a `main` e a branch da API sem nenhuma diferença de contrato.

### O que mudou na documentação para agentes

- **Antes:** o `CLAUDE.md` mandava rodar `npm run migrate` (não existe) e `npm install` antes de tudo
  (reescreve o lockfile), citava `api/src/controllers/`, `api/src/middlewares/`, `api/tests/` e
  `web/src/store/` (não existem), recomendava `any` e `kill -9` no processo da porta e proibia teste em
  `src/`. Cada agente que entrava aprendia errado.
- **Agora:** o `CLAUDE.md` é só `@AGENTS.md` (`c800a7f`), e o [`AGENTS.md`](AGENTS.md) é um índice de no
  máximo 60 linhas: estrutura real, subir/derrubar, gates e kits, regras de camada, dependências e onde
  está o detalhe (`README.md`, `docs/gates.md`, `docs/incidentes.md`). Ele foi reescrito a cada etapa
  (`7b07754`, `122bc3f`, `05ef676`, `dcd461d`) e fechado na etapa 7.
- **A verdade dos docs é mecânica:** o G13 (`781c26f`, `b623015`, `4f75b80`) reprova qualquer caminho
  ou comando citado que não exista, no contexto em que é citado, e o `AGENTS.md` com mais de 60 linhas.
  O hook roda o G13 em todo commit e exige que o `AGENTS.md` e o `CLAUDE.md` alterados estejam no commit.
- **Cada erro de agente vira mudança no harness**, registrada em `docs/incidentes.md`.

## Registro de incidentes

[`docs/incidentes.md`](docs/incidentes.md): erros reais dos agentes durante o trabalho, cada um com a
mudança no harness (gate, hook, script ou documento) que impede a repetição e o hash do commit.
