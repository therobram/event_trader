import { randomUUID } from 'node:crypto';
import type { LockRepository } from '../../domain/repositories/position-repository.js';
import type { AppRedisClient } from '../redis/types.js';

const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;

export class RedisLockRepository implements LockRepository {
  constructor(private readonly redis: AppRedisClient) {}

  async acquire(key: string, ttlMs: number): Promise<string | null> {
    const token = randomUUID();
    const result = await this.redis.set(key, token, {
      NX: true,
      PX: ttlMs
    });
    return result === 'OK' ? token : null;
  }

  async release(key: string, ownerToken: string): Promise<void> {
    await this.redis.eval(RELEASE_SCRIPT, {
      keys: [key],
      arguments: [ownerToken]
    });
  }
}
