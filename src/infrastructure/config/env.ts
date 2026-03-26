import dotenv from 'dotenv';

dotenv.config();

function envList(key: string, fallback: string[]): string[] {
  const value = process.env[key];
  if (!value) {
    return fallback;
  }
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function envNumber(key: string, fallback: number): number {
  const value = process.env[key];
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const env = {
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  priceWsUrl: process.env.PRICE_WS_URL ?? 'ws://localhost:8081/prices',
  tradeToken: process.env.TRADE_TOKEN ?? 'BTCUSDT',
  tradeTokens: envList('TRADE_TOKENS', ['BTCUSDT', 'SOLUSDT']),
  positionUsd: envNumber('TRADE_POSITION_USD', 0),
  positionSize: envNumber('TRADE_POSITION_SIZE', 0.001),
  maxOpenPositionsPerToken: envNumber('MAX_OPEN_POSITIONS_PER_TOKEN', 1),
  takeProfitEnabled: process.env.TAKE_PROFIT_ENABLED !== 'false',
  takeProfitPct: envNumber('TAKE_PROFIT_PCT', 1.2),
  stopLossPct: envNumber('STOP_LOSS_PCT', 0.8),
  entryMovePct: envNumber('ENTRY_MOVE_PCT', 0.25),
  cooldownSeconds: envNumber('COOLDOWN_SECONDS', 25),
  higherTimeframeFilterEnabled: process.env.HIGHER_TIMEFRAME_FILTER_ENABLED === 'true',
  higherTimeframeMinutes: envNumber('HIGHER_TIMEFRAME_MINUTES', 240),
  atrExitEnabled: process.env.ATR_EXIT_ENABLED === 'true',
  atrPeriod: envNumber('ATR_PERIOD', 14),
  atrStopLossMultiplier: envNumber('ATR_STOP_LOSS_MULTIPLIER', 1.5),
  atrTrailingMultiplier: envNumber('ATR_TRAILING_MULTIPLIER', 2.2),
  breakEvenEnabled: process.env.BREAK_EVEN_ENABLED === 'true',
  breakEvenActivationAtrMultiplier: envNumber('BREAK_EVEN_ACTIVATION_ATR_MULTIPLIER', 1.1),
  breakEvenOffsetPct: envNumber('BREAK_EVEN_OFFSET_PCT', 0.05),
  maxDailyLossUsd: envNumber('MAX_DAILY_LOSS_USD', 150),
  maxConcurrentExposureUsd: envNumber('MAX_CONCURRENT_EXPOSURE_USD', 500),
  circuitBreakerMinutes: envNumber('CIRCUIT_BREAKER_MINUTES', 30),
  emaFilterEnabled: process.env.EMA_FILTER_ENABLED === 'true',
  emaPeriod: envNumber('EMA_PERIOD', 20),
  regimeFilterEnabled: process.env.REGIME_FILTER_ENABLED === 'true',
  slowEmaPeriod: envNumber('SLOW_EMA_PERIOD', 50),
  requireFastEmaAboveSlowEma: process.env.REQUIRE_FAST_EMA_ABOVE_SLOW_EMA !== 'false',
  requirePositiveEmaSlope: process.env.REQUIRE_POSITIVE_EMA_SLOPE !== 'false',
  momentumConfirmationTicks: envNumber('MOMENTUM_CONFIRMATION_TICKS', 0),
  volatilityLookbackTicks: envNumber('VOLATILITY_LOOKBACK_TICKS', 0),
  minVolatilityPct: envNumber('MIN_VOLATILITY_PCT', 0),
  maxDistanceFromEmaPct: envNumber('MAX_DISTANCE_FROM_EMA_PCT', 0),
  volumeLookbackTicks: envNumber('VOLUME_LOOKBACK_TICKS', 0),
  minRelativeVolumeRatio: envNumber('MIN_RELATIVE_VOLUME_RATIO', 0),
  benchmarkToken: process.env.BENCHMARK_TOKEN ?? 'BTCUSDT',
  requireBenchmarkAlignment: process.env.REQUIRE_BENCHMARK_ALIGNMENT === 'true',
  rollingHighLookbackTicks: envNumber('ROLLING_HIGH_LOOKBACK_TICKS', 0),
  maxDrawdownFromRollingHighPct: envNumber('MAX_DRAWDOWN_FROM_ROLLING_HIGH_PCT', 0),
  rsiPeriod: envNumber('RSI_PERIOD', 14),
  rsiOverboughtThreshold: envNumber('RSI_OVERBOUGHT_THRESHOLD', 0),
  takeProfitAtrMultiplier: envNumber('TAKE_PROFIT_ATR_MULTIPLIER', 0),
  maxPositionAgeTicks: envNumber('MAX_POSITION_AGE_TICKS', 0),
  macroDailyEmaFilterEnabled: process.env.MACRO_DAILY_EMA_FILTER_ENABLED === 'true',
  macroDailyEmaPeriod: envNumber('MACRO_DAILY_EMA_PERIOD', 200),
  positionRiskPct: envNumber('POSITION_RISK_PCT', 0),
  trailingStopEnabled: process.env.TRAILING_STOP_ENABLED === 'true',
  trailingStopActivationPct: envNumber('TRAILING_STOP_ACTIVATION_PCT', 0),
  trailingStopDistancePct: envNumber('TRAILING_STOP_DISTANCE_PCT', 0),
  aiDecisionEnabled: process.env.AI_DECISION_ENABLED === 'true',
  aiProvider: process.env.AI_PROVIDER ?? 'gemini',
  aiApiKey: process.env.AI_API_KEY ?? '',
  aiApiUrl: process.env.AI_API_URL ?? '',
  aiModel: process.env.AI_MODEL ?? 'gemini-2.0-flash',
  aiTimeoutMs: envNumber('AI_TIMEOUT_MS', 4000),
  aiFailOpen: process.env.AI_FAIL_OPEN !== 'false',
  aiMinConfidence: envNumber('AI_MIN_CONFIDENCE', 0.55),
  simulatorTokens: envList('SIMULATOR_TOKENS', ['BTCUSDT', 'SOLUSDT']),
  simulatorVolatilityPct: envNumber('SIMULATOR_VOLATILITY_PCT', 2.0),
  solanaPrivateKey: process.env.SOLANA_PRIVATE_KEY ?? '',
  solanaRpcUrl: process.env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com'
} as const;
