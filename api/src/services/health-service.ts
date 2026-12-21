import { HealthRepository } from '../repositories/health-repository'

export class HealthService {
  constructor(private health: HealthRepository) {}

  // Lança o erro do banco se ele não responder.
  checkDatabase() {
    return this.health.ping()
  }
}
