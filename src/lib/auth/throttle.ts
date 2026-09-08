/**
 * Ограничитель попыток входа.
 *
 * Живёт в памяти инстанса, поэтому на Vercel не видит попытки, попавшие в соседний
 * инстанс — то есть замедляет перебор, но не исключает его. Настоящая защита от
 * подбора здесь — требование к длине пароля и scrypt; этот счётчик закрывает
 * простой случай, когда весь перебор идёт в один тёплый инстанс.
 */

const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 10;

interface Attempts {
  count: number;
  firstAt: number;
}

declare global {
  var dentalFlowLoginAttempts: Map<string, Attempts> | undefined;
}

function store(): Map<string, Attempts> {
  globalThis.dentalFlowLoginAttempts ??= new Map();
  return globalThis.dentalFlowLoginAttempts;
}

export function isThrottled(key: string): boolean {
  const entry = store().get(key);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > WINDOW_MS) {
    store().delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

export function registerFailure(key: string): void {
  const entry = store().get(key);
  if (!entry || Date.now() - entry.firstAt > WINDOW_MS) {
    store().set(key, { count: 1, firstAt: Date.now() });
    return;
  }
  entry.count += 1;
}

export function clearFailures(key: string): void {
  store().delete(key);
}
