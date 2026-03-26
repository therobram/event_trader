import { randomUUID } from 'node:crypto';
import { env } from '../infrastructure/config/env.js';
import { createRedisClients } from '../infrastructure/redis/redis-client.js';
import { RedisEventBus } from '../infrastructure/event-bus/redis-event-bus.js';
import { EventTypes } from '../domain/events/domain-events.js';

async function main(): Promise<void> {
  const token = process.argv[2] ?? env.tradeToken;
  const price = Number(process.argv[3] ?? 65000);

  const { publisherClient, subscriberClient } = await createRedisClients(env.redisUrl);
  const eventBus = new RedisEventBus(publisherClient, subscriberClient);

  await eventBus.publish(EventTypes.MarketPriceTick, {
    eventId: randomUUID(),
    type: EventTypes.MarketPriceTick,
    occurredAt: new Date().toISOString(),
    source: 'script.test-publish',
    payload: {
      token,
      price,
      timestamp: new Date().toISOString()
    }
  });

  console.log(`[test-publish] published MarketPriceTick token=${token} price=${price}`);
  await publisherClient.quit();
  await subscriberClient.quit();
}

main().catch((error) => {
  console.error('[test-publish] fatal error', error);
  process.exit(1);
});
