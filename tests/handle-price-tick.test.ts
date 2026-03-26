import test from 'node:test';
import assert from 'node:assert/strict';
import { HandlePriceTickUseCase } from '../src/application/use-cases/handle-price-tick.js';
import { TradingPolicy } from '../src/domain/services/trading-policy.js';
import { EventTypes, type EventEnvelope, type PriceTickPayload } from '../src/domain/events/domain-events.js';
import { Position } from '../src/domain/entities/position.js';
import type { TradeDecisionAdvisor } from '../src/application/ports/trade-decision-advisor.js';

class FakeEventBus {
  public published: Array<{ type: string; payload: unknown }> = [];

  async publish(type: string, event: { payload: unknown }): Promise<void> {
    this.published.push({ type, payload: event.payload });
  }

  async subscribe(): Promise<void> {
    return;
  }
}

class FakeRepos {
  public seen = new Set<string>();
  public prices = new Map<string, number>();
  public cooldowns = new Map<string, number>();
  public locks = new Map<string, string>();
  public positions = new Map<string, Position[]>();
  public emas = new Map<string, number>();
  public atrs = new Map<string, number>();
  public recentPrices = new Map<string, number[]>();

  async save(position: Position): Promise<void> {
    const list = this.positions.get(position.token) ?? [];
    const idx = list.findIndex((p) => p.id === position.id);
    if (idx >= 0) {
      list[idx] = position;
    } else {
      list.push(position);
    }
    this.positions.set(position.token, list.filter((p) => p.status === 'OPEN'));
  }

  async findById(): Promise<Position | null> {
    return null;
  }

  async getOpenPositions(token: string): Promise<Position[]> {
    return [...(this.positions.get(token) ?? [])];
  }

  async getLastSeenPrice(token: string): Promise<number | null> {
    return this.prices.get(token) ?? null;
  }

  async setLastSeenPrice(token: string, price: number): Promise<void> {
    this.prices.set(token, price);
  }

  async setCooldownUntil(token: string, unixMs: number): Promise<void> {
    this.cooldowns.set(token, unixMs);
  }

  async getCooldownUntil(token: string): Promise<number | null> {
    return this.cooldowns.get(token) ?? null;
  }

  async getEma(token: string, period: number): Promise<number | null> {
    return this.emas.get(`${token}:${period}`) ?? null;
  }

  async setEma(token: string, period: number, value: number): Promise<void> {
    this.emas.set(`${token}:${period}`, value);
  }

  async getAtr(token: string, period: number): Promise<number | null> {
    return this.atrs.get(`${token}:${period}`) ?? null;
  }

  async setAtr(token: string, period: number, value: number): Promise<void> {
    this.atrs.set(`${token}:${period}`, value);
  }

  async getRecentPrices(token: string, limit: number): Promise<number[]> {
    return (this.recentPrices.get(token) ?? []).slice(-limit);
  }

  async setRecentPrices(token: string, prices: number[]): Promise<void> {
    this.recentPrices.set(token, prices);
  }

  async hasSeen(scope: string, id: string): Promise<boolean> {
    return this.seen.has(`${scope}:${id}`);
  }

  async markSeen(scope: string, id: string): Promise<void> {
    this.seen.add(`${scope}:${id}`);
  }

  async acquire(key: string): Promise<string | null> {
    if (this.locks.has(key)) {
      return null;
    }
    const token = `owner-${key}`;
    this.locks.set(key, token);
    return token;
  }

  async release(key: string): Promise<void> {
    this.locks.delete(key);
  }
}

class FakeAdvisor implements TradeDecisionAdvisor {
  constructor(private readonly allow: boolean) {}

  async evaluateEntry(): Promise<{ allow: boolean; confidence: number; reason: string }> {
    return {
      allow: this.allow,
      confidence: this.allow ? 0.9 : 0.2,
      reason: this.allow ? 'approved' : 'rejected',
    };
  }
}

test('HandlePriceTick publishes TradeSignal when entry condition is met', async () => {
  const bus = new FakeEventBus();
  const repos = new FakeRepos();

  const useCase = new HandlePriceTickUseCase(
    bus,
    repos,
    repos,
    repos,
    repos,
    new TradingPolicy({
      takeProfitPct: 1.5,
      stopLossPct: 1,
      entryMovePct: 0.3,
      positionSize: 1,
      maxOpenPositionsPerToken: 2
    }),
    undefined,
  );

  await repos.setLastSeenPrice('SOLUSDT', 100);

  const event: EventEnvelope<PriceTickPayload> = {
    eventId: 'evt-1',
    type: EventTypes.MarketPriceTick,
    occurredAt: '2026-03-24T00:00:00.000Z',
    source: 'test',
    payload: {
      token: 'SOLUSDT',
      price: 101,
      timestamp: '2026-03-24T00:00:00.000Z'
    }
  };

  await useCase.execute(event);

  const signals = bus.published.filter((e) => e.type === EventTypes.TradeSignal);
  assert.equal(signals.length, 1);
});

test('HandlePriceTick does not publish TradeSignal when AI advisor rejects entry', async () => {
  const bus = new FakeEventBus();
  const repos = new FakeRepos();

  const useCase = new HandlePriceTickUseCase(
    bus,
    repos,
    repos,
    repos,
    repos,
    new TradingPolicy({
      takeProfitPct: 1.5,
      stopLossPct: 1,
      entryMovePct: 0.3,
      positionSize: 1,
      maxOpenPositionsPerToken: 2
    }),
    new FakeAdvisor(false),
  );

  await repos.setLastSeenPrice('SOLUSDT', 100);

  const event: EventEnvelope<PriceTickPayload> = {
    eventId: 'evt-2',
    type: EventTypes.MarketPriceTick,
    occurredAt: '2026-03-24T00:00:00.000Z',
    source: 'test',
    payload: {
      token: 'SOLUSDT',
      price: 101,
      timestamp: '2026-03-24T00:00:00.000Z'
    }
  };

  await useCase.execute(event);

  const signals = bus.published.filter((e) => e.type === EventTypes.TradeSignal);
  const alerts = bus.published.filter((e) => e.type === EventTypes.AlertRaised);
  assert.equal(signals.length, 0);
  assert.equal(alerts.length, 1);
});
