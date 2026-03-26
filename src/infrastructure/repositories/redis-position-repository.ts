import { Position, type PositionProps } from '../../domain/entities/position.js';
import type { TokenSymbol } from '../../domain/events/domain-events.js';
import type { CooldownRepository, PositionRepository } from '../../domain/repositories/position-repository.js';
import type { AppRedisClient } from '../redis/types.js';

export class RedisPositionRepository implements PositionRepository, CooldownRepository {
  constructor(private readonly redis: AppRedisClient) {}

  async save(position: Position): Promise<void> {
    const data = position.toJSON();
    const positionKey = this.positionKey(data.id);
    await this.redis.set(positionKey, JSON.stringify(data));

    const openSet = this.openPositionsKey(data.token);
    if (data.status === 'OPEN') {
      await this.redis.sAdd(openSet, data.id);
    } else {
      await this.redis.sRem(openSet, data.id);
    }
  }

  async findById(positionId: string): Promise<Position | null> {
    const raw = await this.redis.get(this.positionKey(positionId));
    if (!raw) {
      return null;
    }
    return new Position(JSON.parse(raw) as PositionProps);
  }

  async getOpenPositions(token: TokenSymbol): Promise<Position[]> {
    const ids = await this.redis.sMembers(this.openPositionsKey(token));
    if (ids.length === 0) {
      return [];
    }

    const keys = ids.map((id) => this.positionKey(id));
    const values = await this.redis.mGet(keys);

    return values
      .filter((item): item is string => item !== null)
      .map((item) => new Position(JSON.parse(item) as PositionProps));
  }

  async getLastSeenPrice(token: TokenSymbol): Promise<number | null> {
    const raw = await this.redis.get(this.lastSeenPriceKey(token));
    if (!raw) {
      return null;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  async setLastSeenPrice(token: TokenSymbol, price: number): Promise<void> {
    await this.redis.set(this.lastSeenPriceKey(token), String(price));
  }

  async getRecentPrices(token: TokenSymbol, limit: number): Promise<number[]> {
    const raw = await this.redis.get(this.recentPricesKey(token));
    if (!raw) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw) as number[];
      return parsed.filter((value) => Number.isFinite(value)).slice(-limit);
    } catch {
      return [];
    }
  }

  async setRecentPrices(token: TokenSymbol, prices: number[]): Promise<void> {
    await this.redis.set(this.recentPricesKey(token), JSON.stringify(prices));
  }

  async setCooldownUntil(token: TokenSymbol, unixMs: number): Promise<void> {
    await this.redis.set(this.cooldownKey(token), String(unixMs));
  }

  async getCooldownUntil(token: TokenSymbol): Promise<number | null> {
    const raw = await this.redis.get(this.cooldownKey(token));
    if (!raw) {
      return null;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  private positionKey(positionId: string): string {
    return `position:${positionId}`;
  }

  private openPositionsKey(token: TokenSymbol): string {
    return `positions:open:${token}`;
  }

  private lastSeenPriceKey(token: TokenSymbol): string {
    return `price:last:${token}`;
  }

  private cooldownKey(token: TokenSymbol): string {
    return `cooldown:${token}`;
  }

  private recentPricesKey(token: TokenSymbol): string {
    return `prices:recent:${token}`;
  }

  async getEma(token: TokenSymbol, period: number): Promise<number | null> {
    const raw = await this.redis.get(this.emaKey(token, period));
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  async setEma(token: TokenSymbol, period: number, value: number): Promise<void> {
    // EMA is a rolling indicator — no expiry needed, it represents current market state
    await this.redis.set(this.emaKey(token, period), String(value));
  }

  async getAtr(token: TokenSymbol, period: number): Promise<number | null> {
    const raw = await this.redis.get(this.atrKey(token, period));
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  async setAtr(token: TokenSymbol, period: number, value: number): Promise<void> {
    await this.redis.set(this.atrKey(token, period), String(value));
  }

  private emaKey(token: TokenSymbol, period: number): string {
    return `ema:${period}:${token}`;
  }

  private atrKey(token: TokenSymbol, period: number): string {
    return `atr:${period}:${token}`;
  }
}
