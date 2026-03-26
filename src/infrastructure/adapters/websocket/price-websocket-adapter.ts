import WebSocket from 'ws';

export interface IncomingPriceMessage {
  token: string;
  price: number;
  timestamp: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
}

export class PriceWebSocketAdapter {
  private socket: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;

  constructor(private readonly url: string) {}

  start(onPrice: (message: IncomingPriceMessage) => Promise<void>): void {
    this.socket = new WebSocket(this.url);

    this.socket.on('open', () => {
      console.log(`[price-service] connected to websocket: ${this.url}`);
    });

    this.socket.on('message', async (data) => {
      try {
        const parsed = this.normalizePayload(data.toString());
        if (!parsed) {
          return;
        }
        await onPrice(parsed);
      } catch (error) {
        console.error('[price-service] failed to process websocket message', error);
      }
    });

    this.socket.on('close', () => {
      console.warn('[price-service] websocket closed. reconnecting...');
      this.scheduleReconnect(onPrice);
    });

    this.socket.on('error', (error) => {
      console.error('[price-service] websocket error', error);
    });
  }

  stop(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.socket?.close();
    this.socket = null;
  }

  private scheduleReconnect(onPrice: (message: IncomingPriceMessage) => Promise<void>): void {
    if (this.reconnectTimer) {
      return;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.start(onPrice);
    }, 1500);
  }

  private normalizePayload(raw: string): IncomingPriceMessage | null {
    const payload = JSON.parse(raw) as Record<string, unknown>;

    if (typeof payload.token === 'string' && typeof payload.price === 'number') {
      return {
        token: payload.token,
        price: payload.price,
        timestamp:
          typeof payload.timestamp === 'string' ? payload.timestamp : new Date().toISOString(),
        open: typeof payload.open === 'number' ? payload.open : undefined,
        high: typeof payload.high === 'number' ? payload.high : undefined,
        low: typeof payload.low === 'number' ? payload.low : undefined,
        close: typeof payload.close === 'number' ? payload.close : undefined,
        volume: typeof payload.volume === 'number' ? payload.volume : undefined,
      };
    }

    if (typeof payload.s === 'string' && typeof payload.k === 'object' && payload.k !== null) {
      const kline = payload.k as Record<string, unknown>;
      const open = Number(kline.o);
      const high = Number(kline.h);
      const low = Number(kline.l);
      const close = Number(kline.c);
      const volume = Number(kline.v);

      if ([open, high, low, close].every((value) => Number.isFinite(value))) {
        return {
          token: payload.s,
          price: close,
          timestamp: typeof kline.t === 'number' ? new Date(kline.t).toISOString() : new Date().toISOString(),
          open,
          high,
          low,
          close,
          volume: Number.isFinite(volume) ? volume : undefined,
        };
      }
    }

    if (typeof payload.s === 'string' && typeof payload.c === 'string') {
      const price = Number(payload.c);
      if (Number.isFinite(price)) {
        return {
          token: payload.s,
          price,
          timestamp: new Date().toISOString()
        };
      }
    }

    return null;
  }
}
