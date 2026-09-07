declare global {
  var dentalFlowWhatsAppFlights: Map<string, Promise<unknown>> | undefined;
}

function flights(): Map<string, Promise<unknown>> {
  globalThis.dentalFlowWhatsAppFlights ??= new Map();
  return globalThis.dentalFlowWhatsAppFlights;
}

/**
 * Coalesces concurrent Meta retries inside one server process. Cross-instance
 * idempotency still requires the durable inbox/outbox described in README.
 */
export async function runWhatsAppSingleFlight<T>(
  key: string,
  task: () => Promise<T>,
): Promise<{ value: T; shared: boolean }> {
  const active = flights();
  const existing = active.get(key) as Promise<T> | undefined;
  if (existing) return { value: await existing, shared: true };

  const pending = task();
  active.set(key, pending);
  try {
    return { value: await pending, shared: false };
  } finally {
    if (active.get(key) === pending) active.delete(key);
  }
}
