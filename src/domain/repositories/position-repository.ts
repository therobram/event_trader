import type { TokenSymbol } from '../events/domain-events.js';
import type { Position } from '../entities/position.js';

export interface PositionRepository {
  save(position: Position): Promise<void>;
  findById(positionId: string): Promise<Position | null>;
  getOpenPositions(token: TokenSymbol): Promise<Position[]>;
  getLastSeenPrice(token: TokenSymbol): Promise<number | null>;
  setLastSeenPrice(token: TokenSymbol, price: number): Promise<void>;
  getEma(token: TokenSymbol, period: number): Promise<number | null>;
  setEma(token: TokenSymbol, period: number, value: number): Promise<void>;
  getAtr(token: TokenSymbol, period: number): Promise<number | null>;
  setAtr(token: TokenSymbol, period: number, value: number): Promise<void>;
  getRecentPrices(token: TokenSymbol, limit: number): Promise<number[]>;
  setRecentPrices(token: TokenSymbol, prices: number[]): Promise<void>;
}

export interface CooldownRepository {
  setCooldownUntil(token: TokenSymbol, unixMs: number): Promise<void>;
  getCooldownUntil(token: TokenSymbol): Promise<number | null>;
}

export interface IdempotencyRepository {
  hasSeen(scope: string, id: string): Promise<boolean>;
  markSeen(scope: string, id: string, ttlSeconds: number): Promise<void>;
}

export interface LockRepository {
  acquire(key: string, ttlMs: number): Promise<string | null>;
  release(key: string, ownerToken: string): Promise<void>;
}

export interface RiskRepository {
  getDailyRealizedPnlUsd(dateKey: string): Promise<number>;
  addDailyRealizedPnlUsd(dateKey: string, pnlUsd: number): Promise<number>;
  getOpenExposureUsd(): Promise<number>;
  addOpenExposureUsd(deltaUsd: number): Promise<number>;
  setCircuitBreakerUntil(unixMs: number): Promise<void>;
  getCircuitBreakerUntil(): Promise<number | null>;
}
