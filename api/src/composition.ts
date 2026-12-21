// Raiz de composição: liga cada serviço aos seus repositórios e integrações.
// Usada por main.ts (API) e por jobs/triage-worker.ts (worker, processo separado).
import { serverConfig } from './config/server'
import { classifyTicket, suggestReply } from './integrations/ai-client'
import { attachmentRepository } from './repositories/attachment-repository'
import { healthRepository } from './repositories/health-repository'
import { replyRepository } from './repositories/reply-repository'
import { statsRepository } from './repositories/stats-repository'
import { ticketRepository } from './repositories/ticket-repository'
import { triageRepository } from './repositories/triage-repository'
import { userRepository } from './repositories/user-repository'
import { AttachmentService } from './services/attachment-service'
import { AuthService } from './services/auth-service'
import { HealthService } from './services/health-service'
import { StatsService } from './services/stats-service'
import { SuggestionService } from './services/suggestion-service'
import { TicketService } from './services/ticket-service'
import { TriageService } from './services/triage-service'

export function buildAppServices() {
  const ticketService = new TicketService(ticketRepository, replyRepository)
  return {
    authService: new AuthService(userRepository),
    ticketService,
    attachmentService: new AttachmentService(attachmentRepository, ticketService, serverConfig.uploadDir),
    suggestionService: new SuggestionService(ticketService, userRepository, suggestReply),
    statsService: new StatsService(statsRepository),
    healthService: new HealthService(healthRepository),
  }
}

export function buildTriageService() {
  return new TriageService(triageRepository, classifyTicket)
}
