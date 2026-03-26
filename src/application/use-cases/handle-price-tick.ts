import { randomUUID } from 'node:crypto';
import type { EventBus } from '../ports/event-bus.js';
import {
  EventTypes,
  type EventEnvelope,
  type PriceTickPayload,
  type TradeSignalPayload
} from '../../domain/events/domain-events.js';
import type {
  CooldownRepository,
  IdempotencyRepository,
  LockRepository,
  PositionRepository
} from '../../domain/repositories/position-repository.js';
import { TradingPolicy } from '../../domain/services/trading-policy.js';
import type { TradeDecisionAdvisor } from '../ports/trade-decision-advisor.js';

export class HandlePriceTickUseCase {
  constructor(
    private readonly eventBus: EventBus,
    private readonly positionRepository: PositionRepository,
    private readonly cooldownRepository: CooldownRepository,
    private readonly lockRepository: LockRepository,
    private readonly idempotencyRepository: IdempotencyRepository,
    private readonly tradingPolicy: TradingPolicy,
    private readonly tradeDecisionAdvisor?: TradeDecisionAdvisor,
    private readonly indicatorConfig?: {
      fastEmaEnabled: boolean;
      fastEmaPeriod: number;
      slowEmaPeriod?: number;
      atrPeriod?: number;
      recentPricesLimit: number;
    }
  ) {}

  async execute(event: EventEnvelope<PriceTickPayload>): Promise<void> {
    const scope = 'price-tick';
    const alreadySeen = await this.idempotencyRepository.hasSeen(scope, event.eventId);
    if (alreadySeen) {
      return;
    }

    const lockKey = `lock:price:${event.payload.token}`;
    const lockOwner = await this.lockRepository.acquire(lockKey, 4000);
    if (!lockOwner) {
      return;
    }

    try {
      const openPositions = await this.positionRepository.getOpenPositions(event.payload.token);
      const lastSeenPrice = await this.positionRepository.getLastSeenPrice(event.payload.token);
      const cooldownUntil = await this.cooldownRepository.getCooldownUntil(event.payload.token);
      const recentPricesLimit = this.indicatorConfig?.recentPricesLimit ?? 2;
      const recentPrices = await this.positionRepository.getRecentPrices(event.payload.token, recentPricesLimit);
      const nextRecentPrices = [...recentPrices, event.payload.price].slice(-recentPricesLimit);

      let ema: number | null = null;
      let previousEma: number | null = null;
      let slowEma: number | null = null;
      let atr: number | null = null;

      if (this.indicatorConfig?.fastEmaEnabled) {
        const fastPeriod = this.indicatorConfig.fastEmaPeriod;
        const fastK = 2 / (fastPeriod + 1);
        previousEma = await this.positionRepository.getEma(event.payload.token, fastPeriod);
        ema = previousEma === null ? event.payload.price : previousEma * (1 - fastK) + event.payload.price * fastK;
        await this.positionRepository.setEma(event.payload.token, fastPeriod, ema);

        if (this.indicatorConfig.slowEmaPeriod) {
          const slowPeriod = this.indicatorConfig.slowEmaPeriod;
          const slowK = 2 / (slowPeriod + 1);
          const previousSlowEma = await this.positionRepository.getEma(event.payload.token, slowPeriod);
          slowEma = previousSlowEma === null ? event.payload.price : previousSlowEma * (1 - slowK) + event.payload.price * slowK;
          await this.positionRepository.setEma(event.payload.token, slowPeriod, slowEma);
        }
      }

      if (this.indicatorConfig?.atrPeriod) {
        const atrPeriod = this.indicatorConfig.atrPeriod;
        const previousClose = lastSeenPrice ?? event.payload.close ?? event.payload.price;
        const high = event.payload.high ?? event.payload.close ?? event.payload.price;
        const low = event.payload.low ?? event.payload.close ?? event.payload.price;
        const trueRange = Math.max(
          high - low,
          Math.abs(high - previousClose),
          Math.abs(low - previousClose),
        );
        const previousAtr = await this.positionRepository.getAtr(event.payload.token, atrPeriod);
        atr = previousAtr === null ? trueRange : ((previousAtr * (atrPeriod - 1)) + trueRange) / atrPeriod;
        await this.positionRepository.setAtr(event.payload.token, atrPeriod, atr);
      }

      await this.positionRepository.setRecentPrices(event.payload.token, nextRecentPrices);

      const maybeEntry = this.tradingPolicy.shouldEnter({
        tick: event.payload,
        lastSeenPrice,
        openPositionsCount: openPositions.length,
        cooldownUntil,
        nowUnixMs: Date.now(),
        triggerEventId: event.eventId,
        ema,
        slowEma,
        previousEma,
        higherTimeframeEma: null,
        higherTimeframeClose: null,
        recentPrices: nextRecentPrices
      });

      if (maybeEntry) {
        const aiDecision = this.tradeDecisionAdvisor
          ? await this.tradeDecisionAdvisor.evaluateEntry({
              token: event.payload.token,
              timestamp: event.payload.timestamp,
              price: event.payload.price,
              lastSeenPrice,
              ema,
              slowEma,
              previousEma,
              higherTimeframeEma: null,
              recentPrices: nextRecentPrices,
              open: event.payload.open,
              high: event.payload.high,
              low: event.payload.low,
              close: event.payload.close,
              volume: event.payload.volume,
            })
          : { allow: true };

        if (aiDecision.allow) {
          await this.publishSignal(maybeEntry);
        } else {
          await this.eventBus.publish(EventTypes.AlertRaised, {
            eventId: randomUUID(),
            type: EventTypes.AlertRaised,
            occurredAt: new Date().toISOString(),
            source: 'trading-worker.ai-filter',
            payload: {
              level: 'INFO',
              message: `AI blocked entry for ${event.payload.token}`,
              metadata: {
                token: event.payload.token,
                confidence: aiDecision.confidence ?? 0,
                reason: aiDecision.reason ?? 'AI rejected the trade',
              },
            },
          });
        }
      }

      for (const position of openPositions) {
        const trackedPosition = (event.payload.high ?? event.payload.close ?? event.payload.price) > position.peakPrice
          ? position.withPeakPrice(event.payload.high ?? event.payload.close ?? event.payload.price)
          : position;

        if (trackedPosition !== position) {
          await this.positionRepository.save(trackedPosition);
        }

        const maybeExit = this.tradingPolicy.evaluateExit(
          trackedPosition,
          {
            ...event.payload,
            atr: atr ?? undefined,
          },
          event.eventId,
        );
        if (maybeExit) {
          await this.publishSignal(maybeExit);
        }
      }

      await this.positionRepository.setLastSeenPrice(event.payload.token, event.payload.close ?? event.payload.price);
      await this.idempotencyRepository.markSeen(scope, event.eventId, 3600);
    } finally {
      await this.lockRepository.release(lockKey, lockOwner);
    }
  }

  private async publishSignal(payload: TradeSignalPayload): Promise<void> {
    await this.eventBus.publish(EventTypes.TradeSignal, {
      eventId: randomUUID(),
      type: EventTypes.TradeSignal,
      occurredAt: new Date().toISOString(),
      source: 'trading-worker.policy',
      payload
    });
  }
}
