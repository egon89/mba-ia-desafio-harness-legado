// Leitura e escrita de arquivos .env simples (CHAVE=valor, uma por linha).
import fs from 'node:fs'

export function readEnv(file) {
  const values = {}
  if (!fs.existsSync(file)) return values
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (m) values[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return values
}

export function writeEnv(file, values, header) {
  const lines = header ? [`# ${header}`] : []
  for (const [key, value] of Object.entries(values)) lines.push(`${key}=${value ?? ''}`)
  fs.writeFileSync(file, lines.join('\n') + '\n')
}
