// Endereços e pastas que mudam de uma cópia do repositório para outra.
// `npm run up` grava os valores desta cópia em api/.env; os padrões são os de sempre.
export const serverConfig = {
  port: Number(process.env.PORT) || 4000,
  webOrigin: process.env.WEB_ORIGIN || 'http://localhost:5173',
  uploadDir: process.env.UPLOAD_DIR || '/tmp/balcao/uploads',
}
