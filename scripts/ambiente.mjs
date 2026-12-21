#!/usr/bin/env node
// Ambiente local do Balcão, uma instância por cópia do repositório (clone ou worktree).
//   npm run up      sobe (ou reinicia) banco, API, worker e front desta cópia
//   npm run down    derruba só o que a subida desta cópia iniciou (--clean apaga banco e .run/)
//   npm run status  mostra endereços e o que está no ar
// Sem dependências externas: roda num clone limpo, antes de qualquer npm ci.
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { dbName, id, logsDir, project, readState, root, stateDir, uploadsDir, writeState } from './lib/copia.mjs'
import { readEnv, writeEnv } from './lib/envfile.mjs'
import { pickPort } from './lib/portas.mjs'
import { isOurs, startService, stopService } from './lib/processos.mjs'
import { travar } from './lib/trava.mjs'

const BASE = { api: 4000, web: 5173, pg: 5432 }
const SERVICES = ['api', 'worker', 'web']
const setupLog = path.join(logsDir, 'up.log')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class Falha extends Error {}
// Um serviço não subiu porque a porta escolhida foi ocupada por outro processo entre a escolha e o bind.
class PortaOcupada extends Falha {
  constructor(servico, porta) {
    super(`porta ${porta} de ${servico} ocupada por outro processo`)
    this.servico = servico
    this.porta = porta
  }
}
const TENTATIVAS = 5
// Mensagens de porta ocupada: Node (EADDRINUSE), Vite com --strictPort, Docker ao publicar a porta.
const OCUPADA = /EADDRINUSE|address already in use|is already in use|port is already allocated/i

function step(msg) {
  console.log(`→ ${msg}`)
}

function tail(file, lines = 30) {
  if (!fs.existsSync(file)) return ''
  return fs.readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n')
}

// Roda um comando com a saída indo para .run/logs/up.log; em erro, mostra o fim do log.
function run(cmd, args, { env = {}, cwd = root, quiet = true } = {}) {
  const fd = quiet ? fs.openSync(setupLog, 'a') : null
  const res = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: quiet ? ['ignore', fd, fd] : 'inherit',
  })
  if (fd !== null) fs.closeSync(fd)
  if (res.status !== 0) {
    throw new Falha(`falhou: ${cmd} ${args.join(' ')}\n--- fim de ${setupLog} ---\n${tail(setupLog)}`)
  }
}

function capture(cmd, args, env = {}) {
  const res = spawnSync(cmd, args, { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' })
  return res.status === 0 ? res.stdout.trim() : null
}

const dbEnv = (extra = {}) => ({ BALCAO_ROOT: root, BALCAO_PROJECT: project, ...extra })
const dbSh = (cmd, extra) => run('sh', [path.join(root, 'scripts/db.sh'), cmd], { env: dbEnv(extra) })

function checkPrereqs() {
  const major = Number(process.versions.node.split('.')[0])
  if (major < 22) throw new Falha(`Node ${process.versions.node} encontrado; é preciso Node 22 ou superior.`)
  if (capture('docker', ['info', '--format', '{{.ServerVersion}}']) === null) {
    throw new Falha('Docker não responde. Inicie o Docker e rode de novo.')
  }
  if (capture('docker', ['compose', 'version']) === null) {
    throw new Falha('`docker compose` não encontrado (é preciso o Compose v2).')
  }
}

function enableHooks() {
  if (capture('git', ['-C', root, 'rev-parse', '--git-dir']) === null) return
  run('git', ['-C', root, 'config', 'core.hooksPath', '.githooks'])
}

// npm ci só quando o package-lock.json mudou desde a última instalação desta cópia.
function installDeps(state) {
  const installed = state.deps ?? {}
  for (const dir of ['.', 'api', 'web']) {
    const pkgFile = path.join(root, dir, 'package.json')
    const lockFile = path.join(root, dir, 'package-lock.json')
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'))
    const hasDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0
    if (!hasDeps) continue
    if (!fs.existsSync(lockFile)) throw new Falha(`${path.join(dir, 'package-lock.json')} não existe.`)
    const hash = crypto.createHash('sha256').update(fs.readFileSync(lockFile)).digest('hex')
    const hasModules = fs.existsSync(path.join(root, dir, 'node_modules'))
    if (hasModules && installed[dir] === hash) continue
    step(`npm ci em ${dir === '.' ? 'raiz' : dir}/`)
    run('sh', [path.join(root, 'scripts/deps.sh'), path.join(root, dir)])
    installed[dir] = hash
    state.deps = installed
    writeState(state)
  }
}

async function stopAll(state) {
  for (const name of SERVICES) {
    const proc = state.procs?.[name]
    if (proc && (await stopService(proc))) step(`parado ${name} anterior desta cópia (pid ${proc.pid})`)
  }
  state.procs = {}
  writeState(state)
}

// `excluded`: portas que já falharam nesta subida por estarem ocupadas (não tente de novo).
async function resolvePorts(state, excluded = new Set()) {
  const saved = state.ports ?? {}
  // Se o Postgres desta cópia já está no ar, fica na porta em que está.
  const published = capture('sh', [path.join(root, 'scripts/db.sh'), 'port'], dbEnv())
  const running = Number(published?.split(':').pop()) || 0
  const pg = running || (await pickPort(BASE.pg, saved.pg, new Set(excluded)))
  const api = await pickPort(BASE.api, saved.api, new Set([...excluded, pg]))
  const web = await pickPort(BASE.web, saved.web, new Set([...excluded, pg, api]))
  return { pg, api, web }
}

function urls(ports) {
  return {
    api: `http://localhost:${ports.api}`,
    web: `http://localhost:${ports.web}`,
    db: `postgresql://balcao:balcao@127.0.0.1:${ports.pg}/${dbName}`,
  }
}

// api/.env e web/.env.local desta cópia. Endereços são sempre reescritos; chave da OpenAI,
// AI_MODE e demais valores que já estavam no api/.env são preservados (padrão: modo fake).
function writeEnvFiles(ports) {
  const u = urls(ports)
  const apiEnvFile = path.join(root, 'api/.env')
  const apiEnv = {
    ...readEnv(path.join(root, 'api/.env.example')),
    ...readEnv(apiEnvFile),
    DATABASE_URL: u.db,
    DATABASE_URL_TEST: `postgresql://balcao:balcao@127.0.0.1:${ports.pg}/balcao_test`,
    UPLOAD_DIR: uploadsDir,
    PORT: String(ports.api),
    WEB_ORIGIN: u.web,
  }
  apiEnv.AI_MODE ||= 'fake'
  writeEnv(apiEnvFile, apiEnv, 'Gerado por `npm run up` para esta cópia. Endereços são reescritos a cada subida.')
  const webEnv = { VITE_API_URL: u.api }
  writeEnv(path.join(root, 'web/.env.local'), webEnv, 'Gerado por `npm run up` para esta cópia.')
  return { apiEnv, webEnv }
}

// `porta`: se o log do serviço acusar porta ocupada, desiste na hora com PortaOcupada (o `tsx watch`
// da API não termina quando o app morre, então esperar o processo sair não basta).
async function waitFor(what, check, { timeoutMs = 90_000, proc, porta } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return
    if (porta && OCUPADA.test(tail(proc.logFile, 200))) throw new PortaOcupada(proc.name, porta)
    if (proc && !isOurs(proc)) break
    await sleep(500)
  }
  const log = proc ? `\n--- fim de ${proc.logFile} ---\n${tail(proc.logFile)}` : ''
  throw new Falha(`${what} não ficou pronto.${log}\nPara limpar o que subiu: npm run down`)
}

// Uma tentativa: escolhe portas, grava os .env, sobe o banco e os serviços e espera responderem.
async function subirServicos(state, excluded) {
  const ports = await resolvePorts(state, excluded)
  state.ports = ports
  writeState(state)
  const { apiEnv, webEnv } = writeEnvFiles(ports)

  step(`Postgres da cópia (projeto ${project}, porta ${ports.pg})`)
  try {
    dbSh('up', { BALCAO_PG_PORT: String(ports.pg), BALCAO_PG_DB: dbName })
  } catch (err) {
    if (err instanceof Falha && OCUPADA.test(tail(setupLog, 15))) throw new PortaOcupada('Postgres', ports.pg)
    throw err
  }
  step('prisma generate, migrate deploy e seed')
  dbSh('prepare', { DATABASE_URL: apiEnv.DATABASE_URL })

  // Os valores desta cópia vencem variáveis herdadas do shell (o --env-file do Node não sobrescreve).
  const apiProcEnv = { ...process.env, ...apiEnv }
  const u = urls(ports)
  const specs = {
    api: { cmd: 'npm', args: ['run', 'dev'], cwd: path.join(root, 'api'), env: apiProcEnv },
    worker: { cmd: 'npm', args: ['run', 'worker'], cwd: path.join(root, 'api'), env: apiProcEnv },
    web: {
      cmd: 'npm',
      args: ['run', 'dev', '--', '--port', String(ports.web), '--strictPort'],
      cwd: path.join(root, 'web'),
      env: { ...process.env, ...webEnv },
    },
  }
  for (const name of SERVICES) {
    step(`subindo ${name}`)
    state.procs[name] = startService({ name, ...specs[name], logFile: path.join(logsDir, `${name}.log`) })
    writeState(state)
  }

  step('esperando API, worker e front responderem')
  await waitFor(
    'A API',
    async () => {
      const res = await fetch(`${u.api}/api/health`)
      // Confere que quem respondeu é a API desta cópia (e não outra na mesma porta).
      return res.ok && tail(state.procs.api.logFile, 200).includes(`localhost:${ports.api}`)
    },
    { proc: state.procs.api, porta: ports.api },
  )
  await waitFor(
    'O front',
    async () => {
      // O Vite injeta as variáveis no módulo de config: o front desta cópia aponta para a API desta cópia.
      const res = await fetch(`${u.web}/src/config/env.ts`)
      return res.ok && (await res.text()).includes(`"VITE_API_URL": "${u.api}"`)
    },
    { proc: state.procs.web, porta: ports.web },
  )
}

async function up() {
  fs.mkdirSync(logsDir, { recursive: true })
  fs.mkdirSync(uploadsDir, { recursive: true })
  fs.writeFileSync(setupLog, '')
  const state = { ...readState(), id, root, project }

  step('conferindo Node e Docker')
  checkPrereqs()
  enableHooks()
  installDeps(state)
  await stopAll(state)

  // Da escolha das portas até API e front responderem, nenhuma outra cópia escolhe portas
  // (scripts/lib/trava.mjs). Se mesmo assim uma porta for ocupada (programa de fora, cópia com
  // harness antigo), escolhe outra e tenta de novo, até TENTATIVAS vezes.
  const trava = await travar(`${root} (pid ${process.pid})`).catch((err) => {
    throw new Falha(err.message)
  })
  try {
    const excluded = new Set()
    for (let tentativa = 1; ; tentativa++) {
      try {
        await subirServicos(state, excluded)
        break
      } catch (err) {
        if (!(err instanceof PortaOcupada) || tentativa >= TENTATIVAS) throw err
        step(`${err.message}; escolhendo outra porta (tentativa ${tentativa + 1} de ${TENTATIVAS})`)
        excluded.add(err.porta)
        await stopAll(state)
      }
    }
  } finally {
    await trava.soltar()
  }
  await sleep(1500)
  if (!isOurs(state.procs.worker)) {
    throw new Falha(`O worker parou.\n--- fim de ${state.procs.worker.logFile} ---\n${tail(state.procs.worker.logFile)}`)
  }

  console.log('\nBalcão no ar (esta cópia).')
  printSummary(state)
}

function printSummary(state) {
  const u = urls(state.ports)
  const alive = (name) => (isOurs(state.procs?.[name]) ? `pid ${state.procs[name].pid}` : 'parado')
  console.log(`
  Cópia        ${id}  (${root})
  API          ${u.api}   [${alive('api')}]
  Worker       triagem em segundo plano   [${alive('worker')}]
  Front        ${u.web}   [${alive('web')}]
  Banco        ${dbName} em 127.0.0.1:${state.ports.pg} (container do projeto compose ${project})
  Anexos       ${uploadsDir}
  Logs         ${logsDir}/{api,worker,web,up}.log
  IA           modo ${readEnv(path.join(root, 'api/.env')).AI_MODE || 'fake'}
  Contas       admin@balcao.dev / Admin@123 · agente@balcao.dev / Agente@123 · cliente@balcao.dev / Cliente@123
  Derrubar     npm run down   (npm run down -- --clean apaga também o banco e .run/)
`)
}

async function down(clean) {
  const state = readState()
  await stopAll(state)
  fs.mkdirSync(logsDir, { recursive: true })
  step(`derrubando o Postgres desta cópia (projeto ${project})`)
  dbSh(clean ? 'purge' : 'down')
  if (clean) {
    fs.rmSync(stateDir, { recursive: true, force: true })
    step('banco e .run/ apagados')
  }
  console.log('Cópia derrubada. Outras cópias não foram tocadas.')
}

function status() {
  const state = readState()
  if (!state.ports) {
    console.log(`Cópia ${id}: nunca subiu (rode npm run up).`)
    return
  }
  printSummary(state)
}

const [cmd, ...args] = process.argv.slice(2)
const actions = { up: () => up(), down: () => down(args.includes('--clean')), status: () => status() }
if (!actions[cmd]) {
  console.error('uso: node scripts/ambiente.mjs up | down [--clean] | status')
  process.exit(2)
}
try {
  await actions[cmd]()
} catch (err) {
  console.error(`\n✗ ${err instanceof Falha ? err.message : err.stack}`)
  process.exit(1)
}
