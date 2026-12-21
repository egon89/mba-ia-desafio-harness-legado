import { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { authConfig } from '../../config/auth'
import { CurrentUser, Role } from '../../domain/ticket'
import { DomainError } from '../../domain/errors'

// Usuário autenticado de cada requisição, preenchido por requireAuth.
const usersByRequest = new WeakMap<Request, CurrentUser>()

export function signToken(user: { id: string; role: string }) {
  return jwt.sign({ sub: user.id, role: user.role }, authConfig.jwtSecret, { expiresIn: '8h' })
}

export function currentUser(req: Request): CurrentUser {
  const user = usersByRequest.get(req)
  if (!user) throw new DomainError('unauthorized', 'unauthorized', 'Token ausente')
  return user
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'unauthorized', message: 'Token ausente' })
  }
  let payload: string | jwt.JwtPayload
  try {
    payload = jwt.verify(header.slice(7), authConfig.jwtSecret)
  } catch {
    return res.status(401).json({ error: 'unauthorized', message: 'Token inválido' })
  }
  const claims = typeof payload === 'string' ? {} : payload
  usersByRequest.set(req, { id: claims.sub as string, role: claims.role as Role })
  next()
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = usersByRequest.get(req)
    if (!user || !roles.includes(user.role)) {
      return res.status(403).json({ error: 'forbidden', message: 'Sem permissão' })
    }
    next()
  }
}
