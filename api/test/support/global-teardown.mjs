export default async function globalTeardown() {
  await globalThis.__PAYLINK_PG__?.stop();
}
