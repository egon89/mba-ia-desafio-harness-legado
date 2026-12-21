// Identidade e estado de uma cópia do repositório (clone ou worktree).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Raiz = pasta acima de scripts/. realpathSync resolve links (equivale ao `readlink -f`, que o macOS não tem).
export const root = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'))

// Duas worktrees têm caminhos diferentes, logo identidades diferentes.
export const id = crypto.createHash('sha256').update(root).digest('hex').slice(0, 8)
export const project = `balcao-${id}`
export const dbName = `balcao_${id}`

export const stateDir = path.join(root, '.run')
export const logsDir = path.join(stateDir, 'logs')
export const uploadsDir = path.join(stateDir, 'uploads')
const stateFile = path.join(stateDir, 'state.json')

export function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  } catch {
    return {}
  }
}

export function writeState(state) {
  fs.mkdirSync(stateDir, { recursive: true })
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n')
}
