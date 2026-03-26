export type TokenSymbol = string;

export const EventTypes = {
  MarketPriceTick: 'MarketPriceTick',
  TradeSignal: 'TradeSignal',
  TradeExecuted: 'TradeExecuted',
  AlertRaised: 'AlertRaised'
} as const;

export type EventType = (typeof EventTypes)[keyof typeof EventTypes];

export interface EventEnvelope<TPayload> {
  eventId: string;
  type: EventType;
  occurredAt: string;
  source: string;
  payload: TPayload;
}

export interface PriceTickPayload {
  token: TokenSymbol;
  price: number;
  timestamp: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
  atr?: number;
}

export type TradeSide = 'BUY' | 'SELL';

export interface TradeSignalPayload {
  token: TokenSymbol;
  side: TradeSide;
  price: number;
  reason: 'ENTRY' | 'TAKE_PROFIT' | 'STOP_LOSS' | 'TRAILING_STOP' | 'TIME_STOP';
  triggerEventId: string;
  requestedAt: string;
  quantity: number;
  positionId?: string;
}

export interface TradeExecutedPayload {
  token: TokenSymbol;
  side: TradeSide;
  price: number;
  quantity: number;
  executedAt: string;
  executionId: string;
  reason: TradeSignalPayload['reason'];
  positionId: string;
  triggerEventId: string;
  txHash: string;
}

export interface AlertPayload {
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  metadata?: Record<string, string | number | boolean>;
}
