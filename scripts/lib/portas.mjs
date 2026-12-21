// Escolha de portas livres. Uma porta só é "livre" se dá para escutar nela em todos os endereços
// que os serviços usam: IPv4 e IPv6 (o Vite escuta em ::1 quando localhost resolve para IPv6).
// Os testes são sequenciais: bind simultâneo em 0.0.0.0 e 127.0.0.1 dá EADDRINUSE no Linux.
import net from 'node:net'

const HOSTS = [
  { host: '127.0.0.1' },
  { host: '0.0.0.0' },
  { host: '::1', ipv6Only: true },
  { host: '::', ipv6Only: true },
]
// Erros que só dizem que a máquina não tem aquele endereço (ex.: IPv6 desligado).
const IGNORAVEIS = new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EINVAL'])
const PROIBIDAS = new Set([3000])

function canListen(port, opts) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.once('error', (err) => resolve(IGNORAVEIS.has(err.code)))
    server.listen({ port, exclusive: true, ...opts }, () => server.close(() => resolve(true)))
  })
}

export async function isFree(port) {
  if (PROIBIDAS.has(port)) return false
  for (const opts of HOSTS) {
    if (!(await canListen(port, opts))) return false
  }
  return true
}

// Reaproveita `preferred` se estiver livre; senão, a primeira livre a partir de `base`.
// `taken` evita dar a mesma porta para dois serviços da mesma cópia.
export async function pickPort(base, preferred, taken = new Set()) {
  if (preferred && !taken.has(preferred) && (await isFree(preferred))) return preferred
  for (let port = base; port < base + 200; port++) {
    if (!taken.has(port) && (await isFree(port))) return port
  }
  throw new Error(`nenhuma porta livre entre ${base} e ${base + 199}`)
}
