// Processos desta cópia: cada serviço sobe num grupo de processos próprio (detached) e o
// PID do líder fica salvo em .run/state.json junto com a hora de início (`ps -o lstart=`).
// Só paramos um grupo se ele ainda for nosso: nunca por porta, nunca processo de outra cópia.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function startTime(pid) {
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim() || null
  } catch {
    return null
  }
}

function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

// O grupo é desta cópia se o líder está vivo com a mesma hora de início, ou se o líder já
// morreu mas o grupo ainda existe (um id de grupo não é reaproveitado enquanto o grupo existe).
export function isOurs(proc) {
  if (!proc?.pid) return false
  const started = startTime(proc.pid)
  if (started) return started === proc.started
  return groupAlive(proc.pid)
}

export function startService({ name, cmd, args, cwd, env, logFile }) {
  const fd = fs.openSync(logFile, 'w')
  const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] })
  fs.closeSync(fd)
  child.unref()
  return { name, pid: child.pid, started: startTime(child.pid), logFile }
}

export async function stopService(proc) {
  if (!isOurs(proc)) return false
  const signal = (sig) => {
    try {
      process.kill(-proc.pid, sig)
    } catch {
      // o grupo já terminou
    }
  }
  signal('SIGTERM')
  for (let i = 0; i < 50 && groupAlive(proc.pid); i++) await sleep(100)
  if (groupAlive(proc.pid)) signal('SIGKILL')
  for (let i = 0; i < 20 && groupAlive(proc.pid); i++) await sleep(100)
  return true
}
