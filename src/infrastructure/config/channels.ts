import { EventTypes, type EventType } from '../../domain/events/domain-events.js';

export const ChannelByEventType: Record<EventType, string> = {
  [EventTypes.MarketPriceTick]: 'eventtrader.market.price.tick',
  [EventTypes.TradeSignal]: 'eventtrader.trade.signal',
  [EventTypes.TradeExecuted]: 'eventtrader.trade.executed',
  [EventTypes.AlertRaised]: 'eventtrader.alert.raised'
};
