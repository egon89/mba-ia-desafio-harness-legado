import { describe, expect, it } from 'vitest'
import { AttachmentService } from './attachment-service'
import { DomainError } from '../domain/errors'
import { Attachment, CurrentUser, Ticket } from '../domain/ticket'
import { AttachmentRepository } from '../repositories/attachment-repository'

const ticket = { id: 't1', customerId: 'c1' } as Ticket

const fakeTicketService = {
  getById: async (user: CurrentUser, id: string) => {
    if (id !== ticket.id || (user.role === 'customer' && user.id !== ticket.customerId)) {
      throw new DomainError('not_found', 'not_found', 'Chamado não encontrado')
    }
    return ticket
  },
}

const fakeAttachments: AttachmentRepository = {
  create: async (data): Promise<Attachment> => ({ id: 'att1', createdAt: new Date(), ...data }),
  findById: async () => null,
}

const customer: CurrentUser = { id: 'c1', role: 'customer' }

describe('AttachmentService', () => {
  const service = new AttachmentService(fakeAttachments, fakeTicketService, 'uploads-de-teste')

  it('exige arquivo', async () => {
    await expect(service.upload(customer, 't1', undefined)).rejects.toMatchObject({ kind: 'validation' })
  })

  it('recusa arquivo maior que 5 MB', async () => {
    const file = { size: 5 * 1024 * 1024 + 1, mimeType: 'text/plain', originalName: 'a.txt', buffer: Buffer.from('') }
    await expect(service.upload(customer, 't1', file)).rejects.toMatchObject({ kind: 'too_large', code: 'file_too_large' })
  })

  it('recusa tipo não suportado', async () => {
    const file = { size: 10, mimeType: 'image/gif', originalName: 'a.gif', buffer: Buffer.from('') }
    await expect(service.upload(customer, 't1', file)).rejects.toMatchObject({
      kind: 'unsupported_type',
      code: 'unsupported_type',
    })
  })

  it('não deixa outro cliente enviar', async () => {
    await expect(service.upload({ id: 'c2', role: 'customer' }, 't1', undefined)).rejects.toMatchObject({ kind: 'not_found' })
  })
})
