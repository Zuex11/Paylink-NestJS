import { paymentChecks, topUpChecks } from './fraud-checks';

// A chain must be an ordinary object. JavaScript treats anything with a
// then() method as a promise: awaiting it, or returning it from an async
// function, calls then() and waits for an answer that never comes.

const withinMs = <T>(work: Promise<T>, ms: number): Promise<T | 'HUNG'> =>
  Promise.race([
    work,
    new Promise<'HUNG'>((resolve) => setTimeout(() => resolve('HUNG'), ms)),
  ]);

it.each([
  ['payments', paymentChecks],
  ['top-ups', topUpChecks],
])(
  'the %s chain can be returned from an async function and awaited',
  async (_name, build) => {
    const load = async () => {
      await Promise.resolve();
      return build();
    };
    const chain = await withinMs(load(), 200);
    expect(chain).not.toBe('HUNG');
    expect(chain).toHaveProperty('check');
  },
);
