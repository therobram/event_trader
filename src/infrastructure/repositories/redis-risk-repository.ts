import type { RiskRepository } from '../../domain/repositories/position-repository.js';
import type { AppRedisClient } from '../redis/types.js';

export class RedisRiskRepository implements RiskRepository {
  constructor(private readonly redis: AppRedisClient) {}

  async getDailyRealizedPnlUsd(dateKey: string): Promise<number> {
    const raw = await this.redis.get(this.dailyPnlKey(dateKey));
    if (!raw) {
      return 0;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  async addDailyRealizedPnlUsd(dateKey: string, pnlUsd: number): Promise<number> {
    const raw = await this.redis.incrByFloat(this.dailyPnlKey(dateKey), pnlUsd);
    return Number(raw);
  }

  async getOpenExposureUsd(): Promise<number> {
    const raw = await this.redis.get('risk:open-exposure-usd');
    if (!raw) {
      return 0;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  async addOpenExposureUsd(deltaUsd: number): Promise<number> {
    const raw = await this.redis.incrByFloat('risk:open-exposure-usd', deltaUsd);
    return Number(raw);
  }

  async setCircuitBreakerUntil(unixMs: number): Promise<void> {
    await this.redis.set('risk:circuit-breaker-until', String(unixMs));
  }

  async getCircuitBreakerUntil(): Promise<number | null> {
    const raw = await this.redis.get('risk:circuit-breaker-until');
    if (!raw) {
      return null;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private dailyPnlKey(dateKey: string): string {
    return `risk:daily-realized-pnl:${dateKey}`;
  }
}
