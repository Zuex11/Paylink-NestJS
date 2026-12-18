import http from 'node:http';
import { AddressInfo } from 'node:net';
import { Money } from '../shared/money/money';
import { AquaCoGateway } from './aquaco.gateway';
import { BillerGateway } from './biller-gateway';
import { ElectroCoGateway } from './electroco.gateway';
import { TimeoutGateway } from './timeout.gateway';
import { TopUpNetGateway } from './topupnet.gateway';

// PAY-05, US-21 against a biller that accepts the connection and never
// answers. After the timeout an inquiry or a re-query must also CANCEL its
// HTTP request, or every slow biller leaves connections open. A payment
// must not be cancelled: its late answer still resolves it (#27, #28).

let server: http.Server;
let base: string;
let open: Set<http.ServerResponse>;

beforeEach(async () => {
  open = new Set();
  server = http.createServer((_req, res) => {
    open.add(res);
    res.on('close', () => open.delete(res));
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

const adapters: [string, () => BillerGateway][] = [
  ['ElectroCo', () => new ElectroCoGateway(base, 'unit-test-secret')],
  ['AquaCo', () => new AquaCoGateway(base)],
  ['TopUpNet', () => new TopUpNetGateway(base, 'http://localhost:1')],
];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

it.each(adapters)(
  '%s: a re-query with no answer -> NO_ANSWER, and the request is cancelled',
  async (_name, make) => {
    const result = await new TimeoutGateway(make(), 100).status('PL-1');
    expect(result).toBe('NO_ANSWER');
    await pause(50);
    expect(open.size).toBe(0);
  },
);

it.each(adapters.slice(0, 2))(
  '%s: an inquiry with no answer -> BILLER_TIMEOUT, and the request is cancelled',
  async (_name, make) => {
    await expect(new TimeoutGateway(make(), 100).inquire('1')).rejects.toThrow(
      /BILLER_TIMEOUT/,
    );
    await pause(50);
    expect(open.size).toBe(0);
  },
);

it.each(adapters)(
  '%s: a payment with no answer -> timeout, and the request stays open for the late answer',
  async (_name, make) => {
    const result = await new TimeoutGateway(make(), 100).pay({
      reference: 'PL-1',
      account: '1',
      amount: Money.of('10.00'),
    });
    expect(result.kind).toBe('timeout');
    if (result.kind === 'timeout') result.late.catch(() => undefined);
    await pause(50);
    expect(open.size).toBe(1);
  },
);

it.each(adapters.slice(0, 2))(
  '%s: the biller cannot be reached at all -> BILLER_TIMEOUT with the US-21 message, not a server error',
  async (_name, make) => {
    const gateway = make();
    server.closeAllConnections();
    await new Promise((r) => server.close(r)); // connection refused
    await expect(
      new TimeoutGateway(gateway, 1000).inquire('1'),
    ).rejects.toThrow(
      'BILLER_TIMEOUT: The biller is not responding. Please try again later.',
    );
  },
);

it('an answer with its own code is passed on as it is', async () => {
  const inner = {
    inquire: () => Promise.reject(new Error('BILL_NOT_FOUND: no bill')),
  } as unknown as BillerGateway;
  await expect(new TimeoutGateway(inner, 1000).inquire('1')).rejects.toThrow(
    'BILL_NOT_FOUND: no bill',
  );
});
