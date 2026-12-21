import { TicketCategory, TicketPriority, TicketStatus } from '../domain/ticket'
import { StatsRepository } from '../repositories/stats-repository'

export class StatsService {
  constructor(private stats: StatsRepository) {}

  async summary() {
    const counts = await this.stats.countTickets()

    const byStatus: Record<TicketStatus, number> = { open: 0, in_progress: 0, resolved: 0 }
    counts.byStatus.forEach((row) => {
      byStatus[row.status] = row.count
    })

    const byCategory: Record<TicketCategory | 'untriaged', number> = {
      billing: 0,
      technical: 0,
      account: 0,
      other: 0,
      untriaged: 0,
    }
    counts.byCategory.forEach((row) => {
      byCategory[row.category || 'untriaged'] = row.count
    })

    const byPriority: Record<TicketPriority | 'untriaged', number> = { low: 0, medium: 0, high: 0, urgent: 0, untriaged: 0 }
    counts.byPriority.forEach((row) => {
      byPriority[row.priority || 'untriaged'] = row.count
    })

    return { byStatus, byCategory, byPriority }
  }
}
