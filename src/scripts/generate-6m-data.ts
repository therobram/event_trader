import { writeFile, mkdir } from 'node:fs/promises';
import { env } from '../infrastructure/config/env.js';

interface PriceState {
  price: number;
  drift: number;
  vol: number;
}

function initialPrice(token: string): number {
  const upper = token.toUpperCase();
  if (upper.includes('BTC')) {
    return 65000;
  }
  if (upper.includes('SOL')) {
    return 145;
  }
  if (upper.includes('BONK')) {
    return 0.000024;
  }
  if (upper.includes('WIF')) {
    return 2.1;
  }
  return 1.0;
}

function seededRandom(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 9301 + 49297) % 233280;
    return value / 233280;
  };
}

async function main(): Promise<void> {
  const output = process.argv[2] ?? 'data/backtest-6m.csv';
  const start = new Date(process.argv[3] ?? '2025-09-24T00:00:00.000Z');
  const end = new Date(process.argv[4] ?? '2026-03-24T00:00:00.000Z');
  const stepMinutes = Number(process.argv[5] ?? 60);

  const rand = seededRandom(42);
  const states = new Map<string, PriceState>();
  for (const token of env.tradeTokens) {
    const baseVol = token.toUpperCase().includes('BONK') || token.toUpperCase().includes('WIF') ? 0.06 : 0.02;
    states.set(token, {
      price: initialPrice(token),
      drift: (rand() - 0.5) * 0.002,
      vol: baseVol
    });
  }

  const lines: string[] = ['timestamp,token,price'];
  for (let ts = start.getTime(); ts <= end.getTime(); ts += stepMinutes * 60 * 1000) {
    const regimeShock = (rand() - 0.5) * 0.01;

    for (const token of env.tradeTokens) {
      const state = states.get(token);
      if (!state) {
        continue;
      }

      const gaussianLike = (rand() + rand() + rand() - 1.5) / 1.5;
      const move = state.drift + regimeShock + gaussianLike * state.vol;
      state.price = Math.max(state.price * (1 + move), 0.00000001);

      lines.push(`${new Date(ts).toISOString()},${token},${state.price.toFixed(8)}`);
    }
  }

  await mkdir('data', { recursive: true });
  await writeFile(output, `${lines.join('\n')}\n`, 'utf-8');
  console.log(`[generate-6m-data] wrote ${output} with ${lines.length - 1} rows`);
}

main().catch((error) => {
  console.error('[generate-6m-data] fatal error', error);
  process.exit(1);
});
