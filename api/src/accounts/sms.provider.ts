import { Injectable, Logger } from '@nestjs/common';

/**
 * Decision D3: OTPs and SMS go through a mock provider. It writes the
 * message to the log and keeps it in memory (for tests); no real SMS is
 * sent. A real provider can replace this class without other changes.
 */
@Injectable()
export class MockSmsProvider {
  private readonly logger = new Logger('MockSms');
  readonly sent: { to: string; text: string }[] = [];

  send(to: string, text: string): void {
    this.sent.push({ to, text });
    this.logger.log(`to ${to}: ${text}`);
  }
}
