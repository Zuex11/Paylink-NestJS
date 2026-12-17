import { Injectable } from '@nestjs/common';
import { MockProvider } from '../accounts/sms.provider';

/** Push messages, addressed to the user's id (no device registry). */
@Injectable()
export class MockPushProvider extends MockProvider {}

/** Email, only for customers who gave one (C5). */
@Injectable()
export class MockEmailProvider extends MockProvider {}
