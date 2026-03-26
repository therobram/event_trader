/**
 * optimize-sol-advanced.ts — Targeted scan for SOL/BONK with parameters
 * designed for high-volatility tokens: disable break-even, wide stops,
 * high entry thresholds.
 *
 * Usage:
 *   npx tsx --tsconfig tsconfig.json src/scripts/optimize-sol-advanced.ts [token] [csv]
 */
import { readFile } from 'node:fs/promises';
import { runBacktest, type BacktestRunConfig, type BacktestTick } from '../domain/services/backtest-engine.js';

// ─── Wide-param grid for high-volatility tokens ────────────────────────────────
const ENTRY_MOVE_PCTS       = [0.60, 1.00, 1.50, 2.50, 4.00];   // 5 — much higher than BTC grid
const ATR_STOP_MULTS        = [1.5,  3.0,  5.0,  8.0];           // 4 — wider stops
const BREAK_EVEN_OPTIONS    = [true, false];                       // 2 — toggle
const POSITION_RISK_PCTS    = [10,   20,   30];                   // 3 — include low-risk
// Fixed: atrTrailingMultiplier=4.5 (widest), minVolPct=1.2 (needs real volatility)
// Total: 5 × 4 × 2 × 3 = 120 combinations

const WINDOWS = {
  full3y: { from: '2023-04-01', to: '2026-04-01', years: 3   },
  bull6m: { from: '2023-10-01', to: '2024-04-01', years: 0.5 },
  bear1y: { from: '2025-03-01', to: '2026-04-01', years: 1   },
} as const;

interface AdvResult {
  entryMovePct:      number;
  atrStopMult:       number;
  breakEven:         boolean;
  positionRiskPct:   number;
  full3y_annPct:     number;
  full3y_pf:         number;
  full3y_trades:     number;
  full3y_ddPct:      number;
  bull6m_annPct:     number;
  bull6m_pf:         number;
  bull6m_trades:     number;
  bear1y_annPct:     number;
  bear1y_ddPct:      number;
  score:             number;
}

function parseCsv(content: string): BacktestTick[] {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const h     = lines[0].split(',').map((v) => v.trim().toLowerCase());
  const tsIdx = h.indexOf('timestamp');
  const tkIdx = h.indexOf('token');
  const prIdx = h.indexOf('price');
  const opIdx = h.indexOf('open');
  const hiIdx = h.indexOf('high');
  const loIdx = h.indexOf('low');
  const clIdx = h.indexOf('close');
  const vlIdx = h.indexOf('volume');
  return lines.slice(1).map((line) => {
    const p  = line.split(',');
    const ts = p[tsIdx]?.trim()!;
    const tk = p[tkIdx]?.trim()!;
    const pr = Number((prIdx === -1 ? p[clIdx] : p[prIdx])?.trim());
    return {
      timestamp: ts, token: tk, price: pr,
      open:   opIdx === -1 ? undefined : Number(p[opIdx]?.trim()),
      high:   hiIdx === -1 ? undefined : Number(p[hiIdx]?.trim()),
      low:    loIdx === -1 ? undefined : Number(p[loIdx]?.trim()),
      close:  clIdx === -1 ? pr        : Number(p[clIdx]?.trim()),
      volume: vlIdx === -1 ? undefined : Number(p[vlIdx]?.trim()),
    };
  });
}

function filterWindow(ticks: BacktestTick[], from: string, to: string): BacktestTick[] {
  return ticks.filter((t) => t.timestamp >= from && t.timestamp < to);
}

function profitFactor(trades: Array<{ side: string; pnlUsd: number }>): number {
  const sells  = trades.filter((t) => t.side === 'SELL');
  const wins   = sells.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd,         0);
  const losses = sells.filter((t) => t.pnlUsd < 0).reduce((s, t) => s + Math.abs(t.pnlUsd), 0);
  return losses === 0 ? (wins > 0 ? 99 : 1) : wins / losses;
}

function runWin(
  ticks:  BacktestTick[],
  cfg:    BacktestRunConfig,
  win:    { from: string; to: string; years: number },
  capital: number,
): { annPct: number; pf: number; trades: number; ddPct: number } {
  const slice = filterWindow(ticks, win.from, win.to);
  if (slice.length < 10) return { annPct: 0, pf: 1, trades: 0, ddPct: 0 };
  const r  = runBacktest(slice, cfg);
  const pf = profitFactor((r as any).trades ?? []);
  return {
    annPct: (r.netPnlUsd / capital) * 100 / win.years,
    pf,
    trades: r.closedTrades,
    ddPct:  r.maxDrawdownPct,
  };
}

async function main(): Promise<void> {
  const token              = process.argv[2] ?? 'SOLUSDT';
  const csvPath            = process.argv[3] ?? 'data/backtest-real-3y-ohlcv.csv';
  const startingCapitalUsd = 10_000;

  const csv   = await readFile(csvPath, 'utf-8');
  const ticks = parseCsv(csv)
    .filter((t) => t.token === token)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  if (ticks.length === 0) throw new Error(`No ticks for ${token}`);

  const BOLD = '━'.repeat(95);
  const LINE = '─'.repeat(95);
  console.log('\n' + BOLD);
  console.log(`  SOL ADV SCAN  |  ${token}  |  ${ticks.length.toLocaleString()} ticks  |  120 combos`);
  console.log(BOLD);
  console.log(`  Grid: entryMovePct[5]=[0.6,1.0,1.5,2.5,4.0] × atrStop[4]=[1.5,3,5,8] × breakEven[2] × rsk%[3]`);
  console.log(`  Fixed: atrTrailingMult=4.5  minVolPct=1.2  macroDailyEmaFilter=ON(100d)`);
  console.log(BOLD + '\n');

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
    atrTrailingMultiplier:        4.5,        // widest — let winners run
    breakEvenOffsetPct:           0.05,
    emaFilterEnabled:             true,
    emaPeriod:                    20,
    regimeFilterEnabled:          true,
    slowEmaPeriod:                50,
    requireFastEmaAboveSlowEma:   true,
    requirePositiveEmaSlope:      true,
    momentumConfirmationTicks:    2,
    volatilityLookbackTicks:      12,
    minVolatilityPct:             1.2,        // requires real volatility
    trailingStopEnabled:          true,
    trailingStopActivationPct:    2.0,        // activate only on 2%+ move
    trailingStopDistancePct:      1.0,        // 1% trailing distance
    macroDailyEmaFilterEnabled:   true,
    macroDailyEmaPeriod:          100,
  };

  const results: AdvResult[] = [];

  for (const entryMovePct of ENTRY_MOVE_PCTS) {
    for (const atrStopLossMultiplier of ATR_STOP_MULTS) {
      for (const breakEvenEnabled of BREAK_EVEN_OPTIONS) {
        for (const positionRiskPct of POSITION_RISK_PCTS) {
          const cfg: BacktestRunConfig = {
            ...(baseConfig as BacktestRunConfig),
            entryMovePct,
            atrStopLossMultiplier,
            breakEvenEnabled,
            breakEvenActivationAtrMultiplier: atrStopLossMultiplier * 0.7, // scale with stop
            positionRiskPct,
          };

          const full = runWin(ticks, cfg, WINDOWS.full3y, startingCapitalUsd);
          const bull = runWin(ticks, cfg, WINDOWS.bull6m, startingCapitalUsd);
          const bear = runWin(ticks, cfg, WINDOWS.bear1y, startingCapitalUsd);

          const bullBonus   = bull.annPct > 30 ? 2.0 : bull.annPct > 15 ? 1.4 : 1.0;
          const bearPenalty = bear.ddPct  > 20 ? 0.5 : bear.ddPct  > 10 ? 0.75 : 1.0;
          const score       = full.annPct * full.pf * bullBonus * bearPenalty;

          results.push({
            entryMovePct, atrStopMult: atrStopLossMultiplier, breakEven: breakEvenEnabled,
            positionRiskPct,
            full3y_annPct: full.annPct, full3y_pf: full.pf, full3y_trades: full.trades, full3y_ddPct: full.ddPct,
            bull6m_annPct: bull.annPct, bull6m_pf: bull.pf, bull6m_trades: bull.trades,
            bear1y_annPct: bear.annPct, bear1y_ddPct: bear.ddPct,
            score,
          });
        }
      }
    }
  }

  const fmt = (n: number, d = 1) => n.toFixed(d);
  const pad = (s: string | number, w: number) => String(s).padStart(w);

  const colH = () =>
    pad('entry', 7) + pad('atrStp', 8) + pad('BE', 5) + pad('rsk%', 6) +
    ' | ' + pad('3y Ann%', 8) + pad('PF',  6) + pad('Tr', 5) + pad('DD%', 6) +
    ' | ' + pad('Bull%',  8) + pad('PF',  6) + pad('Tr', 5) +
    ' | ' + pad('Bear%',  8) + pad('DD%', 6) + pad('Score', 8);

  const rowS = (r: AdvResult) =>
    pad(fmt(r.entryMovePct, 2), 7) +
    pad(fmt(r.atrStopMult,  1), 8) +
    pad(r.breakEven ? 'Y' : 'N', 5) +
    pad(String(r.positionRiskPct),  6) +
    ' | ' + pad(fmt(r.full3y_annPct), 8) + pad(fmt(r.full3y_pf, 2), 6) + pad(String(r.full3y_trades), 5) + pad(fmt(r.full3y_ddPct), 6) +
    ' | ' + pad(fmt(r.bull6m_annPct), 8) + pad(fmt(r.bull6m_pf, 2), 6) + pad(String(r.bull6m_trades), 5) +
    ' | ' + pad(fmt(r.bear1y_annPct), 8) + pad(fmt(r.bear1y_ddPct), 6) + pad(fmt(r.score, 1), 8);

  // Table 1 — Top 20 by score
  const byScore = [...results].sort((a, b) => b.score - a.score).slice(0, 20);
  console.log(LINE);
  console.log('  TOP 20 BY SCORE');
  console.log(LINE);
  console.log(colH()); console.log(LINE);
  byScore.forEach((r) => console.log(rowS(r)));

  // Table 2 — Top 10 by bull6m
  const byBull = [...results].sort((a, b) => b.bull6m_annPct - a.bull6m_annPct).slice(0, 10);
  console.log('\n' + LINE);
  console.log('  TOP 10 BY BULL 6M ANN%');
  console.log(LINE);
  console.log(colH()); console.log(LINE);
  byBull.forEach((r) => console.log(rowS(r)));

  // Table 3 — Any positives
  const positives = results.filter((r) => r.full3y_annPct > 0 || r.bull6m_annPct > 0).sort((a, b) => b.score - a.score).slice(0, 15);
  console.log('\n' + LINE);
  console.log(`  ALL POSITIVE RESULTS (full3y>0 OR bull6m>0) — ${positives.length} found`);
  console.log(LINE);
  if (positives.length > 0) {
    console.log(colH()); console.log(LINE);
    positives.forEach((r) => console.log(rowS(r)));
  } else {
    console.log('  (none)');
  }

  // Best
  const best = byScore[0];
  console.log('\n' + BOLD);
  console.log('  BEST CONFIG');
  console.log(BOLD);
  if (best) {
    console.log(`  entry=${best.entryMovePct}  atrStop=${best.atrStopMult}  breakEven=${best.breakEven}  rsk%=${best.positionRiskPct}`);
    console.log(`  3y: ann=${fmt(best.full3y_annPct)}%  PF=${fmt(best.full3y_pf,2)}  trades=${best.full3y_trades}  DD=${fmt(best.full3y_ddPct)}%`);
    console.log(`  bull: ann=${fmt(best.bull6m_annPct)}%  trades=${best.bull6m_trades}`);
    console.log(`  bear: ann=${fmt(best.bear1y_annPct)}%  DD=${fmt(best.bear1y_ddPct)}%`);
  }
  console.log(BOLD + '\n');
}

main().catch((e) => { console.error(e); process.exit(1); });
