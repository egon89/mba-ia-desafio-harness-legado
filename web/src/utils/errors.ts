// Mensagem de um erro capturado em `catch` (o valor é `unknown`).
// Mesmo resultado de `err.message` para os erros que o front lança (ApiError, Error, TypeError do fetch).
export function errorMessage(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string') {
    return err.message
  }
  return ''
}
