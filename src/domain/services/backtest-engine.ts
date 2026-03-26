import { Position } from '../entities/position.js';
import { TradingPolicy, type TradingPolicyConfig } from './trading-policy.js';

export interface BacktestTick {
  timestamp: string;
  token: string;
  price: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
}

export interface BacktestRunConfig extends TradingPolicyConfig {
  cooldownSeconds: number;
  feeBps: number;
  slippageBps: number;
  startingCapitalUsd: number;
}

export interface BacktestTrade {
  token: string;
  side: 'BUY' | 'SELL';
  timestamp: string;
  price: number;
  quantity: number;
  reason: 'ENTRY' | 'TAKE_PROFIT' | 'STOP_LOSS' | 'TRAILING_STOP' | 'TIME_STOP';
  positionId: string;
  pnlUsd?: number;
}

export interface BacktestTokenReport {
  token: string;
  closedTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  expectancyUsd: number;
}

export interface BacktestReport {
  trades: BacktestTrade[];
  closedTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  expectancyUsd: number;
  maxDrawdownPct: number;
  endingCapitalUsd: number;
  tokenReports: BacktestTokenReport[];
}

function applyExecutionAdjustments(price: number, side: 'BUY' | 'SELL', slippageBps: number): number {
  const slippageFactor = slippageBps / 10000;
  if (side === 'BUY') {
    return price * (1 + slippageFactor);
  }
  return price * (1 - slippageFactor);
}

function applyFees(notional: number, feeBps: number): number {
  return notional * (feeBps / 10000);
}

export function calculateMaxDrawdownPct(equityCurve: number[]): number {
  if (equityCurve.length === 0) {
    return 0;
  }

  let peak = equityCurve[0];
  let maxDrawdown = 0;

  for (const equity of equityCurve) {
    if (equity > peak) {
      peak = equity;
    }

    const drawdown = peak === 0 ? 0 : ((peak - equity) / peak) * 100;
    if (drawdown > maxDrawdown) {
      maxDrawdown = drawdown;
    }
  }

  return Number(maxDrawdown.toFixed(4));
}

export function runBacktest(ticks: BacktestTick[], config: BacktestRunConfig): BacktestReport {
  const policy = new TradingPolicy(config);
  const sortedTicks = [...ticks].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const lastSeenPrice = new Map<string, number>();
  const cooldownUntilByToken = new Map<string, number>();
  const openPositionsByToken = new Map<string, Position[]>();
  const trades: BacktestTrade[] = [];
  const realizedPnlByToken = new Map<string, number>();

  let realizedPnl = 0;
  const equityCurve: number[] = [config.startingCapitalUsd];

  const fastEmaByToken = new Map<string, number>();
  const slowEmaByToken = new Map<string, number>();
  const atrByToken = new Map<string, number>();
  const higherTimeframeEmaByToken = new Map<string, number>();
  const higherTimeframeCloseByToken = new Map<string, number>();
  const higherTimeframeBucketByToken = new Map<string, { bucketStartMs: number; close: number }>();
  const recentPricesByToken = new Map<string, number[]>();
  const recentVolumesByToken = new Map<string, number[]>();
  const rollingHighByToken = new Map<string, number[]>();
  // RSI state (Wilder's smoothing, same method as ATR)
  const rsiAvgGainByToken = new Map<string, number>();
  const rsiAvgLossByToken = new Map<string, number>();
  // Macro daily EMA: secular trend filter (default 200-day)
  const macroDailyEmaByToken = new Map<string, number>();
  const macroDailyBucketByToken = new Map<string, { bucketStartMs: number; close: number }>();
  // Position age: track the tick index at which each position was opened
  const positionOpenTickByToken = new Map<string, Map<string, number>>();
  let tickIndex = 0;
  const fastEmaPeriod = config.emaPeriod ?? 20;
  const slowEmaPeriod = config.slowEmaPeriod ?? 50;
  const fastEmaK = 2 / (fastEmaPeriod + 1);
  const slowEmaK = 2 / (slowEmaPeriod + 1);
  const recentPricesLimit = Math.max(
    2,
    (config.momentumConfirmationTicks ?? 0) + 1,
    config.volatilityLookbackTicks ?? 0,
  );
  const recentVolumesLimit = Math.max(2, config.volumeLookbackTicks ?? 0);
  const rollingHighLimit = Math.max(2, config.rollingHighLookbackTicks ?? 0);
  const rsiPeriod = config.rsiPeriod ?? 14;
  const macroDailyMinutes = 1440;
  const macroDailyEmaPeriod = config.macroDailyEmaPeriod ?? 200;
  const macroDailyEmaK = 2 / (macroDailyEmaPeriod + 1);
  const benchmarkToken = config.benchmarkToken ?? 'BTCUSDT';
  const higherTimeframeMinutes = config.higherTimeframeMinutes ?? 240;
  const higherTimeframeEmaK = 2 / ((config.slowEmaPeriod ?? 50) + 1);
  const atrPeriod = config.atrPeriod ?? 14;

  for (const tick of sortedTicks) {
    tickIndex++;
    const candleClose = tick.close ?? tick.price;
    const candleHigh = tick.high ?? candleClose;
    const candleLow = tick.low ?? candleClose;
    const previousClose = lastSeenPrice.get(tick.token) ?? candleClose;
    const trueRange = Math.max(
      candleHigh - candleLow,
      Math.abs(candleHigh - previousClose),
      Math.abs(candleLow - previousClose),
    );
    const previousAtr = atrByToken.get(tick.token);
    const currentAtr = previousAtr === undefined
      ? trueRange
      : ((previousAtr * (atrPeriod - 1)) + trueRange) / atrPeriod;
    atrByToken.set(tick.token, currentAtr);

    // RSI using Wilder's smoothing (same as ATR). Measures momentum exhaustion.
    // A reading > rsiOverboughtThreshold means price ran too hard — don't chase it.
    const priceChange = candleClose - previousClose;
    const rsiGain = Math.max(0, priceChange);
    const rsiLoss = Math.max(0, -priceChange);
    const prevAvgGain = rsiAvgGainByToken.get(tick.token);
    const prevAvgLoss = rsiAvgLossByToken.get(tick.token);
    let currentRsi: number | null = null;
    if (prevAvgGain === undefined) {
      rsiAvgGainByToken.set(tick.token, rsiGain);
      rsiAvgLossByToken.set(tick.token, rsiLoss);
    } else {
      const avgGain = (prevAvgGain * (rsiPeriod - 1) + rsiGain) / rsiPeriod;
      const avgLoss = ((prevAvgLoss ?? 0) * (rsiPeriod - 1) + rsiLoss) / rsiPeriod;
      rsiAvgGainByToken.set(tick.token, avgGain);
      rsiAvgLossByToken.set(tick.token, avgLoss);
      currentRsi = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
    }
    const previousFastEma = fastEmaByToken.get(tick.token);
    const currentFastEma = previousFastEma === undefined
      ? candleClose
      : candleClose * fastEmaK + previousFastEma * (1 - fastEmaK);
    fastEmaByToken.set(tick.token, currentFastEma);

    const previousSlowEma = slowEmaByToken.get(tick.token);
    const currentSlowEma = previousSlowEma === undefined
      ? candleClose
      : candleClose * slowEmaK + previousSlowEma * (1 - slowEmaK);
    slowEmaByToken.set(tick.token, currentSlowEma);

    if (config.macroDailyEmaFilterEnabled) {
      const dailyBucketMs = Math.floor(Date.parse(tick.timestamp) / (macroDailyMinutes * 60000)) * macroDailyMinutes * 60000;
      const existingDailyBucket = macroDailyBucketByToken.get(tick.token);
      if (!existingDailyBucket || existingDailyBucket.bucketStartMs !== dailyBucketMs) {
        if (existingDailyBucket) {
          const prevDailyEma = macroDailyEmaByToken.get(tick.token);
          const nextDailyEma = prevDailyEma === undefined
            ? existingDailyBucket.close
            : existingDailyBucket.close * macroDailyEmaK + prevDailyEma * (1 - macroDailyEmaK);
          macroDailyEmaByToken.set(tick.token, nextDailyEma);
        }
        macroDailyBucketByToken.set(tick.token, { bucketStartMs: dailyBucketMs, close: candleClose });
      } else {
        existingDailyBucket.close = candleClose;
        macroDailyBucketByToken.set(tick.token, existingDailyBucket);
      }
    }

    if (config.higherTimeframeFilterEnabled) {
      const bucketStartMs = Math.floor(Date.parse(tick.timestamp) / (higherTimeframeMinutes * 60 * 1000)) * higherTimeframeMinutes * 60 * 1000;
      const existingBucket = higherTimeframeBucketByToken.get(tick.token);

      if (!existingBucket || existingBucket.bucketStartMs !== bucketStartMs) {
        if (existingBucket) {
          const previousHigherTimeframeEma = higherTimeframeEmaByToken.get(tick.token);
          const nextHigherTimeframeEma = previousHigherTimeframeEma === undefined
            ? existingBucket.close
            : existingBucket.close * higherTimeframeEmaK + previousHigherTimeframeEma * (1 - higherTimeframeEmaK);
          higherTimeframeEmaByToken.set(tick.token, nextHigherTimeframeEma);
          higherTimeframeCloseByToken.set(tick.token, existingBucket.close);
        }

        higherTimeframeBucketByToken.set(tick.token, {
          bucketStartMs,
          close: candleClose,
        });
      } else {
        existingBucket.close = candleClose;
        higherTimeframeBucketByToken.set(tick.token, existingBucket);
      }
    }

    const previousRecentPrices = recentPricesByToken.get(tick.token) ?? [];
    const recentPrices = [...previousRecentPrices, candleClose].slice(-recentPricesLimit);
    recentPricesByToken.set(tick.token, recentPrices);
    const previousRecentVolumes = recentVolumesByToken.get(tick.token) ?? [];
    const recentVolumes = [...previousRecentVolumes, tick.volume ?? 0].slice(-recentVolumesLimit);
    recentVolumesByToken.set(tick.token, recentVolumes);

    const previousRollingHighWindow = rollingHighByToken.get(tick.token) ?? [];
    const rollingHighWindow = [...previousRollingHighWindow, candleHigh].slice(-rollingHighLimit);
    rollingHighByToken.set(tick.token, rollingHighWindow);
    const rollingHighPrice = rollingHighWindow.length > 0 ? Math.max(...rollingHighWindow) : null;

    const openPositions = openPositionsByToken.get(tick.token) ?? [];
    const eventId = `${tick.token}-${tick.timestamp}`;

    const entrySignal = policy.shouldEnter({
      tick: {
        token: tick.token,
        price: candleClose,
        timestamp: tick.timestamp
      },
      lastSeenPrice: lastSeenPrice.get(tick.token) ?? null,
      openPositionsCount: openPositions.length,
      cooldownUntil: cooldownUntilByToken.get(tick.token) ?? null,
      nowUnixMs: Date.parse(tick.timestamp),
      triggerEventId: eventId,
      ema: config.emaFilterEnabled ? currentFastEma : undefined,
      slowEma: config.regimeFilterEnabled ? currentSlowEma : undefined,
      previousEma: config.regimeFilterEnabled ? previousFastEma ?? null : undefined,
      higherTimeframeEma: config.higherTimeframeFilterEnabled ? higherTimeframeEmaByToken.get(tick.token) ?? null : undefined,
      higherTimeframeClose: config.higherTimeframeFilterEnabled ? higherTimeframeCloseByToken.get(tick.token) ?? null : undefined,
      recentPrices,
      recentVolumes,
      benchmarkPrice: config.requireBenchmarkAlignment ? (lastSeenPrice.get(benchmarkToken) ?? null) : undefined,
      benchmarkEma: config.requireBenchmarkAlignment ? (fastEmaByToken.get(benchmarkToken) ?? null) : undefined,
      benchmarkSlowEma: config.requireBenchmarkAlignment ? (slowEmaByToken.get(benchmarkToken) ?? null) : undefined,
      rsi: (config.rsiOverboughtThreshold ?? 0) > 0 ? currentRsi : undefined,
      rollingHighPrice: (config.rollingHighLookbackTicks ?? 0) > 0 ? rollingHighPrice : undefined,
      macroDailyEma: config.macroDailyEmaFilterEnabled ? (macroDailyEmaByToken.get(tick.token) ?? null) : undefined,
      currentCapitalUsd: (config.positionRiskPct ?? 0) > 0
        ? config.startingCapitalUsd + realizedPnl
        : undefined,
    });

    if (entrySignal) {
      const executionPrice = applyExecutionAdjustments(entrySignal.price, 'BUY', config.slippageBps);
      const notional = executionPrice * entrySignal.quantity;
      const fees = applyFees(notional, config.feeBps);
      realizedPnl -= fees;
      realizedPnlByToken.set(tick.token, (realizedPnlByToken.get(tick.token) ?? 0) - fees);

      const position = Position.open({
        token: tick.token,
        entryPrice: executionPrice,
        quantity: entrySignal.quantity,
        openedAt: tick.timestamp
      });

      openPositions.push(position);
      openPositionsByToken.set(tick.token, openPositions);

      // Track tick index at which this position was opened (for time stop)
      const tokenAgeMap = positionOpenTickByToken.get(tick.token) ?? new Map<string, number>();
      tokenAgeMap.set(position.id, tickIndex);
      positionOpenTickByToken.set(tick.token, tokenAgeMap);

      trades.push({
        token: tick.token,
        side: 'BUY',
        timestamp: tick.timestamp,
        price: executionPrice,
        quantity: entrySignal.quantity,
        reason: entrySignal.reason,
        positionId: position.id
      });
    }

    const activePositions = openPositionsByToken.get(tick.token) ?? [];
    const remainingOpen: Position[] = [];

    for (const position of activePositions) {
      const trackedPosition = candleHigh > position.peakPrice
        ? position.withPeakPrice(candleHigh)
        : position;

      const exitSignal = policy.evaluateExit(
        trackedPosition,
        {
          token: tick.token,
          price: candleClose,
          timestamp: tick.timestamp,
          open: tick.open,
          high: candleHigh,
          low: candleLow,
          close: candleClose,
          volume: tick.volume,
          atr: currentAtr,
        },
        eventId,
        tickIndex - (positionOpenTickByToken.get(tick.token)?.get(position.id) ?? tickIndex)
      );

      if (!exitSignal) {
        remainingOpen.push(trackedPosition);
        continue;
      }

      const executionPrice = applyExecutionAdjustments(exitSignal.price, 'SELL', config.slippageBps);
      const notional = executionPrice * exitSignal.quantity;
      const sellFees = applyFees(notional, config.feeBps);

      const closedPosition = position.close(executionPrice, tick.timestamp);
      const grossPnl = (executionPrice - position.entryPrice) * position.quantity;
      const netPnl = grossPnl - sellFees;
      realizedPnl += netPnl;
      realizedPnlByToken.set(tick.token, (realizedPnlByToken.get(tick.token) ?? 0) + netPnl);

      cooldownUntilByToken.set(tick.token, Date.parse(tick.timestamp) + config.cooldownSeconds * 1000);

      trades.push({
        token: tick.token,
        side: 'SELL',
        timestamp: tick.timestamp,
        price: executionPrice,
        quantity: exitSignal.quantity,
        reason: exitSignal.reason,
        positionId: closedPosition.id,
        pnlUsd: Number(netPnl.toFixed(6))
      });
    }

    openPositionsByToken.set(tick.token, remainingOpen);
    lastSeenPrice.set(tick.token, candleClose);

    const unrealized = Array.from(openPositionsByToken.values())
      .flat()
      .reduce((acc, position) => {
        const markPrice = lastSeenPrice.get(position.token) ?? position.entryPrice;
        return acc + (markPrice - position.entryPrice) * position.quantity;
      }, 0);

    equityCurve.push(config.startingCapitalUsd + realizedPnl + unrealized);
  }

  const sells = trades.filter((trade) => trade.side === 'SELL');
  const wins = sells.filter((trade) => (trade.pnlUsd ?? 0) > 0).length;
  const losses = sells.filter((trade) => (trade.pnlUsd ?? 0) < 0).length;
  const winRate = sells.length === 0 ? 0 : (wins / sells.length) * 100;
  const expectancy = sells.length === 0 ? 0 : realizedPnl / sells.length;
  const endingCapitalUsd = config.startingCapitalUsd + realizedPnl;
  const tokenReports = Array.from(new Set(sortedTicks.map((tick) => tick.token))).map((token) => {
    const tokenSells = sells.filter((trade) => trade.token === token);
    const tokenWins = tokenSells.filter((trade) => (trade.pnlUsd ?? 0) > 0).length;
    const tokenLosses = tokenSells.filter((trade) => (trade.pnlUsd ?? 0) < 0).length;
    const tokenNetPnl = realizedPnlByToken.get(token) ?? 0;
    const tokenWinRate = tokenSells.length === 0 ? 0 : (tokenWins / tokenSells.length) * 100;
    const tokenExpectancy = tokenSells.length === 0 ? 0 : tokenNetPnl / tokenSells.length;

    return {
      token,
      closedTrades: tokenSells.length,
      wins: tokenWins,
      losses: tokenLosses,
      winRatePct: Number(tokenWinRate.toFixed(2)),
      netPnlUsd: Number(tokenNetPnl.toFixed(6)),
      expectancyUsd: Number(tokenExpectancy.toFixed(6))
    };
  });

  return {
    trades,
    closedTrades: sells.length,
    wins,
    losses,
    winRatePct: Number(winRate.toFixed(2)),
    netPnlUsd: Number(realizedPnl.toFixed(6)),
    expectancyUsd: Number(expectancy.toFixed(6)),
    maxDrawdownPct: calculateMaxDrawdownPct(equityCurve),
    endingCapitalUsd: Number(endingCapitalUsd.toFixed(6)),
    tokenReports
  };
}
