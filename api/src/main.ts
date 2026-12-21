import { app } from './http/app'
import { serverConfig } from './config/server'

const port = serverConfig.port

app.listen(port, () => {
  console.log(`API rodando em http://localhost:${port}`)
})
