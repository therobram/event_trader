import { randomUUID } from 'node:crypto';
import type { TradeExecutor } from '../../../application/use-cases/execute-trade-signal.js';

interface SolanaAdapterConfig {
  rpcUrl: string;
  privateKey: string;
}

export class SolanaAdapter implements TradeExecutor {
  constructor(private readonly config: SolanaAdapterConfig) {}

  async executeSwap(input: {
    token: string;
    side: 'BUY' | 'SELL';
    quantity: number;
    expectedPrice: number;
  }): Promise<{ txHash: string }> {
    // Mock execution path. Replace by real swap SDK integration in production.
    const prefix = this.config.privateKey ? 'sim-signed' : 'sim-unsigned';
    return {
      txHash: `${prefix}-${input.side}-${input.token}-${randomUUID()}`
    };
  }
}
