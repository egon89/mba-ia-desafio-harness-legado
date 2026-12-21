import { prisma } from './prisma'
import { TicketCategory, TicketPriority, TicketStatus } from '../domain/ticket'

type Count<K extends string, V> = { [key in K]: V } & { count: number }

interface TicketCounts {
  byStatus: Count<'status', TicketStatus>[]
  byCategory: Count<'category', TicketCategory | null>[]
  byPriority: Count<'priority', TicketPriority | null>[]
}

export interface StatsRepository {
  countTickets(): Promise<TicketCounts>
}

class PrismaStatsRepository implements StatsRepository {
  async countTickets() {
    const [statusRows, categoryRows, priorityRows] = await Promise.all([
      prisma.ticket.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.ticket.groupBy({ by: ['category'], _count: { _all: true } }),
      prisma.ticket.groupBy({ by: ['priority'], _count: { _all: true } }),
    ])
    return {
      byStatus: statusRows.map((row) => ({ status: row.status, count: row._count._all })),
      byCategory: categoryRows.map((row) => ({ category: row.category, count: row._count._all })),
      byPriority: priorityRows.map((row) => ({ priority: row.priority, count: row._count._all })),
    }
  }
}

export const statsRepository = new PrismaStatsRepository()
