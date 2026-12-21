// Erros de regra de negócio. Os serviços lançam DomainError; quem fala HTTP (api/src/http/errors.ts)
// traduz `kind` para o status e devolve `code` e `message` no corpo.
export type DomainErrorKind =
  | 'validation'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'too_large'
  | 'unsupported_type'

export class DomainError extends Error {
  constructor(
    readonly kind: DomainErrorKind,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}
