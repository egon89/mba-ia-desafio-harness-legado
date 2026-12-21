import { Ticket, TicketCategory, TicketPriority } from '../domain/ticket'
import { TriageRepository } from '../repositories/triage-repository'

type Classify = (ticket: Ticket) => Promise<{ category: TicketCategory; priority: TicketPriority }>

const BATCH_SIZE = 10

export class TriageService {
  constructor(
    private triage: TriageRepository,
    private classify: Classify,
  ) {}

  // Classifica os chamados pendentes mais antigos; falha num chamado não interrompe os outros.
  async runOnce() {
    const tickets = await this.triage.findPending(BATCH_SIZE)
    for (const ticket of tickets) {
      try {
        const result = await this.classify(ticket)
        await this.triage.markDone(ticket.id, result)
        console.log(`chamado ${ticket.id} triado: ${result.category}/${result.priority}`)
      } catch (err) {
        console.log(`falha na triagem do chamado ${ticket.id}: ${err instanceof Error ? err.message : String(err)}`)
        await this.triage.markFailed(ticket.id)
      }
    }
  }
}
