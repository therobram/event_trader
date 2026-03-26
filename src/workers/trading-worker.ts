import { env } from '../infrastructure/config/env.js';
import { createRedisClients } from '../infrastructure/redis/redis-client.js';
import { RedisEventBus } from '../infrastructure/event-bus/redis-event-bus.js';
import {
  EventTypes,
  type PriceTickPayload,
  type TradeSignalPayload
} from '../domain/events/domain-events.js';
import { RedisPositionRepository } from '../infrastructure/repositories/redis-position-repository.js';
import { RedisIdempotencyRepository } from '../infrastructure/repositories/redis-idempotency-repository.js';
import { RedisLockRepository } from '../infrastructure/repositories/redis-lock-repository.js';
import { TradingPolicy } from '../domain/services/trading-policy.js';
import { RiskManager } from '../domain/services/risk-manager.js';
import { HandlePriceTickUseCase } from '../application/use-cases/handle-price-tick.js';
import { ExecuteTradeSignalUseCase } from '../application/use-cases/execute-trade-signal.js';
import { SolanaAdapter } from '../infrastructure/adapters/solana/solana-adapter.js';
import { RedisRiskRepository } from '../infrastructure/repositories/redis-risk-repository.js';
import { GeminiTradeDecisionAdvisor } from '../infrastructure/adapters/ai/gemini-trade-decision-advisor.js';
import { CustomHttpTradeDecisionAdvisor } from '../infrastructure/adapters/ai/custom-http-trade-decision-advisor.js';
import type { TradeDecisionAdvisor } from '../application/ports/trade-decision-advisor.js';

function createTradeDecisionAdvisor(): TradeDecisionAdvisor | undefined {
  if (!env.aiDecisionEnabled) {
    return undefined;
  }

  if (env.aiProvider === 'custom' && env.aiApiUrl) {
    return new CustomHttpTradeDecisionAdvisor(
      env.aiApiUrl,
      env.aiTimeoutMs,
      env.aiFailOpen,
      env.aiMinConfidence,
      env.aiApiKey || undefined,
    );
  }

  if (env.aiProvider === 'gemini' && env.aiApiKey) {
    return new GeminiTradeDecisionAdvisor(
      env.aiApiKey,
      env.aiModel,
      env.aiTimeoutMs,
      env.aiMinConfidence,
      env.aiFailOpen,
      env.aiApiUrl || undefined,
    );
  }

  return undefined;
}

async function main(): Promise<void> {
  const { commandClient, publisherClient, subscriberClient } = await createRedisClients(env.redisUrl);
  const eventBus = new RedisEventBus(publisherClient, subscriberClient);
  const allowedTokens = new Set(env.tradeTokens);

  const positionRepository = new RedisPositionRepository(commandClient);
  const idempotencyRepository = new RedisIdempotencyRepository(commandClient);
  const lockRepository = new RedisLockRepository(commandClient);
  const riskRepository = new RedisRiskRepository(commandClient);
  const riskManager = new RiskManager({
    maxDailyLossUsd: env.maxDailyLossUsd,
    maxConcurrentExposureUsd: env.maxConcurrentExposureUsd,
    circuitBreakerMinutes: env.circuitBreakerMinutes
  });

  const policy = new TradingPolicy({
    takeProfitEnabled: env.takeProfitEnabled,
    takeProfitPct: env.takeProfitPct,
    stopLossPct: env.stopLossPct,
    entryMovePct: env.entryMovePct,
    positionUsd: env.positionUsd,
    positionSize: env.positionSize,
    maxOpenPositionsPerToken: env.maxOpenPositionsPerToken,
    emaFilterEnabled: env.emaFilterEnabled,
    emaPeriod: env.emaPeriod,
    regimeFilterEnabled: env.regimeFilterEnabled,
    higherTimeframeFilterEnabled: env.higherTimeframeFilterEnabled,
    higherTimeframeMinutes: env.higherTimeframeMinutes,
    atrExitEnabled: env.atrExitEnabled,
    atrPeriod: env.atrPeriod,
    atrStopLossMultiplier: env.atrStopLossMultiplier,
    atrTrailingMultiplier: env.atrTrailingMultiplier,
    breakEvenEnabled: env.breakEvenEnabled,
    breakEvenActivationAtrMultiplier: env.breakEvenActivationAtrMultiplier,
    breakEvenOffsetPct: env.breakEvenOffsetPct,
    slowEmaPeriod: env.slowEmaPeriod,
    requireFastEmaAboveSlowEma: env.requireFastEmaAboveSlowEma,
    requirePositiveEmaSlope: env.requirePositiveEmaSlope,
    momentumConfirmationTicks: env.momentumConfirmationTicks,
    volatilityLookbackTicks: env.volatilityLookbackTicks,
    minVolatilityPct: env.minVolatilityPct,
    maxDistanceFromEmaPct: env.maxDistanceFromEmaPct,
    volumeLookbackTicks: env.volumeLookbackTicks,
    minRelativeVolumeRatio: env.minRelativeVolumeRatio,
    benchmarkToken: env.benchmarkToken,
    requireBenchmarkAlignment: env.requireBenchmarkAlignment,
    trailingStopEnabled: env.trailingStopEnabled,
    trailingStopActivationPct: env.trailingStopActivationPct,
    trailingStopDistancePct: env.trailingStopDistancePct
  });

  const handleTickUseCase = new HandlePriceTickUseCase(
    eventBus,
    positionRepository,
    positionRepository,
    lockRepository,
    idempotencyRepository,
    policy,
    createTradeDecisionAdvisor(),
    {
      fastEmaEnabled: env.emaFilterEnabled || env.regimeFilterEnabled,
      fastEmaPeriod: env.emaPeriod,
      slowEmaPeriod: env.regimeFilterEnabled ? env.slowEmaPeriod : undefined,
      atrPeriod: env.atrExitEnabled || env.breakEvenEnabled ? env.atrPeriod : undefined,
      recentPricesLimit: Math.max(2, env.momentumConfirmationTicks + 1, env.volatilityLookbackTicks)
    }
  );

  const executeTradeSignalUseCase = new ExecuteTradeSignalUseCase(
    eventBus,
    positionRepository,
    positionRepository,
    lockRepository,
    idempotencyRepository,
    riskRepository,
    riskManager,
    new SolanaAdapter({
      rpcUrl: env.solanaRpcUrl,
      privateKey: env.solanaPrivateKey
    }),
    env.cooldownSeconds
  );

  await eventBus.subscribe<PriceTickPayload>(EventTypes.MarketPriceTick, async (event) => {
    if (!allowedTokens.has(event.payload.token)) {
      return;
    }
    await handleTickUseCase.execute(event);
  });

  await eventBus.subscribe<TradeSignalPayload>(EventTypes.TradeSignal, async (event) => {
    if (!allowedTokens.has(event.payload.token)) {
      return;
    }
    await executeTradeSignalUseCase.execute(event);
  });

  console.log(
    `[trading-worker] subscribed to MarketPriceTick and TradeSignal events (tokens=${env.tradeTokens.join(',')}, maxPositions=${env.maxOpenPositionsPerToken}, maxDailyLossUsd=${env.maxDailyLossUsd}, maxExposureUsd=${env.maxConcurrentExposureUsd})`
  );
}

main().catch((error) => {
  console.error('[trading-worker] fatal error', error);
  process.exit(1);
});
