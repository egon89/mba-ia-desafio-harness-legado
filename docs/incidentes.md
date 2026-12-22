# Registro de incidentes

Erros reais dos agentes que trabalharam no Balcão (Claude Code: orquestrador e subagentes
implementador, verificador independente, corretor e revisor adversarial, um por etapa) e a mudança no
harness que impede cada um de se repetir. Regra da casa: erro de agente sem mudança no harness
(script, gate, hook ou documento para agentes) não entra aqui. Confira cada commit com
`git show --stat <hash>`.

| # | Data | Incidente | Mudança no harness | Commit |
|---|---|---|---|---|
| 1 | 2026-12-21 | `npm install`/`npm uninstall` reescreveram o `package-lock.json` | `scripts/lockfile.mjs` + hook recusa metadado reescrito | `1b121dd` |
| 2 | 2026-12-21 | `up` aceitava o front de outra cópia como "desta cópia" | `up` exige a `VITE_API_URL` injetada | `d82e190` |
| 3 | 2026-12-21 | G11 não via porta fixa em template literal | varredor confere o template inteiro + exemplo versionado | `781c26f` |
| 4 | 2026-12-21 | Corrida de portas entre duas cópias subindo juntas | trava entre cópias + nova tentativa por porta ocupada | `acc7f57` |
| 5 | 2026-12-21 | G13 aprovou `utils/` que não existia mais em `api/src/` | G13 resolve o caminho no contexto citado | `b623015` |
| 6 | 2026-12-21 | `AGENTS.md` com 61 linhas sem nenhum gate acusar | G13 limita o `AGENTS.md` a 60 linhas | `b623015` |
| 7 | 2026-12-21 | `@public` em comentário calava o G10 (supressão invisível ao grep) | varredor proíbe `@public`/`@beta`/`@alias`/`@internal` | `4b68318` |
| 8 | 2026-12-21 | `api/eslint.config.js` vazio desligava o lint da API | `--config` explícito + sanidade das regras ativas | `4b68318` |
| 9 | 2026-12-21 | `.gitignore` com `dist` solto escondia casos do kit do Git | `.gitignore` ancorado + hook recusa arquivo ignorado | `ffc2414` |

---

## 1. `npm install` e `npm uninstall` reescreveram o lockfile

- **Data:** 2026-12-21 (correção no harness em 2026-12-22).
- **Agente:** orquestrador (etapa 0, seguindo o README antigo), implementador 4B (front) e
  implementador 4A (API), na etapa 4.
- **O que aconteceu:** na etapa 0, `npm install` em `api/` (como o README antigo mandava) reescreveu o
  `api/package-lock.json` (+37/−7, quase tudo `"peer": true`, npm 11.9). Daí em diante o `npm run up`
  passou a usar só `npm ci`, e o `AGENTS.md` proibia `npm install`. Mesmo assim, na etapa 4, para
  remover dependências sem uso (G10), o implementador do front rodou `npm uninstall axios`: além das 27
  entradas do axios, o npm tirou `"peer": true` de `react`, `react-dom`, `vite`, `@types/react` e
  `picomatch` (diff de 337 linhas para remover um pacote). O da API rodou `npm uninstall lodash`: 51
  linhas, com metadado novo em dezenas de pacotes que ninguém tocou. Os dois locks foram refeitos à mão
  a partir do original. A regra "nunca `npm install`" não dizia o que fazer quando é preciso mudar
  dependência, então o agente fez o óbvio.
- **Mudança no harness:** `scripts/lockfile.mjs`. `node scripts/lockfile.mjs preservar <pasta>`,
  rodado depois do `npm uninstall`/`npm install`, devolve ao conteúdo do `HEAD` toda entrada que
  continua na mesma versão; sobram no diff só as entradas do pacote. O `.githooks/pre-commit` roda
  `node scripts/lockfile.mjs conferir` e recusa o commit se um `package-lock.json` ainda tiver metadado
  reescrito em pacote que não mudou de versão. O `AGENTS.md` ganhou a regra de dependência com o
  comando; `docs/gates.md` traz o procedimento e a prova (lock idêntico ao dos commits `8682967` e
  `f2acbf4`, `npm ci` passando, nenhum falso positivo no histórico).
- **Commit:** `1b121dd` (antes: `a02f93c`, `up` com `npm ci` via `scripts/deps.sh`).

## 2. A checagem do front aceitava o front de outra cópia

- **Data:** 2026-12-21.
- **Agente:** implementador da etapa 2 (ambiente).
- **O que aconteceu:** a primeira versão do `npm run up` dava o front como "desta cópia" se a URL da
  API aparecesse no `/src/config/env.ts` servido pelo Vite. Só que esse módulo trazia o fallback
  `http://localhost:4000` no próprio código: a cópia na porta 4000 passava na checagem mesmo sem a
  `VITE_API_URL` injetada, ou falando com a API de outra cópia. Notado ao ver
  `http://localhost:4000 http://localhost:4001` no front da segunda cópia.
- **Mudança no harness:** `scripts/ambiente.mjs` passa a exigir o par
  `"VITE_API_URL": "<API desta cópia>"` injetado pelo Vite, não a URL solta.
- **Commit:** `d82e190`.

## 3. G11 não via porta fixa em template literal

- **Data:** 2026-12-21.
- **Agente:** implementador da etapa 3 (gates).
- **O que aconteceu:** a regra própria G11 (nenhum endereço fixo fora de `config/`) conferia cada pedaço
  do template literal separadamente: `` `http://${host}:4000/api/attachments/${id}` `` passava, porque
  nenhum pedaço sozinho parecia uma URL com porta. É justamente a forma que o front usava antes da etapa 2.
- **Mudança no harness:** `scripts/gates/varredor.mjs` confere o template inteiro, com cada `${...}`
  trocado por um marcador (`http://SUB:4000`). O exemplo versionado
  `harness/violacoes/G11-c-api-fixa-no-front/` usa essa forma (commit `2ccc01f`).
- **Commit:** `781c26f`. O erro foi pego antes do primeiro commit do varredor, então esse commit mostra o
  gate já nascendo com a correção (template conferido inteiro), não um diff de antes e depois.

## 4. Corrida de portas entre duas cópias

- **Data:** 2026-12-21.
- **Agente:** implementador 4A (API), com o implementador 4B subindo a cópia dele ao mesmo tempo.
- **O que aconteceu:** o `up` da cópia A escolheu a porta 4000 (livre no teste). Antes de a API de A
  fazer bind, o `up` da cópia B testou a mesma porta, também a achou livre e a ocupou. A API de A morreu
  com `EADDRINUSE`. Testar a porta e fazer bind não é atômico. O `up` percebeu (o health não respondeu)
  e falhou; um segundo `up` foi para a 4001.
- **Mudança no harness:** `scripts/lib/trava.mjs`, uma trava entre cópias (servidor TCP em
  `127.0.0.1:47999`, que o sistema solta sozinho se o processo morrer, então nunca fica trava órfã)
  mantida da escolha das portas até os serviços responderem. Além disso, `scripts/ambiente.mjs` tenta de
  novo, até 5 vezes, com outra porta quando o Postgres, a API ou o front falham por porta ocupada. Na
  prova, 8 de 8 subidas simultâneas funcionaram; no código antigo, 2 de 2 falharam. No mesmo commit:
  a primeira versão da trava tratava silêncio como "porta de outro programa" e seguia sem trava; agora
  silêncio conta como trava ocupada.
- **Commit:** `acc7f57`.

## 5. G13 aprovou um caminho que não existia mais

- **Data:** 2026-12-21.
- **Agente:** implementador 4A (API); achado pelo verificador independente da etapa 4.
- **O que aconteceu:** depois de o agente apagar `api/src/utils/legacy-sla.ts` (código morto, G10), o
  `AGENTS.md` continuou listando `utils/` como pasta de `api/src/`, e o G13 passou. Ele aceitava um
  caminho se existisse a partir da raiz, de `api/src/` **ou** de `web/src/`, e achou `web/src/utils/`.
  O doc mentia, e o gate que existe para impedir isso dava verde.
- **Mudança no harness:** `scripts/gates/agents-md.mjs` resolve cada caminho numa base só, a do
  contexto em que ele é citado (raiz, pasta do item `pasta/:` da lista, ou pasta do doc). Novos exemplos
  versionados: `harness/violacoes/G13-b-pasta-curta-fora-do-contexto/` e
  `harness/violacoes/G13-c-caminho-curto-sem-base/`.
- **Commit:** `b623015`.

## 6. `AGENTS.md` com 61 linhas

- **Data:** 2026-12-21 (e de novo em 2026-12-22).
- **Agente:** implementador da etapa 5 (hook).
- **O que aconteceu:** ao citar o hook no `AGENTS.md`, o agente deixou o arquivo com 61 linhas (o
  limite do enunciado é 60). Ele percebeu com `wc -l` antes do commit e enxugou, mas nada impedia a
  repetição: o G13 conferia caminhos e comandos, não o tamanho.
- **Mudança no harness:** o G13 acusa `G13 AGENTS.md mais de 60 linhas (N)`. **Repetiu e foi
  barrado:** na etapa 7, o implementador da documentação deixou o `AGENTS.md` com 61 e depois com 63
  linhas enquanto o reescrevia, e o `npm run gates` acusou nas duas vezes, antes de qualquer commit.
- **Commit:** `b623015`.

## 7. `@public` escondia export sem uso do G10

- **Data:** 2026-12-21.
- **Agente:** implementador da etapa 3 (gates); achado pelo revisor adversarial da etapa 6.
- **O que aconteceu:** um comentário JSDoc `/** @public */` (ou `@beta`, `@alias`) num export sem uso
  fazia o knip ignorar o export, e o G10 passava. Era uma supressão de verdade que o grep do avaliador
  (`eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck`) não encontra. O knip ignora essas tags
  sempre, sem opção para desligar.
- **Mudança no harness:** `scripts/gates/varredor.mjs` proíbe `@public`, `@beta`, `@alias` e
  `@internal` em qualquer comentário de `api/src` e `web/src` (`G10 <arquivo>`). Caso versionado em
  `harness/variacoes/violacoes/G10-i-tag-public-esconde-export/`. O `AGENTS.md` cita a tag entre as
  supressões proibidas.
- **Commit:** `4b68318`.

## 8. Um `eslint.config.js` vazio numa subpasta desligava o lint

- **Data:** 2026-12-21.
- **Agente:** implementador da etapa 3 (gates); achado pelo corretor da etapa 6.
- **O que aconteceu:** o ESLint 10 procura a configuração a partir da pasta de cada arquivo. Um
  `api/eslint.config.js` com `export default []` substituía a configuração da raiz para toda a API:
  nenhuma regra rodava e o G2 continuava verde.
- **Mudança no harness:** `scripts/gates.mjs` chama o ESLint com `--config eslint.config.mjs`
  explícito (e o knip e o vitest também com `--config`) e confere, com `--print-config`, que
  `no-explicit-any`, `no-unused-vars` e `ban-ts-comment` estão ativas como erro; senão,
  `G2 eslint.config.mjs FALHA-AO-RODAR`. Caso versionado em
  `harness/variacoes/violacoes/G02-k-config-eslint-na-subpasta/`.
- **Commit:** `4b68318`.

## 9. `.gitignore` com `dist` solto escondia casos do kit

- **Data:** 2026-12-21.
- **Agente:** implementador da etapa 6; achado pelo verificador final num clone limpo.
- **O que aconteceu:** dois casos de `harness/variacoes/` (violação escondida numa pasta `dist/` dentro
  de `api/src`) nunca foram versionados: o `.gitignore` tinha `dist` sem âncora, que ignorou
  `harness/.../api/src/services/dist/*.modelo`. Na pasta de quem criou o kit dava 99 de 99; num clone
  limpo, 97 de 99. O mesmo padrão faria o Git ignorar código novo em qualquer `dist/` dentro de
  `api/src` ou `web/src`, lido pelos gates mas nunca commitado.
- **Mudança no harness:** `.gitignore` ancorado (`/api/dist/`, `/web/dist/`), e o
  `.githooks/pre-commit` recusa o commit se houver arquivo ignorado pelo Git em `harness/`, `api/src/`
  ou `web/src/`.
- **Commit:** `ffc2414`.
