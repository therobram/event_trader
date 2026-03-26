import type { Position } from '../entities/position.js';
import type { PriceTickPayload, TradeSignalPayload } from '../events/domain-events.js';

export interface TradingPolicyConfig {
  takeProfitEnabled?: boolean;
  takeProfitPct: number;
  stopLossPct: number;
  entryMovePct: number;
  positionUsd?: number;
  positionSize: number;
  maxOpenPositionsPerToken: number;
  regimeFilterEnabled?: boolean;
  emaFilterEnabled?: boolean;
  emaPeriod?: number;
  slowEmaPeriod?: number;
  requireFastEmaAboveSlowEma?: boolean;
  requirePositiveEmaSlope?: boolean;
  higherTimeframeFilterEnabled?: boolean;
  higherTimeframeMinutes?: number;
  atrExitEnabled?: boolean;
  atrPeriod?: number;
  atrStopLossMultiplier?: number;
  atrTrailingMultiplier?: number;
  breakEvenEnabled?: boolean;
  breakEvenActivationAtrMultiplier?: number;
  breakEvenOffsetPct?: number;
  momentumConfirmationTicks?: number;
  volatilityLookbackTicks?: number;
  minVolatilityPct?: number;
  maxDistanceFromEmaPct?: number;
  volumeLookbackTicks?: number;
  minRelativeVolumeRatio?: number;
  benchmarkToken?: string;
  requireBenchmarkAlignment?: boolean;
  rollingHighLookbackTicks?: number;
  maxDrawdownFromRollingHighPct?: number;
  // RSI filter: don't enter when market is overbought
  rsiPeriod?: number;
  rsiOverboughtThreshold?: number;
  // Exit: ATR-based take profit (hard target, fires before trailing)
  takeProfitAtrMultiplier?: number;
  // Exit: close stale positions after N ticks (time stop)
  maxPositionAgeTicks?: number;
  // Macro regime filter: 200-day EMA — the most watched trend indicator in crypto.
  // If price < macro EMA → secular bear → no longs. Sit on hands, preserve capital.
  macroDailyEmaFilterEnabled?: boolean;
  macroDailyEmaPeriod?: number;
  // Dynamic position sizing: if > 0, position = currentCapitalUsd * positionRiskPct / 100.
  // Enables compounding — as capital grows, positions scale proportionally.
  // If 0 (default), falls back to fixed positionUsd.
  positionRiskPct?: number;
  trailingStopEnabled?: boolean;
  trailingStopActivationPct?: number;
  trailingStopDistancePct?: number;
}

export class TradingPolicy {
  constructor(private readonly config: TradingPolicyConfig) {}

  shouldEnter(input: {
    tick: PriceTickPayload;
    lastSeenPrice: number | null;
    openPositionsCount: number;
    cooldownUntil: number | null;
    nowUnixMs: number;
    triggerEventId: string;
    ema?: number | null;
    slowEma?: number | null;
    previousEma?: number | null;
    higherTimeframeEma?: number | null;
    higherTimeframeClose?: number | null;
    recentPrices?: number[];
    recentVolumes?: number[];
    benchmarkPrice?: number | null;
    benchmarkEma?: number | null;
    benchmarkSlowEma?: number | null;
    rollingHighPrice?: number | null;
    rsi?: number | null;
    macroDailyEma?: number | null;
    currentCapitalUsd?: number;
  }): TradeSignalPayload | null {
    if (input.openPositionsCount >= this.config.maxOpenPositionsPerToken) {
      return null;
    }

    if (input.cooldownUntil !== null && input.cooldownUntil > input.nowUnixMs) {
      return null;
    }

    if (input.lastSeenPrice === null) {
      return null;
    }

    // Only enter on UPWARD momentum (removes entries on downward moves)
    const pctMove = ((input.tick.price - input.lastSeenPrice) / input.lastSeenPrice) * 100;
    if (pctMove < this.config.entryMovePct) {
      return null;
    }

    // Base trend filter: price must stay above fast EMA.
    if (
      this.config.emaFilterEnabled &&
      input.ema !== null &&
      input.ema !== undefined &&
      input.tick.price <= input.ema
    ) {
      return null;
    }

    if (
      this.config.emaFilterEnabled &&
      input.ema !== null &&
      input.ema !== undefined &&
      (this.config.maxDistanceFromEmaPct ?? 0) > 0
    ) {
      const distancePct = ((input.tick.price - input.ema) / input.ema) * 100;
      if (distancePct > (this.config.maxDistanceFromEmaPct ?? 0)) {
        return null;
      }
    }

    if (
      this.config.regimeFilterEnabled &&
      this.config.requireFastEmaAboveSlowEma &&
      input.ema !== null &&
      input.ema !== undefined &&
      input.slowEma !== null &&
      input.slowEma !== undefined &&
      input.ema <= input.slowEma
    ) {
      return null;
    }

    if (
      this.config.regimeFilterEnabled &&
      this.config.requirePositiveEmaSlope &&
      input.ema !== null &&
      input.ema !== undefined &&
      input.previousEma !== null &&
      input.previousEma !== undefined &&
      input.ema <= input.previousEma
    ) {
      return null;
    }

    if (
      this.config.higherTimeframeFilterEnabled &&
      input.higherTimeframeEma !== null &&
      input.higherTimeframeEma !== undefined &&
      input.higherTimeframeClose !== null &&
      input.higherTimeframeClose !== undefined &&
      (input.tick.price <= input.higherTimeframeEma || input.higherTimeframeClose <= input.higherTimeframeEma)
    ) {
      return null;
    }

    const recentPrices = input.recentPrices ?? [];
    const momentumTicks = Math.max(0, this.config.momentumConfirmationTicks ?? 0);
    if (momentumTicks > 0) {
      if (recentPrices.length < momentumTicks + 1) {
        return null;
      }

      for (let index = recentPrices.length - momentumTicks; index < recentPrices.length; index += 1) {
        if (recentPrices[index] <= recentPrices[index - 1]) {
          return null;
        }
      }
    }

    const volatilityLookbackTicks = Math.max(0, this.config.volatilityLookbackTicks ?? 0);
    const minVolatilityPct = Math.max(0, this.config.minVolatilityPct ?? 0);
    if (volatilityLookbackTicks > 1 && minVolatilityPct > 0) {
      if (recentPrices.length < volatilityLookbackTicks) {
        return null;
      }

      const window = recentPrices.slice(-volatilityLookbackTicks);
      const low = Math.min(...window);
      const high = Math.max(...window);
      const rangePct = low <= 0 ? 0 : ((high - low) / low) * 100;
      if (rangePct < minVolatilityPct) {
        return null;
      }
    }

    const volumeLookbackTicks = Math.max(0, this.config.volumeLookbackTicks ?? 0);
    const minRelativeVolumeRatio = Math.max(0, this.config.minRelativeVolumeRatio ?? 0);
    const recentVolumes = input.recentVolumes ?? [];
    if (volumeLookbackTicks > 1 && minRelativeVolumeRatio > 0) {
      if (recentVolumes.length < volumeLookbackTicks) {
        return null;
      }

      const currentVolume = recentVolumes[recentVolumes.length - 1] ?? 0;
      const baselineWindow = recentVolumes.slice(0, -1);
      const averageVolume = baselineWindow.length === 0
        ? 0
        : baselineWindow.reduce((acc, value) => acc + value, 0) / baselineWindow.length;

      // Solo aplicar el filtro si hay datos reales de volumen.
      // averageVolume == 0 significa dataset sin columna volume → se omite el filtro.
      if (averageVolume > 0 && currentVolume / averageVolume < minRelativeVolumeRatio) {
        return null;
      }
    }

    if (
      this.config.requireBenchmarkAlignment &&
      input.tick.token !== this.config.benchmarkToken &&
      input.benchmarkPrice !== null &&
      input.benchmarkPrice !== undefined &&
      input.benchmarkEma !== null &&
      input.benchmarkEma !== undefined
    ) {
      if (input.benchmarkPrice <= input.benchmarkEma) {
        return null;
      }

      if (
        input.benchmarkSlowEma !== null &&
        input.benchmarkSlowEma !== undefined &&
        input.benchmarkEma <= input.benchmarkSlowEma
      ) {
        return null;
      }
    }

    const rollingHighLookback = Math.max(0, this.config.rollingHighLookbackTicks ?? 0);
    const maxDrawdownFromRollingHigh = Math.max(0, this.config.maxDrawdownFromRollingHighPct ?? 0);
    if (
      rollingHighLookback > 0 &&
      maxDrawdownFromRollingHigh > 0 &&
      input.rollingHighPrice !== null &&
      input.rollingHighPrice !== undefined &&
      input.rollingHighPrice > 0
    ) {
      const drawdownFromHighPct = ((input.rollingHighPrice - input.tick.price) / input.rollingHighPrice) * 100;
      if (drawdownFromHighPct >= maxDrawdownFromRollingHigh) {
        return null;
      }
    }

    // RSI overbought filter: don't buy when the asset is already overextended.
    // World-class traders never chase entries at RSI > 70 — that's buying exhaustion, not momentum.
    const rsiOverbought = this.config.rsiOverboughtThreshold ?? 0;
    if (
      rsiOverbought > 0 &&
      input.rsi !== null &&
      input.rsi !== undefined &&
      input.rsi > rsiOverbought
    ) {
      return null;
    }

    // Macro daily EMA filter: the most powerful regime filter available.
    // The 200-day MA is THE institutional trend line. Below it = bear market. No longs in bear.
    // Every major BTC crash (2018, 2022): price spent months below the 200d MA.
    // Every bull run: price stayed above it. Simple. Powerful. Zero overfitting.
    if (
      this.config.macroDailyEmaFilterEnabled &&
      input.macroDailyEma !== null &&
      input.macroDailyEma !== undefined &&
      input.tick.price <= input.macroDailyEma
    ) {
      return null;
    }

    const riskPct = this.config.positionRiskPct ?? 0;
    const effectivePositionUsd = riskPct > 0 && input.currentCapitalUsd && input.currentCapitalUsd > 0
      ? input.currentCapitalUsd * riskPct / 100
      : (this.config.positionUsd ?? 0);
    const quantity = effectivePositionUsd > 0
      ? effectivePositionUsd / input.tick.price
      : this.config.positionSize;

    if (!Number.isFinite(quantity) || quantity <= 0) {
      return null;
    }

    return {
      token: input.tick.token,
      side: 'BUY',
      price: input.tick.price,
      reason: 'ENTRY',
      quantity,
      requestedAt: input.tick.timestamp,
      triggerEventId: input.triggerEventId
    };
  }

  evaluateExit(position: Position, tick: PriceTickPayload, triggerEventId: string, positionAgeTicks?: number): TradeSignalPayload | null {
    const high = tick.high ?? tick.close ?? tick.price;
    const low = tick.low ?? tick.close ?? tick.price;
    const atr = tick.volume !== undefined ? undefined : undefined;
    void atr;
    const atrValue = (tick as PriceTickPayload & { atr?: number | null }).atr ?? null;
    const stopLossPrice = this.config.atrExitEnabled && atrValue && this.config.atrStopLossMultiplier
      ? position.entryPrice - atrValue * this.config.atrStopLossMultiplier
      : position.entryPrice * (1 - Math.abs(this.config.stopLossPct) / 100);

    const breakEvenPrice = position.entryPrice * (1 + (this.config.breakEvenOffsetPct ?? 0) / 100);
    const breakEvenArmed = Boolean(
      this.config.breakEvenEnabled &&
      atrValue &&
      this.config.breakEvenActivationAtrMultiplier &&
      position.peakPrice - position.entryPrice >= atrValue * this.config.breakEvenActivationAtrMultiplier
    );

    if (breakEvenArmed && low <= breakEvenPrice) {
      return {
        token: tick.token,
        side: 'SELL',
        price: breakEvenPrice,
        reason: 'TRAILING_STOP',
        quantity: position.quantity,
        requestedAt: tick.timestamp,
        triggerEventId,
        positionId: position.id
      };
    }

    if (low <= stopLossPrice) {
      return {
        token: tick.token,
        side: 'SELL',
        price: stopLossPrice,
        reason: 'STOP_LOSS',
        quantity: position.quantity,
        requestedAt: tick.timestamp,
        triggerEventId,
        positionId: position.id
      };
    }

    // ATR-based take profit: hard target at entry + N×ATR.
    // Lock in gains when the market gives the expected move — never expose captured profit to a reversal.
    const tpAtrMultiplier = this.config.takeProfitAtrMultiplier ?? 0;
    if (tpAtrMultiplier > 0 && atrValue && atrValue > 0) {
      const atrTakeProfitPrice = position.entryPrice + atrValue * tpAtrMultiplier;
      if (high >= atrTakeProfitPrice) {
        return {
          token: tick.token,
          side: 'SELL',
          price: atrTakeProfitPrice,
          reason: 'TAKE_PROFIT',
          quantity: position.quantity,
          requestedAt: tick.timestamp,
          triggerEventId,
          positionId: position.id
        };
      }
    }

    if (
      this.config.trailingStopEnabled &&
      this.config.trailingStopActivationPct !== undefined &&
      this.config.trailingStopDistancePct !== undefined
    ) {
      const peakPnlPct = ((position.peakPrice - position.entryPrice) / position.entryPrice) * 100;
      const trailingStopPrice = this.config.atrExitEnabled && atrValue && this.config.atrTrailingMultiplier
        ? position.peakPrice - atrValue * this.config.atrTrailingMultiplier
        : position.peakPrice * (1 - this.config.trailingStopDistancePct / 100);

      if (
        peakPnlPct >= this.config.trailingStopActivationPct &&
        low <= trailingStopPrice
      ) {
        return {
          token: tick.token,
          side: 'SELL',
          price: trailingStopPrice,
          reason: 'TRAILING_STOP',
          quantity: position.quantity,
          requestedAt: tick.timestamp,
          triggerEventId,
          positionId: position.id
        };
      }
    }

    // Time stop: close stale positions that never activated trailing/TP.
    // Capital tied in a non-performing trade is an opportunity cost — world-class bots don't hold dead weight.
    const maxAgeTicks = this.config.maxPositionAgeTicks ?? 0;
    if (maxAgeTicks > 0 && positionAgeTicks !== undefined && positionAgeTicks >= maxAgeTicks) {
      return {
        token: tick.token,
        side: 'SELL',
        price: tick.price,
        reason: 'TIME_STOP',
        quantity: position.quantity,
        requestedAt: tick.timestamp,
        triggerEventId,
        positionId: position.id
      };
    }

    const takeProfitPrice = position.entryPrice * (1 + this.config.takeProfitPct / 100);
    if ((this.config.takeProfitEnabled ?? true) && high >= takeProfitPrice) {
      return {
        token: tick.token,
        side: 'SELL',
        price: takeProfitPrice,
        reason: 'TAKE_PROFIT',
        quantity: position.quantity,
        requestedAt: tick.timestamp,
        triggerEventId,
        positionId: position.id
      };
    }

    return null;
  }
}
