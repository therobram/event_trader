import type { IdempotencyRepository } from '../../domain/repositories/position-repository.js';
import type { AppRedisClient } from '../redis/types.js';

export class RedisIdempotencyRepository implements IdempotencyRepository {
  constructor(private readonly redis: AppRedisClient) {}

  async hasSeen(scope: string, id: string): Promise<boolean> {
    const exists = await this.redis.exists(this.key(scope, id));
    return exists === 1;
  }

  async markSeen(scope: string, id: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(this.key(scope, id), '1', {
      EX: ttlSeconds
    });
  }

  private key(scope: string, id: string): string {
    return `idempotency:${scope}:${id}`;
  }
}
