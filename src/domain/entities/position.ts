import { randomUUID } from 'node:crypto';
import type { TokenSymbol, TradeSide } from '../events/domain-events.js';

export type PositionStatus = 'OPEN' | 'CLOSED';

export interface PositionProps {
  id: string;
  token: TokenSymbol;
  entryPrice: number;
  peakPrice: number;
  quantity: number;
  openedAt: string;
  closedAt?: string;
  exitPrice?: number;
  status: PositionStatus;
}

export class Position {
  constructor(private readonly props: PositionProps) {}

  static open(input: { token: TokenSymbol; entryPrice: number; quantity: number; openedAt: string }): Position {
    return new Position({
      id: randomUUID(),
      token: input.token,
      entryPrice: input.entryPrice,
      peakPrice: input.entryPrice,
      quantity: input.quantity,
      openedAt: input.openedAt,
      status: 'OPEN'
    });
  }

  withPeakPrice(peakPrice: number): Position {
    if (this.props.status === 'CLOSED' || peakPrice <= this.peakPrice) {
      return this;
    }

    return new Position({
      ...this.props,
      peakPrice
    });
  }

  close(exitPrice: number, closedAt: string): Position {
    if (this.props.status === 'CLOSED') {
      return this;
    }

    return new Position({
      ...this.props,
      exitPrice,
      closedAt,
      status: 'CLOSED'
    });
  }

  unrealizedPnlPct(markPrice: number): number {
    return ((markPrice - this.props.entryPrice) / this.props.entryPrice) * 100;
  }

  realizedPnlPct(): number | null {
    if (this.props.status !== 'CLOSED' || this.props.exitPrice === undefined) {
      return null;
    }
    return ((this.props.exitPrice - this.props.entryPrice) / this.props.entryPrice) * 100;
  }

  expectedClosingSide(): TradeSide {
    return 'SELL';
  }

  toJSON(): PositionProps {
    return { ...this.props };
  }

  get id(): string {
    return this.props.id;
  }

  get token(): TokenSymbol {
    return this.props.token;
  }

  get entryPrice(): number {
    return this.props.entryPrice;
  }

  get quantity(): number {
    return this.props.quantity;
  }

  get peakPrice(): number {
    return this.props.peakPrice;
  }

  get status(): PositionStatus {
    return this.props.status;
  }
}
