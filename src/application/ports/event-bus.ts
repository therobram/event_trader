import type { EventEnvelope, EventType } from '../../domain/events/domain-events.js';

export interface EventBus {
  publish<TPayload>(eventType: EventType, event: EventEnvelope<TPayload>): Promise<void>;
  subscribe<TPayload>(eventType: EventType, handler: (event: EventEnvelope<TPayload>) => Promise<void>): Promise<void>;
}
