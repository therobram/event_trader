import type { TradeDecision, TradeDecisionAdvisor, TradeDecisionContext } from '../../../application/ports/trade-decision-advisor.js';

export class CustomHttpTradeDecisionAdvisor implements TradeDecisionAdvisor {
  constructor(
    private readonly apiUrl: string,
    private readonly timeoutMs: number,
    private readonly failOpen: boolean,
    private readonly minConfidence: number,
    private readonly apiKey?: string,
  ) {}

  async evaluateEntry(context: TradeDecisionContext): Promise<TradeDecision> {
    try {
      const response = await fetch(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({ context }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        throw new Error(`Custom AI API HTTP ${response.status}`);
      }

      const decision = await response.json() as TradeDecision;
      const confidence = Number(decision.confidence ?? 0);

      if (decision.allow && confidence < this.minConfidence) {
        return {
          allow: false,
          confidence,
          reason: `AI confidence below threshold (${confidence.toFixed(2)} < ${this.minConfidence.toFixed(2)})`,
        };
      }

      return {
        allow: Boolean(decision.allow),
        confidence,
        reason: decision.reason,
      };
    } catch (error) {
      if (this.failOpen) {
        return {
          allow: true,
          confidence: 0,
          reason: error instanceof Error ? `AI fallback allow: ${error.message}` : 'AI fallback allow',
        };
      }

      return {
        allow: false,
        confidence: 0,
        reason: error instanceof Error ? error.message : 'AI rejected due to unknown error',
      };
    }
  }
}