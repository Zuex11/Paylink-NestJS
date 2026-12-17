export default async function globalTeardown() {
  await globalThis.__PAYLINK_PG__?.stop();
  globalThis.__PAYLINK_BILLERS__?.closeAllConnections?.();
  await new Promise((resolve) =>
    globalThis.__PAYLINK_BILLERS__
      ? globalThis.__PAYLINK_BILLERS__.close(resolve)
      : resolve(),
  );
}
