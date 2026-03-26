import type { TradeDecision, TradeDecisionAdvisor, TradeDecisionContext } from '../../../application/ports/trade-decision-advisor.js';

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

export class GeminiTradeDecisionAdvisor implements TradeDecisionAdvisor {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly timeoutMs: number,
    private readonly minConfidence: number,
    private readonly failOpen: boolean,
    private readonly apiUrl?: string,
  ) {}

  async evaluateEntry(context: TradeDecisionContext): Promise<TradeDecision> {
    try {
      const prompt = [
        'You are a crypto trading risk filter.',
        'Decide if this LONG entry candidate should be allowed.',
        'Respond only as JSON: {"allow": boolean, "confidence": number, "reason": string}.',
        'Confidence must be between 0 and 1.',
        'Context:',
        JSON.stringify(context),
      ].join('\n');

      const response = await fetch(
        this.apiUrl ?? `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
            },
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );

      if (!response.ok) {
        let detail = '';
        try {
          const errBody = await response.json() as { error?: { message?: string; status?: string } };
          detail = errBody?.error?.message ?? JSON.stringify(errBody);
        } catch {
          detail = await response.text().catch(() => '');
        }
        throw new Error(`Gemini API HTTP ${response.status}: ${detail}`);
      }

      const parsed = await response.json() as GeminiResponse;
      const text = parsed.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim();
      if (!text) {
        throw new Error('Gemini returned empty content');
      }

      const json = JSON.parse(text) as TradeDecision;
      const confidence = Number(json.confidence ?? 0);

      if (!json.allow) {
        return {
          allow: false,
          confidence,
          reason: json.reason ?? 'AI rejected the trade',
        };
      }

      if (confidence < this.minConfidence) {
        return {
          allow: false,
          confidence,
          reason: `AI confidence below threshold (${confidence.toFixed(2)} < ${this.minConfidence.toFixed(2)})`,
        };
      }

      return {
        allow: true,
        confidence,
        reason: json.reason ?? 'AI approved the trade',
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