import { buildTriageService } from '../composition'
import { triageConfig } from '../config/triage'

const triage = buildTriageService()
const interval = triageConfig.intervalMs

async function loop() {
  try {
    await triage.runOnce()
  } catch (err) {
    console.log('erro no worker', err)
  }
  setTimeout(loop, interval)
}

console.log(`worker de triagem rodando a cada ${interval}ms`)
loop()
