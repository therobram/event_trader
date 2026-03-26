import { randomUUID } from 'node:crypto';
import { env } from '../infrastructure/config/env.js';
import { createRedisClients } from '../infrastructure/redis/redis-client.js';
import { RedisEventBus } from '../infrastructure/event-bus/redis-event-bus.js';
import { PriceWebSocketAdapter } from '../infrastructure/adapters/websocket/price-websocket-adapter.js';
import { EventTypes } from '../domain/events/domain-events.js';

async function main(): Promise<void> {
  const { publisherClient, subscriberClient } = await createRedisClients(env.redisUrl);
  const eventBus = new RedisEventBus(publisherClient, subscriberClient);
  const wsAdapter = new PriceWebSocketAdapter(env.priceWsUrl);

  wsAdapter.start(async (priceMessage) => {
    await eventBus.publish(EventTypes.MarketPriceTick, {
      eventId: randomUUID(),
      type: EventTypes.MarketPriceTick,
      occurredAt: new Date().toISOString(),
      source: 'price-service.websocket',
      payload: {
        token: priceMessage.token,
        price: priceMessage.price,
        timestamp: priceMessage.timestamp,
        open: priceMessage.open,
        high: priceMessage.high,
        low: priceMessage.low,
        close: priceMessage.close,
        volume: priceMessage.volume,
      }
    });
  });

  console.log('[price-service] running and publishing price ticks');
}

main().catch((error) => {
  console.error('[price-service] fatal error', error);
  process.exit(1);
});
