// Trava entre as subidas de cópias diferentes da máquina, durante a escolha de portas até os
// serviços estarem no ar. Sem ela, duas cópias testavam a mesma porta como livre ao mesmo tempo e
// a segunda a fazer bind morria com EADDRINUSE (escolha e bind não são atômicos).
//
// A trava é um servidor TCP em 127.0.0.1 numa porta fixa, aberto pelo processo do `up`:
//   - só um processo consegue escutar na porta: quem consegue tem a trava;
//   - o SO fecha a porta quando o processo termina, por qualquer motivo (erro, Ctrl+C, kill -9):
//     não existe trava órfã, ao contrário de arquivo/diretório de lock;
//   - vale para todas as cópias da máquina, qualquer que seja o TMPDIR ou o usuário de cada uma.
// Quem espera conecta na porta: a trava responde com uma linha que identifica a cópia dona. Se a
// porta estiver com outro programa (responde outra coisa), ou se a espera passar do limite, seguimos
// sem a trava, com aviso: a nova tentativa por porta ocupada (ambiente.mjs) ainda protege a subida.
import net from 'node:net'

const HOST = '127.0.0.1'
export const PORTA_TRAVA = Number(process.env.BALCAO_TRAVA_PORTA) || 47999
const ASSINATURA = 'balcao-trava'
const GENERICO = 'outra cópia (ocupada, sem responder)'
const ESPERA_NOME_MS = 15_000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function escutar(dono) {
  return new Promise((resolve) => {
    const server = net.createServer((sock) => sock.end(`${ASSINATURA} ${dono}\n`))
    server.once('error', (err) => resolve({ err }))
    server.listen({ host: HOST, port: PORTA_TRAVA, exclusive: true }, () => resolve({ server }))
  })
}

// Quem está com a porta:
//   string  a linha de uma trava do Balcão ('' se recusou: acabou de ser solta);
//   SILENCIO  aceitou e não respondeu em 2 s. A dona de uma trava fica sem responder enquanto roda
//           comandos síncronos (docker, prisma: spawnSync bloqueia o laço de eventos do Node), então
//           silêncio é tratado como "trava ocupada", não como outro programa;
//   null    respondeu outra coisa ou fechou sem a assinatura: é outro programa.
const SILENCIO = Symbol('silencio')
function quemTem() {
  return new Promise((resolve) => {
    let dados = ''
    const sock = net.connect({ host: HOST, port: PORTA_TRAVA })
    const fim = (valor) => {
      sock.destroy()
      resolve(valor)
    }
    const ler = () => (dados.startsWith(ASSINATURA) ? dados.trim().slice(ASSINATURA.length + 1) : null)
    sock.setTimeout(2000, () => fim(dados ? ler() : SILENCIO))
    sock.on('data', (d) => {
      dados += d
      if (dados.includes('\n')) fim(ler())
    })
    sock.on('error', () => fim(''))
    sock.on('end', () => fim(ler()))
  })
}

// Espera a trava (até `timeoutMs`) e devolve { soltar() }. `dono` aparece para quem espera.
export async function travar(dono, { timeoutMs = 5 * 60_000, avisar = console.log } = {}) {
  const inicio = Date.now()
  const limite = inicio + timeoutMs
  // Um aviso só, com o caminho e o pid da dona: o silêncio (dona ocupada) não gera aviso enquanto
  // ainda dá para descobrir quem é; só depois de ESPERA_NOME_MS sem nome sai o aviso genérico, e aí
  // não sai outro. Só uma dona diferente (outra cópia pegou a trava) gera um novo aviso.
  let avisado = ''
  for (;;) {
    const { server, err } = await escutar(dono)
    if (server) {
      return { soltar: () => new Promise((r) => server.close(() => r())) }
    }
    if (err.code !== 'EADDRINUSE') throw err
    const outro = await quemTem()
    if (outro === null) {
      avisar(`  aviso: a porta ${HOST}:${PORTA_TRAVA} da trava está com outro programa; seguindo sem a trava`)
      return { soltar: async () => {} }
    }
    if (outro === SILENCIO) {
      if (!avisado && Date.now() - inicio >= ESPERA_NOME_MS) {
        avisado = GENERICO
        avisar(`  esperando a trava de portas: ${GENERICO}`)
      }
    } else if (outro && outro !== avisado && avisado !== GENERICO) {
      avisado = outro
      avisar(`  esperando a trava de portas: ${outro}`)
    }
    if (Date.now() > limite) {
      // Não trava a subida para sempre: segue com a nova tentativa por porta ocupada como proteção.
      avisar(`  aviso: a trava de portas não foi solta em ${timeoutMs / 1000}s; seguindo sem a trava`)
      return { soltar: async () => {} }
    }
    await sleep(300 + Math.floor(Math.random() * 300))
  }
}
