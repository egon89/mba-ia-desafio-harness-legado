# AGENTS.md

Balcão: central de chamados. `api/` (Express + Prisma + Postgres) e o worker de triagem (processo à parte,
`api/src/jobs/triage-worker.ts`), `web/` (React + Vite), `blackbox/` (caixa-preta). Responda em português.

## Estrutura

- `api/src/`: `main.ts`, `composition.ts` (liga serviços a repositórios), `config/` (único lugar
  que lê o ambiente), `domain/` (erros de negócio em `domain/errors.ts`), `http/` (rotas como
  fábricas que recebem serviços; `http/errors.ts` traduz erro de domínio em HTTP), `services/`,
  `repositories/` (o único `PrismaClient` em `repositories/prisma.ts`), `integrations/`, `jobs/`.
- `web/src/`: `main.tsx`, `config/` (só ele lê o ambiente), `domain/`, `api/`, `pages/`, `components/`, `utils/`.
- Testes unitários ao lado do código, `api/src/**/*.test.ts`, sem banco nem servidor (rota: req/res
  falsos, como em `api/src/http/errors.test.ts`): `cd api && npm test`.

## Subir, ver e derrubar (cada clone ou worktree é uma cópia isolada)

- `npm run up`: `npm ci` (se o lock mudou), Postgres da cópia, migrations, seed idempotente, API,
  worker e front; roda de novo sem derrubar. Imprime URLs (a porta muda por cópia: use a impressa),
  banco, pasta de anexos e logs (`.run/logs/`).
- `npm run status` mostra de novo; `npm run down` derruba só esta cópia; `npm run down -- --clean`
  apaga também o banco e `.run/`. `api/.env` e `web/.env.local` são gerados pelo `up` (que só preserva
  `AI_MODE`/`OPENAI_API_KEY`). Nunca mate processo por porta (pode ser de outra cópia).
- Caixa-preta (a API e o worker no ar): `cd blackbox && npm ci && API_URL=<URL da API> npm test`,
  trocando `<URL da API>` pela linha `API` do `npm run status` (ex.: `http://localhost:4000`). 51/51.

## Gates (rode antes de dizer que terminou)

- `npm run gates`: G1 a G13 sem parar na primeira falha; no fim, uma linha `G<n> <arquivo>` por violação
  e saída ≠ 0. Só algumas: `npm run gates -- --only G1,G2`.
- O hook `.githooks/pre-commit` (ativado pelo `up`) roda todos e bloqueia o commit. Nunca
  `--no-verify`. Ele exige no commit tudo o que os gates leem (`api/`, `web/`, configs, este arquivo).
- Mexeu em `eslint.config.mjs`, `.dependency-cruiser.cjs`, `knip.json` ou `scripts/gates/`? Com o
  `git status` limpo, rode os três kits (cada um sai 0 só se tudo sair `barrada`):
  `bash kit-gates/verificar.sh . "npm run gates"` (G1 a G10),
  `bash harness/verificar.sh . "npm run gates"` (G11 a G13, `harness/violacoes/`) e
  `bash harness/variacoes/verificar.sh . "npm run gates"` (outras formas, `harness/variacoes/`).

## Regras (todas verdes hoje; os gates barram o desvio)

- Nunca suprima: nada de `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `any`,
  nem tag `@public` para calar o G10. Não exclua arquivo de nenhuma ferramenta. Corrija a causa.
- Camadas: `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` (G4);
  `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, nem só tipo (G6);
  `process.env` só em `api/src/config/` e `import.meta.env` só em `web/src/config/` (G5); `openai`
  só em `api/src/integrations/` (G7); `web/` não importa nada de `api/`, nem tipo (G8).
- Tipos e lint limpos (G1, G2); testes passam, sem `.only`/`.skip` (G3); sem ciclo (G9); nada sem uso (G10).
- Endereço fixo (`localhost`, porta, pasta temporária) só em `api/src/config/` e `web/src/config/`
  (G11); `PrismaClient` como valor só em `api/src/repositories/prisma.ts` (G12); doc de agente só
  cita caminho e comando que existem e este arquivo tem até 60 linhas (G13).
- Dependência: instale só via `npm run up` (`npm ci`). Tirar/pôr pacote: `npm uninstall x` ou `npm install x`
  na pasta, depois `node scripts/lockfile.mjs preservar api` (ou `web`); o hook recusa lock reescrito.
- Não mude o que a API HTTP já tem (rotas, corpos, status, erros; rota nova pode), as contas da seed
  (`README.md`) nem a IA fake por padrão. Não renomeie nem mova `api/src/jobs/triage-worker.ts`,
  `web/src/main.tsx`, `api/src/{main.ts,config,domain,http,services,repositories,integrations}`.

## Onde está o detalhe

`README.md` (humanos: como rodar, contas, gates, decisões), `docs/gates.md` (cada regra, ferramenta,
configuração, hook, limitações) e `docs/incidentes.md` (erros de agentes e o que o harness mudou).
