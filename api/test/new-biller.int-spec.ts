import { DataSource } from 'typeorm';
import { AccountAccess } from '../src/accounts/account-access';
import {
  BillerGateway,
  PayAnswer,
  SettlementLine,
  StatusAnswer,
} from '../src/billers/biller-gateway';
import { BillerGatewayFactory } from '../src/billers/biller-gateway.factory';
import { TimeoutGateway } from '../src/billers/timeout.gateway';
import { CatalogService } from '../src/catalog/catalog.service';
import { FeesService } from '../src/fees/fees.service';
import { CheckoutService } from '../src/payments/checkout.service';
import { PaymentProcessor } from '../src/payments/payment-processor';
import { PaymentsService } from '../src/payments/payments.service';
import { Money } from '../src/shared/money/money';
import { WalletService } from '../src/wallet/wallet.service';
import { TestDatabase } from './support/test-database';

// Hard case 8 (brief section 2.7, NFR-4): "a new biller must be added: only
// a new integration and configuration are added; existing modules are
// unchanged". NetWave exists only in this file: one adapter, one line in
// the factory, and one biller added by an admin. Catalog, Payments, Fees
// and Wallet are the real ones, as they are.

/** The new integration. */
class NetWaveGateway implements BillerGateway {
  inquire = () => Promise.resolve(Money.of('180.00'));
  pay = (req: { account: string }): Promise<PayAnswer> =>
    Promise.resolve(
      req.account.endsWith('0000')
        ? { kind: 'refused', code: 'NW-1', reason: 'The line is closed.' }
        : { kind: 'confirmed' },
    );
  status = (): Promise<StatusAnswer> => Promise.resolve('PAID');
  settlement = (): Promise<SettlementLine[]> => Promise.resolve([]);
}

/** The factory with its one new line. */
class FactoryWithNetWave extends BillerGatewayFactory {
  create(integrationType: string, timeoutMs: number): BillerGateway {
    return integrationType === 'BATCH_CSV'
      ? new TimeoutGateway(new NetWaveGateway(), timeoutMs)
      : super.create(integrationType, timeoutMs);
  }
}

const db = new TestDatabase('new_biller');
let ds: DataSource;
let wallets: WalletService;
let checkout: CheckoutService;
let serviceId: string;

beforeAll(async () => {
  ds = await db.start();
  wallets = new WalletService(ds);
  const catalog = new CatalogService(ds);
  const fees = new FeesService(ds);
  const gateways = new FactoryWithNetWave();
  checkout = new CheckoutService(
    ds,
    catalog,
    fees,
    gateways,
    new PaymentsService(ds, wallets, fees, catalog, new AccountAccess()),
    new PaymentProcessor(ds, wallets, fees, gateways),
  );
  // The configuration: what an admin sends to POST /admin/billers.
  await catalog.createBiller('admin', {
    name: 'NetWave',
    category: 'INTERNET',
    integrationType: 'BATCH_CSV',
    services: [
      {
        name: 'Internet bill',
        minAmount: '5.00',
        maxAmount: '10000.00',
        allowsPartialPayment: false,
        amountSource: 'BILL_INQUIRY',
        inputFields: [
          {
            name: 'Line number',
            type: 'text',
            required: true,
            validationRule: '^\\d{8}$',
          },
        ],
      },
    ],
  });
  serviceId = (await catalog.listBillers())[0].services[0].id;
});
afterAll(() => db.stop());

async function pay(line: string, key: string) {
  const [u]: { id: string }[] = await ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, 'x', 'CUSTOMER', 'ACTIVE', 'BASIC') RETURNING id`,
    [`0100000${key}`],
  );
  const walletId = await wallets.openWallet('CUSTOMER', {
    userAccountId: u.id,
  });
  await wallets.topUp({
    walletId,
    amount: Money.of('500.00'),
    ref: `SEED-${key}`,
    reason: 'seed',
    actor: 'test',
  });
  const payment = await checkout.pay({
    senderId: u.id,
    senderRole: 'CUSTOMER',
    key,
    billerServiceId: serviceId,
    inputValues: { 'Line number': line },
    amount: Money.of('180.00'),
  });
  const { available, held } = await wallets.balance(walletId);
  return { payment, available: available.toString(), held: held.toString() };
}

it('hard case 8: the inquiry gives the bill and the internet fee: 180.00 + 2.00 = 182.00', async () => {
  const bill = await checkout.inquire({
    billerServiceId: serviceId,
    inputValues: { 'Line number': '12345678' },
  });
  expect([bill.amount, bill.fee, bill.total].map(String)).toEqual([
    '180.00',
    '2.00',
    '182.00',
  ]);
});

it('hard case 8: a payment completes and is charged once', async () => {
  const { payment, available, held } = await pay('12345678', '8001');
  expect(payment.state).toBe('Completed');
  expect([available, held]).toEqual(['318.00', '0.00']);
});

it('hard case 8: a refusal returns the money, with its own reason', async () => {
  const { payment, available, held } = await pay('12340000', '8002');
  expect([payment.state, payment.reason]).toEqual([
    'Refunded',
    'The line is closed.',
  ]);
  expect([available, held]).toEqual(['500.00', '0.00']);
});
