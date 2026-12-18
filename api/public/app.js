// The simple PayLink page (brief section 3.4). It only shows what the API
// says: fees, limits, totals and balances are never worked out here, and
// amounts stay strings. Server text is always set as text, never as HTML.
'use strict';

const $ = (id) => document.getElementById(id);
const VIEWS = ['signed-out', 'customer', 'admin', 'other'];
/** Not finished yet: the result comes later (PAY-05, CB-01). */
const IN_PROGRESS = ['Initiated', 'FundsHeld', 'SentToBiller', 'Unknown'];

let token = sessionStorage.getItem('paylink-token');
let service = null; // the bill type chosen, from GET /services/:id
let attempt = null; // the payment being confirmed: { key, body }
let watching = 0; // only the newest payment is polled

// ---- Talking to the API ----

class ApiError extends Error {
  /** `unsure`: no clear answer, so the request may have been carried out. */
  constructor(code, message, unsure = false) {
    super(message);
    this.code = code;
    this.unsure = unsure;
  }
}

async function call(method, path, body, key) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(
      'NO_CONNECTION',
      'PayLink cannot be reached. Check your connection and try again.',
      true,
    );
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (
    token &&
    (data.code === 'SESSION_EXPIRED' || data.code === 'UNAUTHENTICATED')
  ) {
    signOut();
    throw new ApiError(
      data.code,
      'Your session has ended. Please sign in again.',
    );
  }
  throw new ApiError(data.code, words(data, res.status), res.status >= 500);
}

/** The API's message, or plain words for the codes that come without one. */
function words({ code, message }, status) {
  const known = {
    BILL_NOT_FOUND: 'There is no bill for this number. Check it and try again.',
    PAYMENT_NOT_FOUND: 'This payment was not found.',
  };
  if (status === 429) {
    return 'Too many requests. Wait a minute and try again.';
  }
  if (known[code]) return known[code];
  return message && message !== code
    ? message
    : `Something went wrong (${code ?? status}).`;
}

/** IDEM-08: a new key for each thing the person asks for, not each click. */
function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- Small helpers ----

function notice(text, kind = '') {
  const box = $('notice');
  box.textContent = text;
  box.className = kind;
  box.hidden = !text;
  if (text) box.focus();
}

/** Runs a form's work once at a time and shows what went wrong. */
function onSubmit(id, work) {
  const form = $(id);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button:not([type="button"])');
    if (button.disabled) return;
    notice('');
    button.disabled = true;
    try {
      await work(Object.fromEntries(new FormData(form)), form);
    } catch (error) {
      notice(error.message, 'bad');
    } finally {
      button.disabled = false;
    }
  });
}

function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function show(view) {
  for (const name of VIEWS) $(`view-${name}`).hidden = name !== view;
  $('session').hidden = view === 'signed-out';
}

function showForm(id) {
  for (const name of ['sign-in', 'register', 'verify']) {
    $(name).hidden = name !== id;
  }
  $(id).querySelector('input').focus();
}

/** "2000.00" -> "2,000.00": only the text changes, never the number. */
const grouped = (amount) => amount.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const egp = (amount) => `${grouped(amount)} EGP`;
/** The API's reasons come with and without a full stop. */
const sentence = (text) => (!text || /[.!?]$/.test(text) ? text : `${text}.`);

// ---- Signing in ----

/** Who the token is for. Only picks the view: the API checks every call. */
function session() {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part));
  } catch {
    return null;
  }
}

function signOut() {
  token = null;
  watching += 1;
  sessionStorage.clear();
  // Nothing typed stays behind for the next person.
  for (const form of document.forms) form.reset();
  show('signed-out');
  showForm('sign-in');
}

async function enter() {
  const who = session();
  if (!who) {
    signOut();
    return;
  }
  $('who').textContent = sessionStorage.getItem('paylink-phone') ?? '';
  if (who.role === 'CUSTOMER') {
    show('customer');
    startPayment();
    await Promise.all([loadWallet(), loadBillersToPay()]);
  } else if (who.role === 'ADMIN') {
    show('admin');
    await loadBillers();
  } else {
    show('other');
  }
}

async function signIn(phoneNumber, password) {
  const answer = await call('POST', '/auth/sign-in', { phoneNumber, password });
  token = answer.token;
  sessionStorage.setItem('paylink-token', token);
  sessionStorage.setItem('paylink-phone', phoneNumber);
  await enter();
}

let registered = null; // { phoneNumber, password }, to sign in after the code

onSubmit('sign-in', async ({ phoneNumber, password }, form) => {
  try {
    await signIn(phoneNumber, password);
    form.reset();
  } catch (error) {
    if (error.code !== 'ACCOUNT_NOT_VERIFIED') throw error;
    askForCode(phoneNumber, password);
  }
});

onSubmit('register', async ({ phoneNumber, password, email }, form) => {
  await call('POST', '/auth/register', {
    phoneNumber,
    password,
    ...(email ? { email } : {}),
  });
  form.reset();
  askForCode(phoneNumber, password);
});

function askForCode(phoneNumber, password) {
  registered = { phoneNumber, password };
  $('verify-phone').textContent = phoneNumber;
  showForm('verify');
}

onSubmit('verify', async ({ otp }, form) => {
  const { phoneNumber, password } = registered;
  await call('POST', '/auth/verify-otp', { phoneNumber, otp });
  registered = null;
  form.reset();
  await signIn(phoneNumber, password);
  notice('Your account is ready. Top up to start paying bills.', 'good');
});

$('sign-out').addEventListener('click', () => {
  notice('');
  signOut();
});
for (const link of document.querySelectorAll('[data-show]')) {
  link.addEventListener('click', () => {
    notice('');
    showForm(link.dataset.show);
  });
}

// ---- Wallet ----

let page = 1;

/** The balance and one page of the history (US-04: 15 lines, newest first). */
async function loadWallet(wanted = 1) {
  const [balance, history] = await Promise.all([
    call('GET', '/wallet'),
    call('GET', `/wallet/history?page=${wanted}`),
  ]);
  page = history.page;
  $('available').textContent = grouped(balance.available);
  $('held').textContent = grouped(balance.held);
  $('activity').replaceChildren(...history.items.map(activityLine));
  $('no-activity').hidden = history.totalItems > 0;
  $('pages').hidden = history.pages < 2;
  $('page').textContent = `Page ${page} of ${history.pages}`;
  $('newer').disabled = page <= 1;
  $('older').disabled = page >= history.pages;
}

for (const [id, step] of [
  ['newer', -1],
  ['older', 1],
]) {
  $(id).addEventListener('click', () => {
    loadWallet(page + step).catch((error) => notice(error.message, 'bad'));
  });
}

function activityLine(item) {
  const titles = {
    PAYMENT: item.biller,
    TOP_UP: 'Top-up',
    CASH_GIVEN: 'Cash top-up for a customer',
    CORRECTION: 'Correction',
  };
  const states = {
    Completed: item.type === 'PAYMENT' ? 'Paid' : '',
    Refunded: 'Returned to you',
    Failed: 'Not paid',
    Rejected: 'Not paid',
  };
  const when = new Date(item.at).toLocaleString();
  const detail = item.type === 'PAYMENT' ? `${item.reference}, ${when}` : when;
  const came = item.amount.startsWith('-') ? '' : '+';
  const line = document.createElement('li');
  const left = document.createElement('span');
  left.append(
    element('span', titles[item.type]),
    element('span', detail, 'detail'),
  );
  const right = element('span', '', 'money');
  right.append(
    element('span', `${came}${grouped(item.amount)}`),
    element('span', states[item.status] ?? 'In progress', 'detail'),
  );
  line.append(left, right);
  return line;
}

let topUpAttempt = null; // the same top-up keeps its key until it is answered

onSubmit('top-up', async ({ amount, cardNumber }, form) => {
  const same =
    topUpAttempt?.amount === amount && topUpAttempt?.cardNumber === cardNumber;
  if (!same) topUpAttempt = { amount, cardNumber, key: newKey() };
  let done;
  try {
    done = await call(
      'POST',
      '/top-ups/card',
      { amount, cardNumber },
      topUpAttempt.key,
    );
  } catch (error) {
    if (!error.unsure) topUpAttempt = null;
    throw error;
  }
  topUpAttempt = null;
  form.reset();
  await loadWallet();
  notice(`${egp(done.amount)} added to your wallet.`, 'good');
});

// ---- Paying a bill ----

async function loadBillersToPay() {
  const billers = await call('GET', '/billers');
  const options = billers.flatMap((b) =>
    b.services.map((s) => {
      const option = element(
        'option',
        `${b.name}: ${s.name}${s.available ? '' : ' (unavailable)'}`,
      );
      option.value = s.id;
      option.disabled = !s.available;
      return option;
    }),
  );
  const none = options.length === 0;
  $('no-billers').hidden = !none;
  $('service-label').hidden = none;
  $('choose').querySelector('button').hidden = none;
  $('choose').elements.service.replaceChildren(...options);
  if (!none) await loadService();
}

/** The fields this bill type needs, with the biller's own rules (US-18). */
async function loadService() {
  const id = $('choose').elements.service.value;
  if (!id) return;
  const chosen = await call('GET', `/services/${id}`);
  if (id !== $('choose').elements.service.value) return; // changed meanwhile
  service = chosen;
  const inputs = service.inputFields.map((f) =>
    field(f.required ? f.name : `${f.name} (optional)`, {
      name: `field:${f.name}`,
      required: f.required,
      pattern: f.validationRule,
      title: `Enter a valid ${f.name.toLowerCase()}`,
    }),
  );
  if (service.amountSource === 'CUSTOMER_ENTERED') {
    inputs.push(
      field('Amount in EGP', {
        name: 'amount',
        required: true,
        inputMode: 'decimal',
        pattern: '\\d{1,12}(\\.\\d{1,2})?',
        title: 'For example 100 or 100.50',
      }),
    );
  }
  $('fields').replaceChildren(...inputs);
}

function field(text, properties) {
  const label = element('label', text);
  const input = document.createElement('input');
  Object.assign(input, { autocomplete: 'off', ...properties });
  label.append(input);
  return label;
}

$('choose').elements.service.addEventListener('change', () => {
  notice('');
  loadService().catch((error) => notice(error.message, 'bad'));
});

function startPayment() {
  attempt = null;
  $('choose').hidden = false;
  $('confirm').hidden = true;
  $('result').hidden = true;
}

onSubmit('choose', async (values) => {
  const inputValues = {};
  for (const f of service.inputFields) {
    const value = values[`field:${f.name}`].trim();
    if (value) inputValues[f.name] = value;
  }
  const bill = await call('POST', '/payments/inquiry', {
    billerServiceId: service.id,
    inputValues,
    ...(values.amount ? { amount: values.amount } : {}),
  });
  attempt = {
    key: newKey(),
    body: {
      billerServiceId: service.id,
      inputValues,
      amount: bill.amount,
      billAmount: bill.amount,
    },
  };
  const [account] = Object.values(inputValues);
  $('confirm-title').textContent = `${service.billerName}: ${account}`;
  $('bill-amount').textContent = egp(bill.amount);
  $('bill-fee').textContent = egp(bill.fee);
  $('bill-total').textContent = egp(bill.total);
  $('pay').textContent = `Pay ${egp(bill.total)}`;
  $('choose').hidden = true;
  $('confirm').hidden = false;
  $('confirm').focus();
});

$('cancel').addEventListener('click', startPayment);
$('again').addEventListener('click', startPayment);

onSubmit('confirm', async () => {
  let payment;
  $('cancel').disabled = true; // it may already be on its way
  try {
    payment = await call('POST', '/payments', attempt.body, attempt.key);
  } catch (error) {
    if (error.unsure) {
      throw new Error(
        'There was no clear answer, so this may or may not have gone through. Press Pay again: you will not be charged twice.',
      );
    }
    if (token) startPayment(); // refused before anything was held
    throw error;
  } finally {
    $('cancel').disabled = false;
  }
  $('confirm').hidden = true;
  showResult(payment);
  $('result').hidden = false;
  $('result').focus();
  if (IN_PROGRESS.includes(payment.state)) void watch(payment.reference);
  await loadWallet();
});

function showResult(p) {
  const reason = sentence(p.reason ?? '');
  const waiting = [
    'In progress',
    'The biller has not confirmed yet. Your money is on hold, and this page updates by itself.',
    '',
  ];
  const [title, text, kind] =
    {
      Completed: ['Paid', 'The biller confirmed your payment.', 'good'],
      Rejected: ['Not paid', reason, 'bad'],
      Failed: ['Not paid', reason, 'bad'],
      Refunded: [
        'Not paid',
        `${reason} Your money was returned.`.trim(),
        'bad',
      ],
    }[p.state] ?? waiting;
  $('result-title').textContent = title;
  $('result-text').textContent = text;
  $('result').className = `receipt ${kind}`;
  $('result-reference').textContent = p.reference;
  $('result-total').textContent = egp(p.total);
}

/** Asks again every 3 seconds, for 2 minutes, until the biller decides. */
async function watch(reference) {
  watching += 1;
  const mine = watching;
  const onScreen = () => $('result-reference').textContent === reference;
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    if (mine !== watching) return;
    const payment = await call('GET', `/payments/${reference}`).catch(
      () => null, // try again next time
    );
    if (mine !== watching) return;
    if (payment && !IN_PROGRESS.includes(payment.state)) {
      if (onScreen()) showResult(payment);
      await loadWallet().catch(() => undefined);
      return;
    }
  }
  if (onScreen()) {
    $('result-text').textContent =
      'Still waiting for the biller. Your money stays on hold. Reload the page later and look under Activity.';
  }
}

// ---- Admin ----

async function loadBillers() {
  const billers = await call('GET', '/billers');
  const lines = billers.map((b) => {
    const line = document.createElement('li');
    const left = element('span', b.name);
    const services = b.services.map((s) => s.name).join(', ');
    left.append(element('span', services, 'detail'));
    line.append(left, element('span', b.available ? 'Active' : 'Disabled'));
    return line;
  });
  $('billers').replaceChildren(...lines);
  $('admin-empty').hidden = lines.length > 0;
}

$('add-billers').addEventListener('click', async () => {
  const button = $('add-billers');
  button.disabled = true;
  notice('');
  try {
    let added = 0;
    for (const biller of await call('GET', '/demo-billers.json')) {
      try {
        await call('POST', '/admin/billers', biller);
        added += 1;
      } catch (error) {
        if (error.code !== 'BILLER_ALREADY_EXISTS') throw error;
      }
    }
    await loadBillers();
    notice(
      added > 0 ? `Billers added: ${added}.` : 'They are already there.',
      'good',
    );
  } catch (error) {
    notice(error.message, 'bad');
  } finally {
    button.disabled = false;
  }
});

if (token) {
  enter().catch((error) => notice(error.message, 'bad'));
} else {
  signOut();
}
