import { createApp } from './http/app'
import { buildAppServices } from './composition'
import { serverConfig } from './config/server'

const app = createApp(buildAppServices(), { webOrigin: serverConfig.webOrigin })

app.listen(serverConfig.port, () => {
  console.log(`API rodando em ${serverConfig.publicUrl}`)
})
