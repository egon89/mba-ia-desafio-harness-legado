// Valores que a API devolve hoje (enums do Prisma em api/prisma/schema.prisma).
// O front tem a própria cópia: nada em web/ importa arquivos de api/ (G8).
export type TicketStatus = 'open' | 'in_progress' | 'resolved'

export type TicketCategory = 'billing' | 'technical' | 'account' | 'other'

export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent'

export type TriageStatus = 'pending' | 'done' | 'failed'
