// Starts the mock billers. All settings come from the environment.
import { createServer } from './app.js';

const secret = process.env.TOPUPNET_SECRET;
if (!secret) {
  console.error('TOPUPNET_SECRET is not set (the shared secret for callback signatures)');
  process.exit(1);
}
const electroCoSecret = process.env.ELECTROCO_SECRET;
if (!electroCoSecret) {
  console.error('ELECTROCO_SECRET is not set (the shared secret for ElectroCo v2 request signatures)');
  process.exit(1);
}
const port = Number(process.env.PORT ?? 4000);
createServer({
  delayScale: Number(process.env.DELAY_SCALE ?? 1),
  callbackDelayMs: Number(process.env.CALLBACK_DELAY_MS ?? 2000),
  timeoutMs: Number(process.env.SLOW_ANSWER_MS ?? 12000),
  topUpNetSecret: secret,
  electroCoSecret,
}).listen(port, () => console.log(`mock billers listening on ${port}`));
