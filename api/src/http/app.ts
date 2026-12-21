import express from 'express'
import cors from 'cors'
import { healthRoutes } from './routes/health'
import { authRoutes } from './routes/auth'
import { ticketRoutes } from './routes/tickets'
import { attachmentRoutes } from './routes/attachments'
import { statsRoutes } from './routes/stats'
import { errorHandler, notFoundHandler } from './errors'
import { AuthService } from '../services/auth-service'
import { TicketService } from '../services/ticket-service'
import { AttachmentService } from '../services/attachment-service'
import { SuggestionService } from '../services/suggestion-service'
import { StatsService } from '../services/stats-service'
import { HealthService } from '../services/health-service'

interface AppServices {
  authService: AuthService
  ticketService: TicketService
  attachmentService: AttachmentService
  suggestionService: SuggestionService
  statsService: StatsService
  healthService: HealthService
}

export function createApp(services: AppServices, options: { webOrigin: string }) {
  const app = express()

  app.use(cors({ origin: options.webOrigin }))
  app.use(express.json())

  app.use('/api/health', healthRoutes(services.healthService))
  app.use('/api/auth', authRoutes(services.authService))
  app.use('/api/tickets', ticketRoutes(services))
  app.use('/api/attachments', attachmentRoutes(services.attachmentService))
  app.use('/api/stats', statsRoutes(services.statsService))

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
