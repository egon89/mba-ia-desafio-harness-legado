# AGENTS.md (provisório)

Balcão: central de chamados. `api/` (Express + Prisma + Postgres) com o worker de triagem
(`api/src/jobs/triage-worker.ts`), `web/` (React + Vite), `blackbox/` (suíte caixa-preta da API).
Responda em português. Este arquivo está sendo reconstruído junto com o harness; o que está aqui
foi conferido e vale.

## Estrutura real

- `api/src/`: `main.ts`, `config/`, `domain/`, `http/` (app, rotas, middlewares, erros),
  `services/`, `repositories/`, `integrations/` (IA real e fake), `jobs/`, `utils/`.
- Testes unitários ao lado do código: `api/src/**/*.test.ts` (sem banco, `cd api && npm test`).
- `api/test/integration/`: testes que exigem banco (fora de qualquer critério).
- `web/src/`: `main.tsx`, `api/`, `pages/`, `components/`, `utils/`.

## Subir (provisório, até existir o comando único)

Siga o `README.md`, com uma troca: instale com `npm ci` (nunca `npm install`, que reescreve o
`package-lock.json`). Só funciona uma cópia por vez: portas 5432/4000/5173 e banco são fixos.

## Contrato que não pode mudar

- A API HTTP (rotas, corpos, status, códigos de erro). Prova: caixa-preta 51/51 com a API e o
  worker no ar: `cd blackbox && npm ci && API_URL=http://localhost:4000 npm test`.
- As contas da seed (ver `README.md`), a IA em modo fake por padrão, o worker como processo separado.
- Pastas e entradas fixas: `api/src/{main.ts,config,domain,http,services,repositories,integrations}`,
  `api/src/jobs/triage-worker.ts`, `web/src/main.tsx`. Não renomeie nem mova.

## Regras (o código de hoje ainda viola várias; não piore)

- Nunca suprima erro: nada de `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`,
  nem `any` para "destravar".
- Nunca mate processo por porta (`kill -9`): pode ser de outra cópia.
- Camadas-alvo: `http/` não importa `@prisma/client` nem `repositories/`; `services/` não importa
  `express`, `multer` nem `http/` (nem só tipo); `process.env` só em `api/src/config/`,
  `import.meta.env` só em `web/src/config/`; `openai` só em `api/src/integrations/`;
  `web/` não importa nada de `api/`.

## Onde está o detalhe

`README.md` (humanos) e `ENUNCIADO.md` (o desafio e as invariantes G1 a G10).
