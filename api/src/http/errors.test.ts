import { describe, expect, it } from 'vitest'
import type { Request, Response } from 'express'
import { errorHandler } from './errors'
import { DomainError, DomainErrorKind } from '../domain/errors'
import { EmailTakenError, InvalidCredentialsError } from '../services/auth-service'

function fakeResponse() {
  const sent: { status?: number; body?: unknown } = {}
  const res = {
    headersSent: false,
    status(code: number) {
      sent.status = code
      return res
    },
    json(body: unknown) {
      sent.body = body
      return res
    },
  }
  return { res: res as unknown as Response, sent }
}

function handle(err: unknown) {
  const { res, sent } = fakeResponse()
  errorHandler(err, {} as Request, res, () => {})
  return sent
}

describe('errorHandler', () => {
  const cases: [DomainErrorKind, number][] = [
    ['validation', 422],
    ['unauthorized', 401],
    ['forbidden', 403],
    ['not_found', 404],
    ['conflict', 409],
    ['too_large', 413],
    ['unsupported_type', 415],
  ]

  it.each(cases)('traduz erro de domínio %s para %i com code e message', (kind, status) => {
    expect(handle(new DomainError(kind, 'algum_codigo', 'Mensagem'))).toEqual({
      status,
      body: { error: 'algum_codigo', message: 'Mensagem' },
    })
  })

  it('traduz os erros do cadastro e do login', () => {
    expect(handle(new EmailTakenError('E-mail já cadastrado'))).toEqual({
      status: 409,
      body: { error: 'email_taken', message: 'E-mail já cadastrado' },
    })
    expect(handle(new InvalidCredentialsError('E-mail ou senha inválidos'))).toEqual({
      status: 401,
      body: { error: 'invalid_credentials', message: 'E-mail ou senha inválidos' },
    })
  })

  it('JSON inválido vira 400 e erro desconhecido vira 500', () => {
    const parseError = Object.assign(new Error('x'), { type: 'entity.parse.failed' })
    expect(handle(parseError)).toEqual({ status: 400, body: { error: 'bad_request', message: 'JSON inválido' } })
    expect(handle(new Error('boom')).status).toBe(500)
  })
})
