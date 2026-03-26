import { env } from '../infrastructure/config/env.js';
import { createRedisClients } from '../infrastructure/redis/redis-client.js';
import { RedisEventBus } from '../infrastructure/event-bus/redis-event-bus.js';
import {
  EventTypes,
  type PriceTickPayload,
  type TradeExecutedPayload
} from '../domain/events/domain-events.js';

async function main(): Promise<void> {
  const { commandClient, publisherClient, subscriberClient } = await createRedisClients(env.redisUrl);
  const eventBus = new RedisEventBus(publisherClient, subscriberClient);

  await eventBus.subscribe<PriceTickPayload>(EventTypes.MarketPriceTick, async (event) => {
    await commandClient.hIncrBy('analytics:market', `ticks:${event.payload.token}`, 1);
    await commandClient.hSet('analytics:last-price', event.payload.token, event.payload.price.toString());
  });

  await eventBus.subscribe<TradeExecutedPayload>(EventTypes.TradeExecuted, async (event) => {
    await commandClient.hIncrBy('analytics:trades', `count:${event.payload.token}`, 1);
    await commandClient.hIncrByFloat(
      'analytics:trades',
      `notional:${event.payload.token}`,
      event.payload.quantity * event.payload.price
    );
  });

  console.log('[analytics-worker] collecting event metrics in Redis hashes');
}

main().catch((error) => {
  console.error('[analytics-worker] fatal error', error);
  process.exit(1);
});
