/**
 * State pattern. What a payment may do next depends on its state: only
 * the 9 transitions of PAY-01 exist. Each state is one class that
 * overrides only the moves it allows; every other move falls through to
 * the base class and is refused with INVALID_STATE_TRANSITION. The
 * service asks the current state object for the next one instead of
 * switching on a status string, so a forbidden move cannot slip through
 * an if/else that someone forgot to update.
 */

export type PaymentStateName =
  | 'Initiated'
  | 'FundsHeld'
  | 'SentToBiller'
  | 'Completed'
  | 'Rejected'
  | 'Failed'
  | 'Unknown'
  | 'Refunded';

/** The moves a payment can be asked to make. */
export const PAYMENT_EVENTS = [
  'hold',
  'reject',
  'send',
  'complete',
  'fail',
  'timeOut',
  'refund',
] as const;
export type PaymentEvent = (typeof PAYMENT_EVENTS)[number];

export abstract class PaymentState {
  abstract readonly name: PaymentStateName;

  /** Completed, Rejected and Refunded: no move is allowed. */
  get isFinal(): boolean {
    return false;
  }

  /** The checks passed and the total is held. */
  hold(): PaymentState {
    return this.refuse('hold');
  }

  /** A check failed or the funds are short. */
  reject(): PaymentState {
    return this.refuse('reject');
  }

  send(): PaymentState {
    return this.refuse('send');
  }

  /** The biller confirmed. */
  complete(): PaymentState {
    return this.refuse('complete');
  }

  /** The biller refused. */
  fail(): PaymentState {
    return this.refuse('fail');
  }

  /** No answer within the biller timeout. */
  timeOut(): PaymentState {
    return this.refuse('timeOut');
  }

  /** The held money goes back (only after Failed; PAY-06). */
  refund(): PaymentState {
    return this.refuse('refund');
  }

  private refuse(event: PaymentEvent): never {
    throw new Error(`INVALID_STATE_TRANSITION: ${this.name} cannot ${event}`);
  }
}

class Initiated extends PaymentState {
  readonly name = 'Initiated';
  hold(): PaymentState {
    return new FundsHeld();
  }
  reject(): PaymentState {
    return new Rejected();
  }
}

class FundsHeld extends PaymentState {
  readonly name = 'FundsHeld';
  send(): PaymentState {
    return new SentToBiller();
  }
}

class SentToBiller extends PaymentState {
  readonly name = 'SentToBiller';
  complete(): PaymentState {
    return new Completed();
  }
  fail(): PaymentState {
    return new Failed();
  }
  timeOut(): PaymentState {
    return new Unknown();
  }
}

/** PAY-06: leaves only on a biller answer; never refunded directly. */
class Unknown extends PaymentState {
  readonly name = 'Unknown';
  complete(): PaymentState {
    return new Completed();
  }
  fail(): PaymentState {
    return new Failed();
  }
}

class Failed extends PaymentState {
  readonly name = 'Failed';
  refund(): PaymentState {
    return new Refunded();
  }
}

abstract class FinalState extends PaymentState {
  get isFinal(): boolean {
    return true;
  }
}

class Completed extends FinalState {
  readonly name = 'Completed';
}

class Rejected extends FinalState {
  readonly name = 'Rejected';
}

class Refunded extends FinalState {
  readonly name = 'Refunded';
}

const STATES: Record<PaymentStateName, () => PaymentState> = {
  Initiated: () => new Initiated(),
  FundsHeld: () => new FundsHeld(),
  SentToBiller: () => new SentToBiller(),
  Completed: () => new Completed(),
  Rejected: () => new Rejected(),
  Failed: () => new Failed(),
  Unknown: () => new Unknown(),
  Refunded: () => new Refunded(),
};

/** The state object for a state stored in the database. */
export function stateOf(name: PaymentStateName): PaymentState {
  return STATES[name]();
}
