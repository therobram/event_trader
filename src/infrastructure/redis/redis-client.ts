import { createClient } from 'redis';
import type { AppRedisClient } from './types.js';

export async function createRedisClients(redisUrl: string): Promise<{
  commandClient: AppRedisClient;
  publisherClient: AppRedisClient;
  subscriberClient: AppRedisClient;
}> {
  const commandClient = createClient({ url: redisUrl });
  const publisherClient = createClient({ url: redisUrl });
  const subscriberClient = createClient({ url: redisUrl });

  await commandClient.connect();
  await publisherClient.connect();
  await subscriberClient.connect();

  return {
    commandClient,
    publisherClient,
    subscriberClient
  };
}
