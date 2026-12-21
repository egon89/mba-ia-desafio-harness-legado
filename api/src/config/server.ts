// Endereços e pastas que mudam de uma cópia do repositório para outra.
// `npm run up` grava os valores desta cópia em api/.env; os padrões são os de sempre.
const port = Number(process.env.PORT) || 4000

export const serverConfig = {
  port,
  // Endereço anunciado no log de subida (o `npm run up` confere esta linha).
  publicUrl: `http://localhost:${port}`,
  webOrigin: process.env.WEB_ORIGIN || 'http://localhost:5173',
  uploadDir: process.env.UPLOAD_DIR || '/tmp/balcao/uploads',
}
