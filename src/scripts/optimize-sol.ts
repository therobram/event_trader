import { readFile } from 'node:fs/promises';
import { runBacktest, type BacktestRunConfig, type BacktestTick } from '../domain/services/backtest-engine.js';

/**
 * optimize-sol.ts — Multi-parameter grid scan for Solana ecosystem tokens.
 * Scans entryMovePct x minVolatilityPct x positionRiskPct x atrTrailingMultiplier
 * across 3 time windows to find configs that achieve >30%/year.
 *
 * Usage:
 *   npx tsx --tsconfig tsconfig.json src/scripts/optimize-sol.ts [token] [csvPath]
 *   npx tsx --tsconfig tsconfig.json src/scripts/optimize-sol.ts SOLUSDT data/backtest-real-3y-ohlcv.csv
 *   npx tsx --tsconfig tsconfig.json src/scripts/optimize-sol.ts BONKUSDT data/backtest-real-3y-ohlcv.csv
 */

// ─── Parameter grid ────────────────────────────────────────────────────────────
const ENTRY_MOVE_PCTS      = [0.30, 0.45, 0.60, 0.80, 1.00];   // 5
const MIN_VOLATILITY_PCTS  = [0.5,  0.8,  1.2,  2.0];           // 4
const POSITION_RISK_PCTS   = [20,   25,   30,   40];             // 4
const ATR_TRAILING_MULTS   = [2.0,  2.8,  3.5,  4.5];           // 4
// Total: 5 x 4 x 4 x 4 = 320 combinations

// ─── Time windows ──────────────────────────────────────────────────────────────
const WINDOWS = {
  full3y: { from: '2023-04-01', to: '2026-04-01', years: 3   },
  bull6m: { from: '2023-10-01', to: '2024-04-01', years: 0.5 },
  bear1y: { from: '2025-03-01', to: '2026-04-01', years: 1   },
} as const;

// ─── Types ─────────────────────────────────────────────────────────────────────
interface WindowResult {
  annPct:  number;
  pf:      number;
  trades:  number;
  winPct:  number;
  ddPct:   number;
  pnlUsd:  number;
}

interface GridResult {
  entryMovePct:     number;
  minVolatilityPct: number;
  positionRiskPct:  number;
  atrTrailingMult:  number;
  full3y: WindowResult;
  bull6m: WindowResult;
  bear1y: WindowResult;
  score:  number;
}

// ─── CSV parsing ───────────────────────────────────────────────────────────────
function parseCsv(content: string): BacktestTick[] {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) return [];

  const header = lines[0].split(',').map((v) => v.trim().toLowerCase());
  const tsIdx    = header.indexOf('timestamp');
  const tokenIdx = header.indexOf('token');
  const priceIdx = header.indexOf('price');
  const openIdx  = header.indexOf('open');
  const highIdx  = header.indexOf('high');
  const lowIdx   = header.indexOf('low');
  const closeIdx = header.indexOf('close');
  const volIdx   = header.indexOf('volume');

  if (tsIdx === -1 || tokenIdx === -1 || (priceIdx === -1 && closeIdx === -1)) {
    throw new Error('CSV must have: timestamp, token, price (or close)');
  }

  return lines.slice(1).map((line) => {
    const p = line.split(',');
    const timestamp = p[tsIdx]?.trim();
    const token     = p[tokenIdx]?.trim();
    const price     = Number((priceIdx === -1 ? p[closeIdx] : p[priceIdx])?.trim());

    if (!timestamp || !token || !Number.isFinite(price)) {
      throw new Error(`Bad CSV row: ${line}`);
    }
    return {
      timestamp,
      token,
      price,
      open:   openIdx  === -1 ? undefined : Number(p[openIdx]?.trim()),
      high:   highIdx  === -1 ? undefined : Number(p[highIdx]?.trim()),
      low:    lowIdx   === -1 ? undefined : Number(p[lowIdx]?.trim()),
      close:  closeIdx === -1 ? price     : Number(p[closeIdx]?.trim()),
      volume: volIdx   === -1 ? undefined : Number(p[volIdx]?.trim()),
    };
  });
}

// ─── Date filter ───────────────────────────────────────────────────────────────
function filterWindow(ticks: BacktestTick[], from: string, to: string): BacktestTick[] {
  return ticks.filter((t) => t.timestamp >= from && t.timestamp < to);
}

// ─── Profit factor (only closed SELL trades) ───────────────────────────────────
function profitFactor(trades: Array<{ side: string; pnlUsd: number }>): number {
  const closed = trades.filter((t) => t.side === 'SELL');
  const wins   = closed.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd, 0);
  const losses = closed.filter((t) => t.pnlUsd < 0).reduce((s, t) => s + Math.abs(t.pnlUsd), 0);
  return losses === 0 ? (wins > 0 ? 99 : 1) : wins / losses;
}

// ─── Run one window ────────────────────────────────────────────────────────────
function runWindow(
  ticks:  BacktestTick[],
  cfg:    BacktestRunConfig,
  window: { from: string; to: string; years: number },
): WindowResult {
  const slice = filterWindow(ticks, window.from, window.to);
  if (slice.length < 10) {
    return { annPct: 0, pf: 1, trades: 0, winPct: 0, ddPct: 0, pnlUsd: 0 };
  }
  const r  = runBacktest(slice, cfg);
  const pf = profitFactor((r as any).trades ?? []);
  return {
    annPct: (r.netPnlUsd / (cfg.startingCapitalUsd ?? 10_000)) * 100 / window.years,
    pf,
    trades: r.closedTrades,
    winPct: r.winRatePct,
    ddPct:  r.maxDrawdownPct,
    pnlUsd: r.netPnlUsd,
  };
}

// ─── Score: reward consistent multi-window quality, penalise bear drawdown ─────
function computeScore(full: WindowResult, bull: WindowResult, bear: WindowResult): number {
  const bullBonus   = bull.annPct > 30 ? 2.0 : bull.annPct > 15 ? 1.4 : 1.0;
  const bearPenalty = bear.ddPct  > 20 ? 0.5 : bear.ddPct  > 10 ? 0.75 : 1.0;
  return full.annPct * full.pf * bullBonus * bearPenalty;
}

// ─── Format helpers ────────────────────────────────────────────────────────────
function fmt(n: number, dec = 1): string { return n.toFixed(dec); }
function pad(s: string | number, w: number): string { return String(s).padStart(w); }

// ─── Main ──────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  const token              = process.argv[2] ?? 'SOLUSDT';
  const csvPath            = process.argv[3] ?? 'data/backtest-real-3y-ohlcv.csv';
  const startingCapitalUsd = 10_000;

  const csv   = await readFile(csvPath, 'utf-8');
  const ticks = parseCsv(csv)
    .filter((t) => t.token === token)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  if (ticks.length === 0) throw new Error(`No ticks for ${token} in ${csvPath}`);

  const baseConfig = {
    takeProfitEnabled:            false,
    takeProfitPct:                2,
    stopLossPct:                  0.5,
    positionUsd:                  25,
    positionSize:                 0.001,
    maxOpenPositionsPerToken:     2,
    cooldownSeconds:              30,
    feeBps:                       5,
    slippageBps:                  3,
    startingCapitalUsd,
    higherTimeframeFilterEnabled: true,
    higherTimeframeMinutes:       240,
    atrExitEnabled:               true,
    atrPeriod:                    14,
    atrStopLossMultiplier:        1.5,
    breakEvenEnabled:             true,
    breakEvenActivationAtrMultiplier: 1.1,
    breakEvenOffsetPct:           0.05,
    emaFilterEnabled:             true,
    emaPeriod:                    20,
    regimeFilterEnabled:          true,
    slowEmaPeriod:                50,
    requireFastEmaAboveSlowEma:   true,
    requirePositiveEmaSlope:      true,
    momentumConfirmationTicks:    2,
    volatilityLookbackTicks:      12,
    trailingStopEnabled:          true,
    trailingStopActivationPct:    1.0,
    trailingStopDistancePct:      0.45,
    macroDailyEmaFilterEnabled:   true,
    macroDailyEmaPeriod:          100,
  } satisfies Partial<BacktestRunConfig>;

  const LINE = '─'.repeat(95);
  const BOLD = '━'.repeat(95);

  console.log('\n' + BOLD);
  console.log(`  SOL GRID OPTIMIZATION  |  token=${token}  |  ticks=${ticks.length.toLocaleString()}  |  combos=320`);
  console.log(BOLD);
  console.log(`  csv: ${csvPath}`);
  console.log(`  windows: 3y-full (apr23-mar26) | 6m-bull (oct23-apr24) | 1y-bear (mar25-mar26)`);
  console.log(`  grid: entryMovePct[5] x minVolPct[4] x riskPct[4] x atrMult[4]`);
  console.log(BOLD + '\n');

  const results: GridResult[] = [];

  for (const entryMovePct of ENTRY_MOVE_PCTS) {
    for (const minVolatilityPct of MIN_VOLATILITY_PCTS) {
      for (const positionRiskPct of POSITION_RISK_PCTS) {
        for (const atrTrailingMultiplier of ATR_TRAILING_MULTS) {
          const cfg: BacktestRunConfig = {
            ...(baseConfig as BacktestRunConfig),
            entryMovePct,
            minVolatilityPct,
            positionRiskPct,
            atrTrailingMultiplier,
          };

          const full  = runWindow(ticks, cfg, WINDOWS.full3y);
          const bull  = runWindow(ticks, cfg, WINDOWS.bull6m);
          const bear  = runWindow(ticks, cfg, WINDOWS.bear1y);
          const score = computeScore(full, bull, bear);

          results.push({
            entryMovePct, minVolatilityPct, positionRiskPct,
            atrTrailingMult: atrTrailingMultiplier,
            full3y: full, bull6m: bull, bear1y: bear, score,
          });
        }
      }
    }
  }

  // ─── Column header ──────────────────────────────────────────────────────────
  const colHeader = () =>
    pad('entry', 7) + pad('minVol', 8) + pad('rsk%', 6) + pad('atrM', 6) +
    ' | ' + pad('3y Ann%', 8) + pad('PF', 6) + pad('Tr', 5) + pad('DD%', 6) +
    ' | ' + pad('Bull%', 8) + pad('PF', 6) + pad('Tr', 5) +
    ' | ' + pad('Bear%', 8) + pad('PF', 6) + pad('DD%', 6) +
    pad('Score', 8);

  const rowStr = (r: GridResult) =>
    pad(fmt(r.entryMovePct, 2), 7) +
    pad(fmt(r.minVolatilityPct, 1), 8) +
    pad(String(r.positionRiskPct), 6) +
    pad(fmt(r.atrTrailingMult,  1), 6) +
    ' | ' + pad(fmt(r.full3y.annPct),  8) + pad(fmt(r.full3y.pf,  2), 6) + pad(String(r.full3y.trades), 5) + pad(fmt(r.full3y.ddPct), 6) +
    ' | ' + pad(fmt(r.bull6m.annPct),  8) + pad(fmt(r.bull6m.pf,  2), 6) + pad(String(r.bull6m.trades), 5) +
    ' | ' + pad(fmt(r.bear1y.annPct),  8) + pad(fmt(r.bear1y.pf,  2), 6) + pad(fmt(r.bear1y.ddPct),     6) +
    pad(fmt(r.score, 1), 8);

  // Table 1 — Top 20 by score
  const byScore = [...results].sort((a, b) => b.score - a.score).slice(0, 20);
  console.log(LINE);
  console.log('  TOP 20 BY SCORE  [score = ann3y x pf3y x bullBonus x bearPenalty]');
  console.log(LINE);
  console.log(colHeader());
  console.log(LINE);
  byScore.forEach((r) => console.log(rowStr(r)));

  // Table 2 — Top 10 by bull 6m ann%
  const byBull = [...results].sort((a, b) => b.bull6m.annPct - a.bull6m.annPct).slice(0, 10);
  console.log('\n' + LINE);
  console.log('  TOP 10 BY BULL 6M ANN%');
  console.log(LINE);
  console.log(colHeader());
  console.log(LINE);
  byBull.forEach((r) => console.log(rowStr(r)));

  // Table 3 — «target» configs
  const targets = results
    .filter((r) => r.bull6m.annPct > 30 && r.full3y.pf >= 1.3 && r.full3y.ddPct <= 15)
    .sort((a, b) => b.score - a.score);
  console.log('\n' + LINE);
  console.log(`  TARGET CONFIGS  [bull>30% AND pf3y>=1.3 AND dd3y<=15%]  → ${targets.length} found`);
  console.log(LINE);
  if (targets.length > 0) {
    console.log(colHeader());
    console.log(LINE);
    targets.forEach((r) => console.log(rowStr(r)));
  } else {
    console.log('  (none — relax constraints or use higher positionRiskPct)');
  }

  // ─── Best recommendation ────────────────────────────────────────────────────
  const best = byScore[0];
  if (!best) return;

  console.log('\n' + BOLD);
  console.log('  BEST CONFIG RECOMMENDATION');
  console.log(BOLD);
  console.log(`  ENTRY_MOVE_PCT=${best.entryMovePct}  MIN_VOLATILITY_PCT=${best.minVolatilityPct}  POSITION_RISK_PCT=${best.positionRiskPct}  ATR_TRAILING_MULTIPLIER=${best.atrTrailingMult}`);
  console.log('');
  console.log(`  3y full : ann=${fmt(best.full3y.annPct)}%   PF=${fmt(best.full3y.pf,2)}   trades=${best.full3y.trades}   DD=${fmt(best.full3y.ddPct)}%`);
  console.log(`  6m bull : ann=${fmt(best.bull6m.annPct)}%   PF=${fmt(best.bull6m.pf,2)}   trades=${best.bull6m.trades}`);
  console.log(`  1y bear : ann=${fmt(best.bear1y.annPct)}%   PF=${fmt(best.bear1y.pf,2)}   trades=${best.bear1y.trades}   DD=${fmt(best.bear1y.ddPct)}%`);
  console.log(`  score   : ${fmt(best.score, 2)}`);
  console.log(BOLD + '\n');
}

main().catch((err) => {
  console.error('[optimize-sol] fatal:', err);
  process.exit(1);
});
