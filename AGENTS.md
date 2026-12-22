# AGENTS.md (provisório)

Balcão: central de chamados. `api/` (Express + Prisma + Postgres) com o worker de triagem
(`api/src/jobs/triage-worker.ts`), `web/` (React + Vite), `blackbox/` (caixa-preta). Responda em português.

## Estrutura real

- `api/src/`: `main.ts`, `composition.ts` (monta os serviços), `config/`, `domain/` (erros de
  negócio em `domain/errors.ts`), `http/` (app, rotas, middlewares, `http/errors.ts` traduz para
  HTTP), `services/`, `repositories/`, `integrations/ai-client.ts` (IA real e fake), `jobs/`.
- Testes unitários ao lado do código: `api/src/**/*.test.ts` (sem banco, `cd api && npm test`).
- `api/test/integration/`: testes que exigem banco (fora de qualquer critério).
- `web/src/`: `main.tsx`, `config/`, `domain/`, `api/`, `pages/`, `components/`, `utils/`.

## Subir e derrubar (cada clone ou worktree é uma cópia isolada)

- `npm run up`: instala com `npm ci` (só se o lockfile mudou), sobe o Postgres da cópia, migra,
  roda a seed (idempotente) e sobe API, worker e front. Pode rodar de novo sem derrubar. No fim
  imprime as URLs, o banco, a pasta de anexos e os logs (`.run/logs/`). Use a URL impressa.
- `npm run status` mostra isso de novo; `npm run down` derruba só esta cópia
  (`npm run down -- --clean` apaga também o banco e `.run/`).
- Instale só com `npm run up` (`npm ci`). Mudar dependência: `npm uninstall x` na pasta e depois
  `node scripts/lockfile.mjs preservar api` (ou `web`); o hook recusa lock com metadado reescrito.

## Gates (rode antes de dizer que terminou)

- `npm run gates`: G1 a G13 sem parar na primeira falha; termina com `G<n> <arquivo>` por violação
  (código ≠ 0 se houver). Só algumas: `npm run gates -- --only G1,G2`. Detalhe: `docs/gates.md`.
- O hook `.githooks/pre-commit` roda todos os gates e bloqueia o commit (sem `--no-verify`); exige
  que tudo o que os gates leem (`api/`, `web/`, configs, este arquivo) esteja no commit.
- Testar os próprios gates (exige `git status` limpo): `bash kit-gates/verificar.sh . "npm run gates"`
  (G1 a G10), `bash harness/verificar.sh . "npm run gates"` (regras próprias, `harness/violacoes/`) e
  `bash harness/variacoes/verificar.sh . "npm run gates"` (outras formas de G1 a G13, `harness/variacoes/`).
  Mexeu em `eslint.config.mjs`, `.dependency-cruiser.cjs`, `knip.json` ou `scripts/gates/`? Rode os três:
  cada um só vale com a linha de base verde e termina com todas as violações `barrada`.

## Contrato que não pode mudar

- A API HTTP (rotas, corpos, status, códigos de erro). Prova: caixa-preta 51/51 com a API e o
  worker no ar: `cd blackbox && npm ci && API_URL=<URL da API impressa> npm test`.
- As contas da seed (ver `README.md`), a IA em modo fake por padrão, o worker como processo separado.
- Pastas e entradas fixas: `api/src/{main.ts,config,domain,http,services,repositories,integrations}`,
  `api/src/jobs/triage-worker.ts`, `web/src/main.tsx`. Não renomeie nem mova.

## Regras (o código de hoje ainda viola várias; não piore)

- Nunca suprima erro: nada de `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`,
  nem `any` para "destravar".
- Nunca mate processo por porta (`kill -9`): pode ser de outra cópia.
- Camadas-alvo: `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/`;
  `api/src/services/` não importa `express`, `multer` nem `api/src/http/` (nem só tipo); `process.env`
  só em `api/src/config/`, `import.meta.env` só em `web/src/config/`; `openai` só em `api/src/integrations/`;
  `web/` não importa nada de `api/`; sem import circular; sem arquivo, export ou dependência sem uso.
- Regras próprias: endereço fixo (`localhost`, porta, pasta sob /tmp) só em `api/src/config/` e
  `web/src/config/` (G11); `PrismaClient` como valor só em `api/src/repositories/prisma.ts` (G12);
  doc de agente só cita caminho e comando que existem (G13).

## Onde está o detalhe

`README.md` (humanos), `ENUNCIADO.md` (o desafio e as invariantes G1 a G10) e `docs/gates.md`.
