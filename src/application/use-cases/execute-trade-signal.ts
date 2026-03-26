import { randomUUID } from 'node:crypto';
import type { EventBus } from '../ports/event-bus.js';
import { Position } from '../../domain/entities/position.js';
import {
  EventTypes,
  type EventEnvelope,
  type TradeExecutedPayload,
  type TradeSignalPayload
} from '../../domain/events/domain-events.js';
import type {
  CooldownRepository,
  IdempotencyRepository,
  LockRepository,
  PositionRepository,
  RiskRepository
} from '../../domain/repositories/position-repository.js';
import { RiskManager } from '../../domain/services/risk-manager.js';

export interface TradeExecutor {
  executeSwap(input: {
    token: string;
    side: 'BUY' | 'SELL';
    quantity: number;
    expectedPrice: number;
  }): Promise<{ txHash: string }>;
}

export class ExecuteTradeSignalUseCase {
  constructor(
    private readonly eventBus: EventBus,
    private readonly positionRepository: PositionRepository,
    private readonly cooldownRepository: CooldownRepository,
    private readonly lockRepository: LockRepository,
    private readonly idempotencyRepository: IdempotencyRepository,
    private readonly riskRepository: RiskRepository,
    private readonly riskManager: RiskManager,
    private readonly tradeExecutor: TradeExecutor,
    private readonly cooldownSeconds: number
  ) {}

  async execute(event: EventEnvelope<TradeSignalPayload>): Promise<void> {
    const scope = 'trade-signal';
    const alreadySeen = await this.idempotencyRepository.hasSeen(scope, event.eventId);
    if (alreadySeen) {
      return;
    }

    const lockKey = `lock:execution:${event.payload.token}`;
    const lockOwner = await this.lockRepository.acquire(lockKey, 5000);
    if (!lockOwner) {
      return;
    }

    try {
      if (event.payload.side === 'BUY') {
        const nowUnixMs = Date.now();
        const dateKey = new Date(nowUnixMs).toISOString().slice(0, 10);
        const snapshot = {
          dailyRealizedPnlUsd: await this.riskRepository.getDailyRealizedPnlUsd(dateKey),
          openExposureUsd: await this.riskRepository.getOpenExposureUsd(),
          circuitBreakerUntil: await this.riskRepository.getCircuitBreakerUntil(),
          nowUnixMs
        };

        const requestedNotional = event.payload.quantity * event.payload.price;
        const decision = this.riskManager.evaluateEntry(snapshot, requestedNotional);

        if (!decision.allowed) {
          if (decision.shouldSetCircuitBreaker && decision.circuitBreakerUntil) {
            await this.riskRepository.setCircuitBreakerUntil(decision.circuitBreakerUntil);
          }
          await this.idempotencyRepository.markSeen(scope, event.eventId, 3600);
          return;
        }
      }

      const execution = await this.tradeExecutor.executeSwap({
        token: event.payload.token,
        side: event.payload.side,
        quantity: event.payload.quantity,
        expectedPrice: event.payload.price
      });

      let positionId = event.payload.positionId;
      if (event.payload.side === 'BUY') {
        await this.riskRepository.addOpenExposureUsd(event.payload.quantity * event.payload.price);
        const position = Position.open({
          token: event.payload.token,
          entryPrice: event.payload.price,
          quantity: event.payload.quantity,
          openedAt: event.payload.requestedAt
        });
        await this.positionRepository.save(position);
        positionId = position.id;
      }

      if (event.payload.side === 'SELL') {
        const targetId = event.payload.positionId;
        const openPositions = await this.positionRepository.getOpenPositions(event.payload.token);
        const targetPosition =
          openPositions.find((position) => position.id === targetId) ?? openPositions[0] ?? null;

        if (!targetPosition) {
          await this.idempotencyRepository.markSeen(scope, event.eventId, 3600);
          return;
        }

        const closedPosition = targetPosition.close(event.payload.price, new Date().toISOString());
        await this.positionRepository.save(closedPosition);
        positionId = closedPosition.id;

        const realizedPnlUsd = (event.payload.price - targetPosition.entryPrice) * targetPosition.quantity;
        const dateKey = new Date().toISOString().slice(0, 10);
        const dailyPnl = await this.riskRepository.addDailyRealizedPnlUsd(dateKey, realizedPnlUsd);
        await this.riskRepository.addOpenExposureUsd(-Math.abs(targetPosition.entryPrice * targetPosition.quantity));

        const nowUnixMs = Date.now();
        const snapshot = {
          dailyRealizedPnlUsd: dailyPnl,
          openExposureUsd: await this.riskRepository.getOpenExposureUsd(),
          circuitBreakerUntil: await this.riskRepository.getCircuitBreakerUntil(),
          nowUnixMs
        };
        const decision = this.riskManager.evaluateEntry(snapshot, 0);
        if (decision.shouldSetCircuitBreaker && decision.circuitBreakerUntil) {
          await this.riskRepository.setCircuitBreakerUntil(decision.circuitBreakerUntil);
        }

        const cooldownUntil = Date.now() + this.cooldownSeconds * 1000;
        await this.cooldownRepository.setCooldownUntil(event.payload.token, cooldownUntil);
      }

      if (!positionId) {
        throw new Error('PositionId is required after trade execution.');
      }

      const executedPayload: TradeExecutedPayload = {
        token: event.payload.token,
        side: event.payload.side,
        price: event.payload.price,
        quantity: event.payload.quantity,
        executedAt: new Date().toISOString(),
        executionId: randomUUID(),
        reason: event.payload.reason,
        positionId,
        triggerEventId: event.payload.triggerEventId,
        txHash: execution.txHash
      };

      await this.eventBus.publish(EventTypes.TradeExecuted, {
        eventId: randomUUID(),
        type: EventTypes.TradeExecuted,
        occurredAt: new Date().toISOString(),
        source: 'trading-worker.execution',
        payload: executedPayload
      });

      await this.idempotencyRepository.markSeen(scope, event.eventId, 3600);
    } finally {
      await this.lockRepository.release(lockKey, lockOwner);
    }
  }
}
