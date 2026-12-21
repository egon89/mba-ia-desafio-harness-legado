import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { DomainError } from '../domain/errors'
import { UserRepository } from '../repositories/user-repository'

export class EmailTakenError extends DomainError {
  constructor(message: string) {
    super('conflict', 'email_taken', message)
  }
}

export class InvalidCredentialsError extends DomainError {
  constructor(message: string) {
    super('unauthorized', 'invalid_credentials', message)
  }
}

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Nome é obrigatório'),
  email: z.string().trim().toLowerCase().email('E-mail inválido'),
  password: z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres'),
})

const loginSchema = z.object({
  email: z.string().trim().toLowerCase(),
  password: z.string(),
})

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    throw new DomainError('validation', 'validation_error', parsed.error.issues[0].message)
  }
  return parsed.data
}

function serializeUser(user: { id: string; name: string; email: string; role: string }) {
  return { id: user.id, name: user.name, email: user.email, role: user.role }
}

export class AuthService {
  constructor(private users: UserRepository) {}

  async register(input: unknown) {
    const data = parse(registerSchema, input)
    const existing = await this.users.findByEmail(data.email)
    if (existing) throw new EmailTakenError('E-mail já cadastrado')
    const passwordHash = await bcrypt.hash(data.password, 10)
    const user = await this.users.create({ name: data.name, email: data.email, passwordHash, role: 'customer' })
    return serializeUser(user)
  }

  async login(input: unknown) {
    const data = parse(loginSchema, input)
    const user = await this.users.findByEmail(data.email)
    if (!user) throw new InvalidCredentialsError('E-mail ou senha inválidos')
    const ok = await bcrypt.compare(data.password, user.passwordHash)
    if (!ok) throw new InvalidCredentialsError('E-mail ou senha inválidos')
    return serializeUser(user)
  }

  async me(userId: string) {
    const user = await this.users.findById(userId)
    if (!user) throw new DomainError('unauthorized', 'unauthorized', 'Usuário não encontrado')
    return serializeUser(user)
  }
}
