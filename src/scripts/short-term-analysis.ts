/**
 * short-term-analysis.ts — Análisis mensual / trimestral / semestral
 * Compara 3 perfiles sobre los últimos 24 meses:
 *   A) BTC  — config activa del .env (entryMove=0.45, atrStop=1.5, rsk=20)
 *   B) SOL  — config optimizada avanzada  (entryMove=1.5, atrStop=5.0, rsk=20)
 *   C) XRP  — config activa del .env (el mejor token en bear de la comp. 1y)
 *
 * Usage:
 *   npx tsx --tsconfig tsconfig.json src/scripts/short-term-analysis.ts
 */
import { readFile } from 'node:fs/promises';
import {
  runBacktest,
  type BacktestRunConfig,
  type BacktestTick,
} from '../domain/services/backtest-engine.js';

// ─── Configs ────────────────────────────────────────────────────────────────
const CFG_BTC: BacktestRunConfig = {
  takeProfitEnabled: false, takeProfitPct: 2,
  stopLossPct: 0.5, entryMovePct: 0.45,
  positionUsd: 25, positionSize: 0.001,
  maxOpenPositionsPerToken: 2, cooldownSeconds: 30,
  feeBps: 5, slippageBps: 3, startingCapitalUsd: 10_000,
  higherTimeframeFilterEnabled: true, higherTimeframeMinutes: 240,
  atrExitEnabled: true, atrPeriod: 14,
  atrStopLossMultiplier: 1.5, atrTrailingMultiplier: 2.8,
  breakEvenEnabled: true, breakEvenActivationAtrMultiplier: 1.1, breakEvenOffsetPct: 0.05,
  emaFilterEnabled: true, emaPeriod: 20,
  regimeFilterEnabled: true, slowEmaPeriod: 50,
  requireFastEmaAboveSlowEma: true, requirePositiveEmaSlope: true,
  momentumConfirmationTicks: 2, volatilityLookbackTicks: 12, minVolatilityPct: 0.8,
  trailingStopEnabled: true, trailingStopActivationPct: 1.0, trailingStopDistancePct: 0.45,
  macroDailyEmaFilterEnabled: true, macroDailyEmaPeriod: 100,
  positionRiskPct: 20,
};

const CFG_SOL: BacktestRunConfig = {
  ...CFG_BTC,
  entryMovePct: 1.5,
  atrStopLossMultiplier: 5.0,
  breakEvenActivationAtrMultiplier: 3.5, // escala con el stop más amplio
  atrTrailingMultiplier: 4.5,
  minVolatilityPct: 1.2,
  trailingStopActivationPct: 2.0,
  trailingStopDistancePct: 1.0,
  positionRiskPct: 20,
};

// XRP usa config BTC (funciona mejor en bear según comparativa)
const CFG_XRP: BacktestRunConfig = { ...CFG_BTC };

// ─── Ventanas de tiempo ──────────────────────────────────────────────────────
interface Window { label: string; from: string; to: string; months: number }

function makeWindows(): { monthly: Window[]; quarterly: Window[]; semiannual: Window[] } {
  const monthly: Window[]     = [];
  const quarterly: Window[]   = [];
  const semiannual: Window[]  = [];

  // Últimos 24 meses: abr2024 → mar2026
  const pairs: [string, string, string][] = [
    ['abr-24', '2024-04-01', '2024-05-01'], ['may-24', '2024-05-01', '2024-06-01'],
    ['jun-24', '2024-06-01', '2024-07-01'], ['jul-24', '2024-07-01', '2024-08-01'],
    ['ago-24', '2024-08-01', '2024-09-01'], ['sep-24', '2024-09-01', '2024-10-01'],
    ['oct-24', '2024-10-01', '2024-11-01'], ['nov-24', '2024-11-01', '2024-12-01'],
    ['dic-24', '2024-12-01', '2025-01-01'], ['ene-25', '2025-01-01', '2025-02-01'],
    ['feb-25', '2025-02-01', '2025-03-01'], ['mar-25', '2025-03-01', '2025-04-01'],
    ['abr-25', '2025-04-01', '2025-05-01'], ['may-25', '2025-05-01', '2025-06-01'],
    ['jun-25', '2025-06-01', '2025-07-01'], ['jul-25', '2025-07-01', '2025-08-01'],
    ['ago-25', '2025-08-01', '2025-09-01'], ['sep-25', '2025-09-01', '2025-10-01'],
    ['oct-25', '2025-10-01', '2025-11-01'], ['nov-25', '2025-11-01', '2025-12-01'],
    ['dic-25', '2025-12-01', '2026-01-01'], ['ene-26', '2026-01-01', '2026-02-01'],
    ['feb-26', '2026-02-01', '2026-03-01'], ['mar-26', '2026-03-01', '2026-03-27'],
  ];
  for (const [label, from, to] of pairs) {
    monthly.push({ label, from, to, months: 1 });
  }

  // Trimestres
  const qPairs: [string, string, string, number][] = [
    ['Q2-2024', '2024-04-01', '2024-07-01', 3],
    ['Q3-2024', '2024-07-01', '2024-10-01', 3],
    ['Q4-2024', '2024-10-01', '2025-01-01', 3],
    ['Q1-2025', '2025-01-01', '2025-04-01', 3],
    ['Q2-2025', '2025-04-01', '2025-07-01', 3],
    ['Q3-2025', '2025-07-01', '2025-10-01', 3],
    ['Q4-2025', '2025-10-01', '2026-01-01', 3],
    ['Q1-2026', '2026-01-01', '2026-03-27', 3],
  ];
  for (const [label, from, to, months] of qPairs) {
    quarterly.push({ label, from, to, months });
  }

  // Semestres
  const sPairs: [string, string, string, number][] = [
    ['H2-2024', '2024-07-01', '2025-01-01', 6],
    ['H1-2025', '2025-01-01', '2025-07-01', 6],
    ['H2-2025', '2025-07-01', '2026-01-01', 6],
    ['H1-2026*', '2026-01-01', '2026-03-27', 3], // parcial (~3m)
  ];
  for (const [label, from, to, months] of sPairs) {
    semiannual.push({ label, from, to, months });
  }

  return { monthly, quarterly, semiannual };
}

// ─── CSV ─────────────────────────────────────────────────────────────────────
function parseCsv(content: string): BacktestTick[] {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const h = lines[0].split(',').map((v) => v.trim().toLowerCase());
  const tsI = h.indexOf('timestamp'), tkI = h.indexOf('token'),
        prI = h.indexOf('price'),   opI = h.indexOf('open'),
        hiI = h.indexOf('high'),    loI = h.indexOf('low'),
        clI = h.indexOf('close'),   vlI = h.indexOf('volume');
  return lines.slice(1).map((line) => {
    const p = line.split(',');
    const ts = p[tsI]?.trim()!, tk = p[tkI]?.trim()!;
    const pr = Number((prI === -1 ? p[clI] : p[prI])?.trim());
    return {
      timestamp: ts, token: tk, price: pr,
      open:   opI === -1 ? undefined : Number(p[opI]?.trim()),
      high:   hiI === -1 ? undefined : Number(p[hiI]?.trim()),
      low:    loI === -1 ? undefined : Number(p[loI]?.trim()),
      close:  clI === -1 ? pr        : Number(p[clI]?.trim()),
      volume: vlI === -1 ? undefined : Number(p[vlI]?.trim()),
    };
  });
}

function pf(trades: Array<{ side: string; pnlUsd: number }>): number {
  const s = trades.filter((t) => t.side === 'SELL');
  const w = s.filter((t) => t.pnlUsd > 0).reduce((a, t) => a + t.pnlUsd, 0);
  const l = s.filter((t) => t.pnlUsd < 0).reduce((a, t) => a + Math.abs(t.pnlUsd), 0);
  return l === 0 ? (w > 0 ? 99 : 1) : w / l;
}

interface SliceResult {
  annPct: number; pct: number; pf: number;
  trades: number; winPct: number; ddPct: number; pnlUsd: number;
  emoji: string;
}

function runSlice(
  ticks:   BacktestTick[],
  cfg:     BacktestRunConfig,
  win:     Window,
): SliceResult {
  const slice = ticks.filter((t) => t.timestamp >= win.from && t.timestamp < win.to);
  const capital = cfg.startingCapitalUsd ?? 10_000;
  if (slice.length < 5) {
    return { annPct: 0, pct: 0, pf: 1, trades: 0, winPct: 0, ddPct: 0, pnlUsd: 0, emoji: '⬜' };
  }
  const r    = runBacktest(slice, cfg);
  const pfV  = pf((r as any).trades ?? []);
  const pct  = (r.netPnlUsd / capital) * 100;
  const annPct = pct / (win.months / 12);
  const emoji = pct > 5 ? '🟢' : pct > 1 ? '🔵' : pct > -1 ? '⬜' : pct > -5 ? '🟡' : '🔴';
  return { annPct, pct, pf: pfV, trades: r.closedTrades, winPct: r.winRatePct, ddPct: r.maxDrawdownPct, pnlUsd: r.netPnlUsd, emoji };
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  const capital = 10_000;

  // Cargar datos
  const [csv2y, csvMulti3y] = await Promise.all([
    readFile('data/backtest-real-2y-ohlcv.csv', 'utf-8'),
    readFile('data/backtest-multi-3y-ohlcv.csv', 'utf-8'),
  ]);

  const allTicks2y    = parseCsv(csv2y);
  const allTicksMulti = parseCsv(csvMulti3y);

  const btcTicks  = allTicks2y.filter((t) => t.token === 'BTCUSDT').sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const solTicks  = allTicks2y.filter((t) => t.token === 'SOLUSDT').sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const xrpTicks  = allTicksMulti.filter((t) => t.token === 'XRPUSDT').sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const { monthly, quarterly, semiannual } = makeWindows();

  const BOLD = '━'.repeat(110);
  const LINE = '─'.repeat(110);

  // ─── Precio real de BTC/SOL/XRP por mes (para contexto) ─────────────────
  function priceAt(tk: BacktestTick[], from: string): number | null {
    const t = tk.find((x) => x.timestamp >= from);
    return t ? t.price : null;
  }

  // ─── Helper: tabla por ventana ───────────────────────────────────────────
  function printTable(
    windows: Window[],
    title:   string,
    showAnn: boolean,
  ) {
    console.log('\n' + BOLD);
    console.log(`  ${title}`);
    console.log(BOLD);
    const hdr = showAnn
      ? '  Período         │  BTC  ann%   pct%  Tr  DD │  SOL  ann%   pct%  Tr  DD │  XRP  ann%   pct%  Tr  DD │  MEJOR'
      : '  Período         │  BTC  pct%   PF  Tr  DD  │  SOL  pct%   PF  Tr  DD  │  XRP  pct%   PF  Tr  DD  │  MEJOR';
    console.log(hdr);
    console.log(LINE);

    let [btcSum, solSum, xrpSum] = [0, 0, 0];
    let [btcWins, solWins, xrpWins] = [0, 0, 0];

    for (const win of windows) {
      const btc = runSlice(btcTicks, CFG_BTC, win);
      const sol = runSlice(solTicks, CFG_SOL, win);
      const xrp = runSlice(xrpTicks, CFG_XRP, win);

      btcSum += btc.pct; solSum += sol.pct; xrpSum += xrp.pct;
      const winner = btc.pct >= sol.pct && btc.pct >= xrp.pct ? 'BTC' :
                     sol.pct >= btc.pct && sol.pct >= xrp.pct ? 'SOL' : 'XRP';
      if (winner === 'BTC') btcWins++; else if (winner === 'SOL') solWins++; else xrpWins++;

      const fmt = (r: SliceResult) => showAnn
        ? `${r.emoji} ${String(r.annPct.toFixed(0)).padStart(5)}% ${String(r.pct.toFixed(1)).padStart(6)}% ${String(r.trades).padStart(3)} ${String(r.ddPct.toFixed(1)).padStart(5)}%`
        : `${r.emoji} ${String(r.pct.toFixed(1)).padStart(5)}% ${String(r.pf.toFixed(2)).padStart(5)} ${String(r.trades).padStart(3)} ${String(r.ddPct.toFixed(1)).padStart(5)}%`;

      console.log(`  ${win.label.padEnd(12)}    │ ${fmt(btc)} │ ${fmt(sol)} │ ${fmt(xrp)} │  ${winner}`);
    }

    console.log(LINE);
    const best = btcSum >= solSum && btcSum >= xrpSum ? 'BTC' : solSum >= btcSum && solSum >= xrpSum ? 'SOL' : 'XRP';
    console.log(`  TOTAL pct       │  BTC: ${btcSum.toFixed(1).padStart(6)}%  gana ${btcWins}x  │  SOL: ${solSum.toFixed(1).padStart(6)}%  gana ${solWins}x  │  XRP: ${xrpSum.toFixed(1).padStart(6)}%  gana ${xrpWins}x  │  ${best}`);
  }

  console.log('\n' + BOLD);
  console.log('  ANÁLISIS CORTO PLAZO: BTC (cfg.env) vs SOL (cfg.optimizada) vs XRP (cfg.env)');
  console.log('  Capital base = $10,000 por estrategia  |  Datos: abr2024 → mar2026');
  console.log('  Emoji: 🟢>+5%  🔵+1/5%  ⬜-1/+1%  🟡-5/-1%  🔴<-5%  (% sobre capital)');
  console.log(BOLD);

  // Imprimir precio de referencia
  const priceTable = ['  BTC: '];
  const months = ['2024-04', '2024-07', '2024-10', '2025-01', '2025-04', '2025-07', '2025-10', '2026-01', '2026-03'];
  for (const m of months) {
    const p = priceAt(btcTicks, m);
    if (p) priceTable.push(`${m}=$${Math.round(p / 1000)}k  `);
  }
  console.log(priceTable.join(''));
  const priceTableSol = ['  SOL: '];
  for (const m of months) {
    const p = priceAt(solTicks, m);
    if (p) priceTableSol.push(`${m}=$${Math.round(p)}  `);
  }
  console.log(priceTableSol.join(''));

  printTable(monthly,    'MENSUAL (últimos 24 meses, pct% sobre $10k)',     false);
  printTable(quarterly,  'TRIMESTRAL',                                       true);
  printTable(semiannual, 'SEMESTRAL',                                        true);

  // ─── Recomendación ──────────────────────────────────────────────────────
  // Últimos 3 meses
  const last3m: Window = { label: 'ene-mar26', from: '2026-01-01', to: '2026-03-27', months: 3 };
  const btcNow = runSlice(btcTicks, CFG_BTC, last3m);
  const solNow = runSlice(solTicks, CFG_SOL, last3m);
  const xrpNow = runSlice(xrpTicks, CFG_XRP, last3m);

  // Detectar tendencia: ¿último mes mejor que penúltimo?
  const lastM  = monthly[monthly.length - 1];
  const prev2M = monthly[monthly.length - 2];
  const btcTrend = (runSlice(btcTicks, CFG_BTC, lastM).pct) - (runSlice(btcTicks, CFG_BTC, prev2M).pct);
  const solTrend = (runSlice(solTicks, CFG_SOL, lastM).pct) - (runSlice(solTicks, CFG_SOL, prev2M).pct);
  const xrpTrend = (runSlice(xrpTicks, CFG_XRP, lastM).pct) - (runSlice(xrpTicks, CFG_XRP, prev2M).pct);

  console.log('\n' + BOLD);
  console.log('  RECOMENDACIÓN (basada en datos hasta mar-2026)');
  console.log(BOLD);
  console.log(`  Últimos 3 meses (ene-mar26):  BTC=${btcNow.pct.toFixed(1)}%  SOL=${solNow.pct.toFixed(1)}%  XRP=${xrpNow.pct.toFixed(1)}%`);
  console.log(`  Tendencia (mar vs feb):       BTC Δ${btcTrend>=0?'+':''}${btcTrend.toFixed(1)}%  SOL Δ${solTrend>=0?'+':''}${solTrend.toFixed(1)}%  XRP Δ${xrpTrend>=0?'+':''}${xrpTrend.toFixed(1)}%`);
  console.log('');

  const scores: [string, number][] = (
    [
      ['BTC', btcNow.pct + btcTrend * 0.5],
      ['SOL', solNow.pct + solTrend * 0.5],
      ['XRP', xrpNow.pct + xrpTrend * 0.5],
    ] as [string, number][]
  ).sort((a, b) => b[1] - a[1]);

  console.log(`  Ranking actual: 1°${scores[0][0]}  2°${scores[1][0]}  3°${scores[2][0]}`);
  console.log('');

  const [top] = scores;
  if (top[1] < -3) {
    console.log('  ⚠️  TODOS EN NEGATIVO — Mercado bajista. Opciones:');
    console.log('     A) Pausar el bot (preservar capital hasta señal de giro).');
    console.log('     B) Mantener capital mínimo ($500-1k) en el token menos negativo.');
    console.log('     C) XRP: históricamente el más resistente en bear. config .env actual.');
  } else if (top[1] > 3) {
    console.log(`  ✅ ${top[0]} lidera y con tendencia positiva. Mantener/iniciar con config ${top[0] === 'SOL' ? 'optimizada SOL' : 'activa .env'}.`);
  } else {
    console.log(`  ⬜ Mercado lateral. ${top[0]} es el menos malo. Reducir positionRiskPct a 10-15%.`);
  }

  console.log('');
  console.log('  Configuración para cada horizonte:');
  console.log('  ┌──────────────┬──────────────────────────────────────────────────────────────────┐');
  console.log('  │ Mensual/hoy  │ XRP cfg.env (bear) · SOL cfg.optimizada si hay señal de giro    │');
  console.log('  │ Trimestral   │ Esperar señal técnica (BTC > EMA100d semanal) antes de aumentar │');
  console.log('  │ Semestral    │ Si llega bull: SOL cfg.opt (rsk=20%) > BTC cfg.env              │');
  console.log('  │ Anual+       │ SOL/BTC en ciclo bull → entryMove=1.5 atrStop=5.0 rsk=20-30%   │');
  console.log('  └──────────────┴──────────────────────────────────────────────────────────────────┘');
  console.log(BOLD + '\n');
}

main().catch((e) => { console.error(e); process.exit(1); });
