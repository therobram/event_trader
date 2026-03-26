import type { EventBus } from '../../application/ports/event-bus.js';
import type { EventEnvelope, EventType } from '../../domain/events/domain-events.js';
import { ChannelByEventType } from '../config/channels.js';
import type { AppRedisClient } from '../redis/types.js';

export class RedisEventBus implements EventBus {
  constructor(
    private readonly publisher: AppRedisClient,
    private readonly subscriber: AppRedisClient
  ) {}

  async publish<TPayload>(eventType: EventType, event: EventEnvelope<TPayload>): Promise<void> {
    const channel = ChannelByEventType[eventType];
    await this.publisher.publish(channel, JSON.stringify(event));
  }

  async subscribe<TPayload>(
    eventType: EventType,
    handler: (event: EventEnvelope<TPayload>) => Promise<void>
  ): Promise<void> {
    const channel = ChannelByEventType[eventType];
    await this.subscriber.subscribe(channel, async (rawMessage: string) => {
      const parsed = JSON.parse(rawMessage) as EventEnvelope<TPayload>;
      await handler(parsed);
    });
  }
}
