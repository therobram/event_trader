import { env } from '../infrastructure/config/env.js';
import type { TradeDecisionAdvisor, TradeDecisionContext } from '../application/ports/trade-decision-advisor.js';
import { GeminiTradeDecisionAdvisor } from '../infrastructure/adapters/ai/gemini-trade-decision-advisor.js';
import { CustomHttpTradeDecisionAdvisor } from '../infrastructure/adapters/ai/custom-http-trade-decision-advisor.js';

function createAdvisor(): TradeDecisionAdvisor {
  if (env.aiProvider === 'custom' && env.aiApiUrl) {
    return new CustomHttpTradeDecisionAdvisor(
      env.aiApiUrl,
      env.aiTimeoutMs,
      env.aiFailOpen,
      env.aiMinConfidence,
      env.aiApiKey || undefined,
    );
  }

  if (env.aiProvider === 'gemini' && env.aiApiKey) {
    return new GeminiTradeDecisionAdvisor(
      env.aiApiKey,
      env.aiModel,
      env.aiTimeoutMs,
      env.aiMinConfidence,
      env.aiFailOpen,
      env.aiApiUrl || undefined,
    );
  }

  throw new Error('AI advisor is not configured. Set AI_PROVIDER and AI_API_KEY or AI_API_URL in .env');
}

async function main(): Promise<void> {
  const context: TradeDecisionContext = {
    token: process.argv[2] ?? 'SOLUSDT',
    timestamp: new Date().toISOString(),
    price: Number(process.argv[3] ?? 145.25),
    lastSeenPrice: Number(process.argv[4] ?? 144.1),
    ema: Number(process.argv[5] ?? 143.8),
    slowEma: Number(process.argv[6] ?? 141.2),
    previousEma: Number(process.argv[7] ?? 143.4),
    higherTimeframeEma: Number(process.argv[8] ?? 139.7),
    recentPrices: [142.8, 143.6, 144.2, 145.25],
    open: 144.0,
    high: 145.8,
    low: 143.7,
    close: 145.25,
    volume: 18250,
  };

  const advisor = createAdvisor();
  const decision = await advisor.evaluateEntry(context);

  console.log('[test-ai-advisor] context');
  console.log(JSON.stringify(context, null, 2));
  console.log('\n[test-ai-advisor] decision');
  console.log(JSON.stringify(decision, null, 2));
}

main().catch((error) => {
  console.error('[test-ai-advisor] fatal error', error);
  process.exit(1);
});