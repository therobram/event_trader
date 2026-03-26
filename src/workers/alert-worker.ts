import { env } from '../infrastructure/config/env.js';
import { createRedisClients } from '../infrastructure/redis/redis-client.js';
import { RedisEventBus } from '../infrastructure/event-bus/redis-event-bus.js';
import {
  EventTypes,
  type AlertPayload,
  type TradeExecutedPayload,
  type EventEnvelope
} from '../domain/events/domain-events.js';

function formatAlert(event: EventEnvelope<TradeExecutedPayload>): string {
  const direction = event.payload.side;
  const token = event.payload.token;
  const price = event.payload.price.toFixed(2);
  const qty = event.payload.quantity;
  return `[alert-worker] ${direction} ${qty} ${token} @ ${price} reason=${event.payload.reason} tx=${event.payload.txHash}`;
}

async function main(): Promise<void> {
  const { publisherClient, subscriberClient } = await createRedisClients(env.redisUrl);
  const eventBus = new RedisEventBus(publisherClient, subscriberClient);

  await eventBus.subscribe<AlertPayload>(EventTypes.AlertRaised, async (event) => {
    console.log(`[alert-worker] ${event.payload.level} ${event.payload.message}`, event.payload.metadata ?? {});
  });

  await eventBus.subscribe<TradeExecutedPayload>(EventTypes.TradeExecuted, async (event) => {
    console.log(formatAlert(event));
  });

  console.log('[alert-worker] listening for trade execution alerts');
}

main().catch((error) => {
  console.error('[alert-worker] fatal error', error);
  process.exit(1);
});
