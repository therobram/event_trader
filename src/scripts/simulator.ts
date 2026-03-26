import { WebSocketServer } from 'ws';
import { env } from '../infrastructure/config/env.js';

const port = Number(process.env.SIMULATOR_PORT ?? 8081);
const tokens = env.simulatorTokens;
const state: Record<string, number> = Object.fromEntries(
  tokens.map((token) => {
    if (token.toUpperCase().includes('BTC')) {
      return [token, 65000];
    }
    if (token.toUpperCase().includes('SOL')) {
      return [token, 145];
    }
    return [token, 1.0];
  })
);

const wss = new WebSocketServer({ port, path: '/prices' });

function nextPrice(previous: number): number {
  const delta = (Math.random() - 0.5) * (env.simulatorVolatilityPct / 100);
  return Number((previous * (1 + delta)).toFixed(4));
}

wss.on('connection', (socket) => {
  const timer = setInterval(() => {
    for (const token of tokens) {
      const open = state[token];
      const close = nextPrice(state[token]);
      const high = Number(Math.max(open, close) * (1 + Math.random() * 0.002)).toFixed(4);
      const low = Number(Math.min(open, close) * (1 - Math.random() * 0.002)).toFixed(4);
      const volume = Number((Math.random() * 1000 + 100).toFixed(2));
      state[token] = close;
      socket.send(
        JSON.stringify({
          token,
          price: close,
          open,
          high: Number(high),
          low: Number(low),
          close,
          volume,
          timestamp: new Date().toISOString()
        })
      );
    }
  }, 1000);

  socket.on('close', () => {
    clearInterval(timer);
  });
});

console.log(`[simulator] ws://localhost:${port}/prices streaming random ticks`);
