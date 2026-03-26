export interface TradeDecisionContext {
  token: string;
  timestamp: string;
  price: number;
  lastSeenPrice: number | null;
  ema?: number | null;
  slowEma?: number | null;
  previousEma?: number | null;
  higherTimeframeEma?: number | null;
  recentPrices: number[];
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
}

export interface TradeDecision {
  allow: boolean;
  confidence?: number;
  reason?: string;
}

export interface TradeDecisionAdvisor {
  evaluateEntry(context: TradeDecisionContext): Promise<TradeDecision>;
}