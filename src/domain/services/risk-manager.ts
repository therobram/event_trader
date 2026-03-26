export interface RiskManagerConfig {
  maxDailyLossUsd: number;
  maxConcurrentExposureUsd: number;
  circuitBreakerMinutes: number;
}

export interface RiskSnapshot {
  dailyRealizedPnlUsd: number;
  openExposureUsd: number;
  circuitBreakerUntil: number | null;
  nowUnixMs: number;
}

export interface RiskDecision {
  allowed: boolean;
  reason?: string;
  shouldSetCircuitBreaker: boolean;
  circuitBreakerUntil?: number;
}

export class RiskManager {
  constructor(private readonly config: RiskManagerConfig) {}

  evaluateEntry(snapshot: RiskSnapshot, additionalNotionalUsd: number): RiskDecision {
    if (snapshot.circuitBreakerUntil !== null && snapshot.circuitBreakerUntil > snapshot.nowUnixMs) {
      return {
        allowed: false,
        reason: 'Circuit breaker active',
        shouldSetCircuitBreaker: false
      };
    }

    if (snapshot.dailyRealizedPnlUsd <= -Math.abs(this.config.maxDailyLossUsd)) {
      return {
        allowed: false,
        reason: 'Max daily loss reached',
        shouldSetCircuitBreaker: true,
        circuitBreakerUntil: snapshot.nowUnixMs + this.config.circuitBreakerMinutes * 60 * 1000
      };
    }

    if (snapshot.openExposureUsd + additionalNotionalUsd > this.config.maxConcurrentExposureUsd) {
      return {
        allowed: false,
        reason: 'Max concurrent exposure reached',
        shouldSetCircuitBreaker: false
      };
    }

    return {
      allowed: true,
      shouldSetCircuitBreaker: false
    };
  }
}
