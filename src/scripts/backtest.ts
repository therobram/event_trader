import { readFile } from 'node:fs/promises';
import { env } from '../infrastructure/config/env.js';
import { runBacktest, type BacktestTick } from '../domain/services/backtest-engine.js';

function parseCsv(content: string): BacktestTick[] {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    return [];
  }

  const header = lines[0].split(',').map((value) => value.trim().toLowerCase());
  const timestampIdx = header.indexOf('timestamp');
  const tokenIdx = header.indexOf('token');
  const priceIdx = header.indexOf('price');
  const openIdx = header.indexOf('open');
  const highIdx = header.indexOf('high');
  const lowIdx = header.indexOf('low');
  const closeIdx = header.indexOf('close');
  const volumeIdx = header.indexOf('volume');

  if (timestampIdx === -1 || tokenIdx === -1 || priceIdx === -1) {
    throw new Error('CSV must include columns: timestamp,token,price');
  }

  return lines.slice(1).map((line) => {
    const parts = line.split(',');
    const timestamp = parts[timestampIdx]?.trim();
    const token = parts[tokenIdx]?.trim();
    const priceRaw = (priceIdx === -1 ? parts[closeIdx] : parts[priceIdx])?.trim();
    const price = Number(priceRaw);

    if (!timestamp || !token || !Number.isFinite(price)) {
      throw new Error(`Invalid CSV row: ${line}`);
    }

    return {
      timestamp,
      token,
      price,
      open: openIdx === -1 ? undefined : Number(parts[openIdx]?.trim()),
      high: highIdx === -1 ? undefined : Number(parts[highIdx]?.trim()),
      low: lowIdx === -1 ? undefined : Number(parts[lowIdx]?.trim()),
      close: closeIdx === -1 ? price : Number(parts[closeIdx]?.trim()),
      volume: volumeIdx === -1 ? undefined : Number(parts[volumeIdx]?.trim()),
    };
  });
}

async function main(): Promise<void> {
  const filePath = process.argv[2] ?? 'data/backtest-sample.csv';
  const feeBps = Number(process.argv[3] ?? 5);
  const slippageBps = Number(process.argv[4] ?? 3);
  const startingCapitalUsd = Number(process.argv[5] ?? 10000);
  const tokenFilter = process.argv[6]
    ? process.argv[6].split(',').map((token) => token.trim()).filter(Boolean)
    : env.tradeTokens;

  const csv = await readFile(filePath, 'utf-8');
  const ticks = parseCsv(csv).filter((tick) => tokenFilter.includes(tick.token));

  const report = runBacktest(ticks, {
    takeProfitEnabled: env.takeProfitEnabled,
    takeProfitPct: env.takeProfitPct,
    stopLossPct: env.stopLossPct,
    entryMovePct: env.entryMovePct,
    positionUsd: env.positionUsd,
    positionSize: env.positionSize,
    maxOpenPositionsPerToken: env.maxOpenPositionsPerToken,
    cooldownSeconds: env.cooldownSeconds,
    higherTimeframeFilterEnabled: env.higherTimeframeFilterEnabled,
    higherTimeframeMinutes: env.higherTimeframeMinutes,
    atrExitEnabled: env.atrExitEnabled,
    atrPeriod: env.atrPeriod,
    atrStopLossMultiplier: env.atrStopLossMultiplier,
    atrTrailingMultiplier: env.atrTrailingMultiplier,
    breakEvenEnabled: env.breakEvenEnabled,
    breakEvenActivationAtrMultiplier: env.breakEvenActivationAtrMultiplier,
    breakEvenOffsetPct: env.breakEvenOffsetPct,
    emaFilterEnabled: env.emaFilterEnabled,
    emaPeriod: env.emaPeriod,
    regimeFilterEnabled: env.regimeFilterEnabled,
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
    rollingHighLookbackTicks: env.rollingHighLookbackTicks,
    maxDrawdownFromRollingHighPct: env.maxDrawdownFromRollingHighPct,
    rsiPeriod: env.rsiPeriod,
    rsiOverboughtThreshold: env.rsiOverboughtThreshold,
    takeProfitAtrMultiplier: env.takeProfitAtrMultiplier,
    maxPositionAgeTicks: env.maxPositionAgeTicks,
    macroDailyEmaFilterEnabled: env.macroDailyEmaFilterEnabled,
    macroDailyEmaPeriod: env.macroDailyEmaPeriod,
    positionRiskPct: env.positionRiskPct,
    trailingStopEnabled: env.trailingStopEnabled,
    trailingStopActivationPct: env.trailingStopActivationPct,
    trailingStopDistancePct: env.trailingStopDistancePct,
    feeBps,
    slippageBps,
    startingCapitalUsd
  });

  console.log('[backtest] completed');
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error('[backtest] fatal error', error);
  process.exit(1);
});
