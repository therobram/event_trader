/**
 * Runs the backtest for all 3 trading profiles (conservative, moderate, aggressive)
 * against the same dataset, then prints a side-by-side comparison table.
 *
 * Usage:
 *   tsx src/scripts/backtest-profiles.ts <csvFile> [feeBps=5] [slippageBps=3] [capital=10000]
 *
 * Profile files expected at repo root:
 *   .env.conservative  |  .env.moderate  |  .env.aggressive
 */

import { readFile } from 'node:fs/promises';
import { runBacktest, type BacktestTick } from '../domain/services/backtest-engine.js';

// ---------------------------------------------------------------------------
// Minimal .env file parser (no variable expansion, no side effects)
// ---------------------------------------------------------------------------
function parseEnvFile(content: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    map[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return map;
}

function num(map: Record<string, string>, key: string, fallback: number): number {
  const v = map[key];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function list(map: Record<string, string>, key: string, fallback: string[]): string[] {
  const v = map[key];
  if (!v) return fallback;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// CSV parser (identical to backtest.ts to keep things self-contained)
// ---------------------------------------------------------------------------
function parseCsv(content: string): BacktestTick[] {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];

  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const ti = header.indexOf('timestamp');
  const toki = header.indexOf('token');
  const pi = header.indexOf('price');
  const oi = header.indexOf('open');
  const hi = header.indexOf('high');
  const li = header.indexOf('low');
  const ci = header.indexOf('close');
  const vi = header.indexOf('volume');

  if (ti === -1 || toki === -1 || (pi === -1 && ci === -1)) {
    throw new Error('CSV must include columns: timestamp,token,price or timestamp,token,close');
  }

  return lines.slice(1).map((line) => {
    const parts = line.split(',');
    return {
      timestamp: parts[ti]!.trim(),
      token: parts[toki]!.trim(),
      price: Number((pi === -1 ? parts[ci] : parts[pi])!.trim()),
      open: oi === -1 ? undefined : Number(parts[oi]!.trim()),
      high: hi === -1 ? undefined : Number(parts[hi]!.trim()),
      low: li === -1 ? undefined : Number(parts[li]!.trim()),
      close: ci === -1 ? Number((pi === -1 ? parts[ci] : parts[pi])!.trim()) : Number(parts[ci]!.trim()),
      volume: vi === -1 ? undefined : Number(parts[vi]!.trim()),
    };
  }).filter((t) => Number.isFinite(t.price));
}

// ---------------------------------------------------------------------------
// Profile definitions
// ---------------------------------------------------------------------------
const PROFILES: Array<{ label: string; file: string }> = [
  { label: 'Conservative', file: '.env.conservative' },
  { label: 'Moderate',     file: '.env.moderate' },
  { label: 'Aggressive',   file: '.env.aggressive' },
];

interface ProfileResult {
  label: string;
  tokens: string[];
  ticks: number;
  closedTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  expectancyUsd: number;
  maxDrawdownPct: number;
  endingCapitalUsd: number;
  tokenReports: Array<{
    token: string;
    closedTrades: number;
    wins: number;
    losses: number;
    winRatePct: number;
    netPnlUsd: number;
    expectancyUsd: number;
  }>;
  config: {
    takeProfitEnabled: boolean;
    takeProfitPct: number;
    stopLossPct: number;
    entryMovePct: number;
    maxOpenPositions: number;
    cooldownSeconds: number;
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  const csvPath = process.argv[2] ?? 'data/backtest-real-1y.csv';
  const feeBps = Number(process.argv[3] ?? 5);
  const slippageBps = Number(process.argv[4] ?? 3);
  const startingCapitalUsd = Number(process.argv[5] ?? 10000);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  BACKTEST  —  PROFILE COMPARISON');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  CSV    : ${csvPath}`);
  console.log(`  Fees   : ${feeBps} bps  |  Slippage: ${slippageBps} bps  |  Capital: $${startingCapitalUsd.toLocaleString()}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  // Load CSV once — shared across all profiles
  const csvContent = await readFile(csvPath, 'utf-8');
  const allTicks = parseCsv(csvContent);
  console.log(`  Loaded ${allTicks.length.toLocaleString()} ticks from CSV\n`);

  const results: ProfileResult[] = [];

  for (const profile of PROFILES) {
    let envContent: string;
    try {
      envContent = await readFile(profile.file, 'utf-8');
    } catch {
      console.warn(`  [SKIP] Could not read ${profile.file} — file not found`);
      continue;
    }

    const envMap = parseEnvFile(envContent);
    const tokens = list(envMap, 'TRADE_TOKENS', ['BTCUSDT', 'SOLUSDT']);
    const ticks = allTicks.filter((t) => tokens.includes(t.token));

    const config = {
      takeProfitEnabled: envMap['TAKE_PROFIT_ENABLED'] !== 'false',
      takeProfitPct: num(envMap, 'TAKE_PROFIT_PCT', 1.2),
      stopLossPct: num(envMap, 'STOP_LOSS_PCT', 0.8),
      entryMovePct: num(envMap, 'ENTRY_MOVE_PCT', 0.25),
      positionUsd: num(envMap, 'TRADE_POSITION_USD', 0),
      positionSize: num(envMap, 'TRADE_POSITION_SIZE', 0.001),
      maxOpenPositionsPerToken: num(envMap, 'MAX_OPEN_POSITIONS_PER_TOKEN', 1),
      cooldownSeconds: num(envMap, 'COOLDOWN_SECONDS', 25),
      higherTimeframeFilterEnabled: envMap['HIGHER_TIMEFRAME_FILTER_ENABLED'] === 'true',
      higherTimeframeMinutes: num(envMap, 'HIGHER_TIMEFRAME_MINUTES', 240),
      atrExitEnabled: envMap['ATR_EXIT_ENABLED'] === 'true',
      atrPeriod: num(envMap, 'ATR_PERIOD', 14),
      atrStopLossMultiplier: num(envMap, 'ATR_STOP_LOSS_MULTIPLIER', 1.5),
      atrTrailingMultiplier: num(envMap, 'ATR_TRAILING_MULTIPLIER', 2.2),
      breakEvenEnabled: envMap['BREAK_EVEN_ENABLED'] === 'true',
      breakEvenActivationAtrMultiplier: num(envMap, 'BREAK_EVEN_ACTIVATION_ATR_MULTIPLIER', 1.1),
      breakEvenOffsetPct: num(envMap, 'BREAK_EVEN_OFFSET_PCT', 0.05),
      emaFilterEnabled: envMap['EMA_FILTER_ENABLED'] === 'true',
      emaPeriod: num(envMap, 'EMA_PERIOD', 20),
      regimeFilterEnabled: envMap['REGIME_FILTER_ENABLED'] === 'true',
      slowEmaPeriod: num(envMap, 'SLOW_EMA_PERIOD', 50),
      requireFastEmaAboveSlowEma: envMap['REQUIRE_FAST_EMA_ABOVE_SLOW_EMA'] !== 'false',
      requirePositiveEmaSlope: envMap['REQUIRE_POSITIVE_EMA_SLOPE'] !== 'false',
      momentumConfirmationTicks: num(envMap, 'MOMENTUM_CONFIRMATION_TICKS', 0),
      volatilityLookbackTicks: num(envMap, 'VOLATILITY_LOOKBACK_TICKS', 0),
      minVolatilityPct: num(envMap, 'MIN_VOLATILITY_PCT', 0),
      trailingStopEnabled: envMap['TRAILING_STOP_ENABLED'] === 'true',
      trailingStopActivationPct: num(envMap, 'TRAILING_STOP_ACTIVATION_PCT', 0),
      trailingStopDistancePct: num(envMap, 'TRAILING_STOP_DISTANCE_PCT', 0),
      feeBps,
      slippageBps,
      startingCapitalUsd,
    };

    console.log(
      `  Running ${profile.label.padEnd(14)} TP=${config.takeProfitPct}% SL=${config.stopLossPct}% Entry=${config.entryMovePct}% MaxPos=${config.maxOpenPositionsPerToken} Cooldown=${config.cooldownSeconds}s  →  ${ticks.length.toLocaleString()} ticks`,
    );

    const report = runBacktest(ticks, config);

    results.push({
      label: profile.label,
      tokens,
      ticks: ticks.length,
      closedTrades: report.closedTrades,
      wins: report.wins,
      losses: report.losses,
      winRatePct: report.winRatePct,
      netPnlUsd: report.netPnlUsd,
      expectancyUsd: report.expectancyUsd,
      maxDrawdownPct: report.maxDrawdownPct,
      endingCapitalUsd: report.endingCapitalUsd,
      tokenReports: report.tokenReports,
      config: {
        takeProfitEnabled: config.takeProfitEnabled,
        takeProfitPct: config.takeProfitPct,
        stopLossPct: config.stopLossPct,
        entryMovePct: config.entryMovePct,
        maxOpenPositions: config.maxOpenPositionsPerToken,
        cooldownSeconds: config.cooldownSeconds,
      },
    });
  }

  if (results.length === 0) {
    console.error('\n  No profiles ran. Make sure .env.conservative, .env.moderate, .env.aggressive exist.');
    process.exit(1);
  }

  // -------------------------------------------------------------------------
  // Comparison table
  // -------------------------------------------------------------------------
  const COL = {
    label: 14,
    trades: 8,
    wins: 7,
    losses: 8,
    winPct: 8,
    pnl: 12,
    expect: 11,
    dd: 11,
    capital: 15,
  };
  const header =
    'Profile'.padEnd(COL.label) +
    'Trades'.padStart(COL.trades) +
    'Wins'.padStart(COL.wins) +
    'Losses'.padStart(COL.losses) +
    'Win %'.padStart(COL.winPct) +
    'Net PnL $'.padStart(COL.pnl) +
    'Expect $'.padStart(COL.expect) +
    'Drawdown%'.padStart(COL.dd) +
    'End Capital $'.padStart(COL.capital);

  console.log('\n' + '─'.repeat(header.length));
  console.log(header);
  console.log('─'.repeat(header.length));

  for (const r of results) {
    const sign = r.netPnlUsd >= 0 ? '+' : '';
    console.log(
      r.label.padEnd(COL.label) +
      String(r.closedTrades).padStart(COL.trades) +
      String(r.wins).padStart(COL.wins) +
      String(r.losses).padStart(COL.losses) +
      `${r.winRatePct.toFixed(1)}%`.padStart(COL.winPct) +
      `${sign}${r.netPnlUsd.toFixed(2)}`.padStart(COL.pnl) +
      `${r.expectancyUsd.toFixed(4)}`.padStart(COL.expect) +
      `${r.maxDrawdownPct.toFixed(2)}%`.padStart(COL.dd) +
      `$${r.endingCapitalUsd.toFixed(2)}`.padStart(COL.capital),
    );
  }

  console.log('─'.repeat(header.length));

  // Best PnL
  const best = [...results].sort((a, b) => b.netPnlUsd - a.netPnlUsd)[0];
  const safest = [...results].sort((a, b) => a.maxDrawdownPct - b.maxDrawdownPct)[0];
  console.log(`\n  Best net PnL  → ${best.label}  ($${best.netPnlUsd.toFixed(2)})`);
  console.log(`  Least risk    → ${safest.label}  (${safest.maxDrawdownPct.toFixed(2)}% drawdown)`);

  console.log('\n  Token breakdown by profile:');
  for (const result of results) {
    const tokenSummary = result.tokenReports
      .map((tokenReport) => `${tokenReport.token}: $${tokenReport.netPnlUsd.toFixed(2)} (${tokenReport.winRatePct.toFixed(1)}% WR)`)
      .join('  |  ');
    console.log(`  ${result.label.padEnd(14)} ${tokenSummary}`);
  }

  // Full JSON for programmatic use
  console.log('\n  Full report (JSON):');
  console.log(JSON.stringify(results, null, 2));

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
}

main().catch((err) => {
  console.error('[backtest-profiles] Fatal error:', err);
  process.exit(1);
});
