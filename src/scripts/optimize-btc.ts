import { readFile } from 'node:fs/promises';
import { runBacktest, type BacktestRunConfig, type BacktestTick } from '../domain/services/backtest-engine.js';

interface CandidateResult {
  config: BacktestRunConfig;
  validationNetPnlUsd: number;
  validationWinRatePct: number;
  validationClosedTrades: number;
  validationMaxDrawdownPct: number;
  fullPeriodNetPnlUsd: number;
  fullPeriodWinRatePct: number;
  fullPeriodClosedTrades: number;
  fullPeriodMaxDrawdownPct: number;
}

function parseCsv(content: string): BacktestTick[] {
  const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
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

  return lines.slice(1).map((line) => {
    const parts = line.split(',');
    const priceRaw = (priceIdx === -1 ? parts[closeIdx] : parts[priceIdx])?.trim();
    return {
      timestamp: parts[timestampIdx]?.trim() ?? '',
      token: parts[tokenIdx]?.trim() ?? '',
      price: Number(priceRaw),
      open: openIdx === -1 ? undefined : Number(parts[openIdx]?.trim()),
      high: highIdx === -1 ? undefined : Number(parts[highIdx]?.trim()),
      low: lowIdx === -1 ? undefined : Number(parts[lowIdx]?.trim()),
      close: closeIdx === -1 ? Number(priceRaw) : Number(parts[closeIdx]?.trim()),
      volume: volumeIdx === -1 ? undefined : Number(parts[volumeIdx]?.trim()),
    };
  }).filter((tick) => tick.timestamp && tick.token && Number.isFinite(tick.price));
}

function createWalkForwardSlices(ticks: BacktestTick[]): Array<{ validation: BacktestTick[] }> {
  const segment = Math.floor(ticks.length / 6);
  if (segment < 50) {
    throw new Error('Not enough ticks for walk-forward optimization');
  }
  return [
    { validation: ticks.slice(segment * 3, segment * 4) },
    { validation: ticks.slice(segment * 4, segment * 5) },
    { validation: ticks.slice(segment * 5) },
  ];
}

function buildCandidates(baseConfig: BacktestRunConfig): BacktestRunConfig[] {
  const candidates: BacktestRunConfig[] = [];
  // Grid scans positionRiskPct — the key lever to scale capital utilization.
  // At 20%: position = 20% of running capital → compounding growth target ~30%/year.
  // At 25%: ~38%/year. At 30%: ~46%/year. 0 = fixed positionUsd (baseline comparison).
  for (const positionRiskPct of [0, 10, 15, 20, 25, 30]) {
    candidates.push({
      ...baseConfig,
      positionRiskPct,
    });
  }
  return candidates;
}

async function main(): Promise<void> {
  const csvPath = process.argv[2] ?? 'data/backtest-real-1y-ohlcv.csv';
  const token = process.argv[3] ?? 'BTCUSDT';
  const feeBps = Number(process.argv[4] ?? 5);
  const slippageBps = Number(process.argv[5] ?? 3);
  const startingCapitalUsd = Number(process.argv[6] ?? 10000);
  const csv = await readFile(csvPath, 'utf-8');
  const ticks = parseCsv(csv).filter((tick) => tick.token === token).sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const baseConfig: BacktestRunConfig = {
    stopLossPct: 0.5,
    entryMovePct: 0.45,
    positionUsd: 25,
    positionSize: 0.001,
    maxOpenPositionsPerToken: 1,
    cooldownSeconds: 30,
    feeBps,
    slippageBps,
    startingCapitalUsd,
    higherTimeframeFilterEnabled: true,
    higherTimeframeMinutes: 240,
    atrExitEnabled: true,
    atrPeriod: 14,
    atrStopLossMultiplier: 1.5,
    atrTrailingMultiplier: 2.8,
    breakEvenEnabled: true,
    breakEvenActivationAtrMultiplier: 1.1,
    breakEvenOffsetPct: 0.05,
    emaFilterEnabled: true,
    emaPeriod: 20,
    regimeFilterEnabled: true,
    slowEmaPeriod: 50,
    requireFastEmaAboveSlowEma: true,
    requirePositiveEmaSlope: true,
    momentumConfirmationTicks: 2,
    volatilityLookbackTicks: 12,
    minVolatilityPct: 0.8,
    maxDistanceFromEmaPct: 1.0,
    volumeLookbackTicks: 4,
    minRelativeVolumeRatio: 1.15,
    benchmarkToken: 'BTCUSDT',
    requireBenchmarkAlignment: false,
    rollingHighLookbackTicks: 30,
    maxDrawdownFromRollingHighPct: 0,
    rsiPeriod: 14,
    rsiOverboughtThreshold: 65,
    takeProfitAtrMultiplier: 0,
    maxPositionAgeTicks: 48,
    macroDailyEmaFilterEnabled: true,
    macroDailyEmaPeriod: 100,
    trailingStopEnabled: true,
    trailingStopActivationPct: 1.0,
    trailingStopDistancePct: 0.45,
    takeProfitEnabled: false,
    takeProfitPct: 2,
  };

  const slices = createWalkForwardSlices(ticks);
  const candidates = buildCandidates(baseConfig);
  const results: CandidateResult[] = candidates.map((config) => {
    let validationNetPnlUsd = 0;
    let validationClosedTrades = 0;
    let weightedWinRate = 0;
    let validationMaxDrawdownPct = 0;
    for (const slice of slices) {
      const report = runBacktest(slice.validation, config);
      validationNetPnlUsd += report.netPnlUsd;
      validationClosedTrades += report.closedTrades;
      weightedWinRate += report.winRatePct * report.closedTrades;
      validationMaxDrawdownPct = Math.max(validationMaxDrawdownPct, report.maxDrawdownPct);
    }
    const fullPeriod = runBacktest(ticks, config);
    return {
      config,
      validationNetPnlUsd: Number(validationNetPnlUsd.toFixed(6)),
      validationWinRatePct: Number((validationClosedTrades === 0 ? 0 : weightedWinRate / validationClosedTrades).toFixed(2)),
      validationClosedTrades,
      validationMaxDrawdownPct: Number(validationMaxDrawdownPct.toFixed(4)),
      fullPeriodNetPnlUsd: fullPeriod.netPnlUsd,
      fullPeriodWinRatePct: fullPeriod.winRatePct,
      fullPeriodClosedTrades: fullPeriod.closedTrades,
      fullPeriodMaxDrawdownPct: fullPeriod.maxDrawdownPct,
    };
  });

  const top = results
    .filter((result) => result.validationClosedTrades >= 12)
    .sort((a, b) =>
      b.validationNetPnlUsd - a.validationNetPnlUsd ||
      a.validationMaxDrawdownPct - b.validationMaxDrawdownPct ||
      b.fullPeriodNetPnlUsd - a.fullPeriodNetPnlUsd ||
      b.validationWinRatePct - a.validationWinRatePct
    )
    .slice(0, 10);

  console.log(JSON.stringify({ csvPath, token, candidates: candidates.length, top }, null, 2));
}

main().catch((error) => {
  console.error('[optimize-btc] fatal error', error);
  process.exit(1);
});