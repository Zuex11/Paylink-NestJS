import { Logger } from '@nestjs/common';
import type { DomainEvent, EventTransport } from './domain-events';

/**
 * Events delivered inside the process, in the background. Each queue gets
 * every event; a handler that fails is logged and stops nobody.
 */
export class InProcessTransport implements EventTransport {
  private readonly logger = new Logger('InProcessEvents');
  private readonly queues = new Map<
    string,
    (event: DomainEvent) => Promise<void>
  >();
  private readonly pending = new Set<Promise<void>>();

  start(): void {
    // nothing to connect to
  }

  subscribe(
    queue: string,
    handler: (event: DomainEvent) => Promise<void>,
  ): Promise<void> {
    this.queues.set(queue, handler);
    return Promise.resolve();
  }

  publish(event: DomainEvent): Promise<void> {
    for (const [queue, handler] of this.queues) {
      const work = Promise.resolve()
        .then(() => handler(event))
        .catch((error) =>
          this.logger.error(
            `${queue} failed on ${event.type}: ${String(error)}`,
          ),
        );
      this.pending.add(work);
      void work.finally(() => this.pending.delete(work));
    }
    return Promise.resolve();
  }

  async idle(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
