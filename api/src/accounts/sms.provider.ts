import { Injectable, Logger } from '@nestjs/common';

/**
 * Decision D3: messages go through mock providers. They write the message
 * to the log and keep it in memory (for tests); nothing real is sent. Tests
 * can make a provider "down" (every send fails) or slow (delayMs). A real
 * provider can replace a mock without other changes.
 */
export abstract class MockProvider {
  private readonly logger = new Logger(this.constructor.name);
  readonly sent: { to: string; text: string }[] = [];
  down = false;
  delayMs = 0;

  async send(to: string, text: string): Promise<void> {
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
    if (this.down) {
      throw new Error('PROVIDER_DOWN');
    }
    this.sent.push({ to, text });
    this.logger.log(`to ${to}: ${text}`);
  }
}

/** SMS: OTPs (US-02) and notifications (NOT-01). */
@Injectable()
export class MockSmsProvider extends MockProvider {}
