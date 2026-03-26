/**
 * Fetches real OHLCV data from Binance public API (no API key required)
 * and writes it as CSV for backtesting.
 *
 * Usage:
 *   tsx src/scripts/fetch-real-data.ts <outputFile> <months> [intervalMinutes=60]
 *
 * Examples:
 *   tsx src/scripts/fetch-real-data.ts data/backtest-real-1y.csv 12 60
 *   tsx src/scripts/fetch-real-data.ts data/backtest-real-3m.csv 3 60
 *
 * Tokens are read from the TRADE_TOKENS env variable.
 * Each Binance request returns up to 1000 candles; pagination is handled automatically.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import { env } from '../infrastructure/config/env.js';

const BINANCE_BASE = 'https://api.binance.com/api/v3';
const MAX_CANDLES_PER_REQUEST = 1000;
const REQUEST_DELAY_MS = 250; // stay well within Binance rate limits

// Map interval minutes → Binance interval string
function toBinanceInterval(minutes: number): string {
  const map: Record<number, string> = {
    1: '1m',
    3: '3m',
    5: '5m',
    15: '15m',
    30: '30m',
    60: '1h',
    120: '2h',
    240: '4h',
    480: '8h',
    720: '12h',
    1440: '1d',
  };
  return map[minutes] ?? '1h';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface RawKline {
  openTime: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
  volume: number;
}

/**
 * Downloads all klines for a symbol between startTime and endTime (inclusive),
 * paginating automatically.
 */
async function fetchAllKlines(
  symbol: string,
  interval: string,
  startTime: number,
  endTime: number,
): Promise<RawKline[]> {
  const result: RawKline[] = [];
  let from = startTime;

  while (from < endTime) {
    const url =
      `${BINANCE_BASE}/klines` +
      `?symbol=${encodeURIComponent(symbol)}` +
      `&interval=${interval}` +
      `&startTime=${from}` +
      `&endTime=${endTime}` +
      `&limit=${MAX_CANDLES_PER_REQUEST}`;

    const response = await fetch(url);
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Binance API error [${symbol}]: HTTP ${response.status} — ${body}`);
    }

    // Each element: [openTime, open, high, low, close, volume, closeTime, ...]
    const data = (await response.json()) as unknown[][];

    if (data.length === 0) break;

    for (const kline of data) {
      result.push({
        openTime: Number(kline[0]),
        openPrice: Number(kline[1]),
        highPrice: Number(kline[2]),
        lowPrice: Number(kline[3]),
        closePrice: Number(kline[4]),
        volume: Number(kline[5]),
      });
    }

    // Advance past the last candle to avoid re-fetching it
    const lastOpenTime = Number(data[data.length - 1][0]);
    const nextFrom = lastOpenTime + 1;

    if (nextFrom <= from) break; // safety guard against infinite loops
    from = nextFrom;

    if (data.length < MAX_CANDLES_PER_REQUEST) break; // no more pages
    await sleep(REQUEST_DELAY_MS);
  }

  return result;
}

async function main(): Promise<void> {
  const outputFile = process.argv[2] ?? 'data/backtest-real.csv';
  const months = Number(process.argv[3] ?? 12);
  const intervalMinutes = Number(process.argv[4] ?? 60);
  const interval = toBinanceInterval(intervalMinutes);

  const endTime = Date.now();
  // Use 30-day months as approximation (standard in trading)
  const startTime = endTime - months * 30 * 24 * 60 * 60 * 1000;

  console.log(
    `[fetch-real-data] Tokens  : ${env.tradeTokens.join(', ')}`,
  );
  console.log(
    `[fetch-real-data] Period  : ${new Date(startTime).toISOString().slice(0, 10)} → ${new Date(endTime).toISOString().slice(0, 10)}  (${months} months)`,
  );
  console.log(
    `[fetch-real-data] Interval: ${interval} (${intervalMinutes} min)`,
  );
  console.log(`[fetch-real-data] Output  : ${outputFile}\n`);

  const rows: string[] = ['timestamp,token,open,high,low,close,volume,price'];
  let totalCandles = 0;

  for (const token of env.tradeTokens) {
    process.stdout.write(`[fetch-real-data] Downloading ${token}...`);
    try {
      const klines = await fetchAllKlines(token, interval, startTime, endTime);
      for (const k of klines) {
        rows.push(`${new Date(k.openTime).toISOString()},${token},${k.openPrice},${k.highPrice},${k.lowPrice},${k.closePrice},${k.volume},${k.closePrice}`);
      }
      totalCandles += klines.length;
      console.log(` ${klines.length} candles ✓`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(` FAILED ✗`);
      console.warn(`[fetch-real-data] WARNING: Skipping ${token} — ${msg}`);
    }

    await sleep(REQUEST_DELAY_MS);
  }

  if (rows.length < 2) {
    console.error('[fetch-real-data] No data downloaded. Check token names and network access.');
    process.exit(1);
  }

  await mkdir('data', { recursive: true });
  await writeFile(outputFile, rows.join('\n') + '\n', 'utf-8');

  console.log(
    `\n[fetch-real-data] Done — ${totalCandles} candles total written to ${outputFile}`,
  );
}

main().catch((err) => {
  console.error('[fetch-real-data] Fatal error:', err);
  process.exit(1);
});
