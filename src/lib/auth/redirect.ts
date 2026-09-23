/**
 * Куда вернуть владельца после входа.
 *
 * `?next=` приходит из адресной строки, то есть от кого угодно. Проверки «начинается
 * с одного слеша» мало: браузер читает `/\evil.com` как `//evil.com` и уводит на
 * чужой сайт сразу после успешного входа — идеальная приманка для фишинга.
 * Поэтому адрес разбирается тем же парсером, что у браузера, и принимается только
 * путь на своём же сайте.
 */
const LOCAL_ORIGIN = "https://dentalflow.local";

export function safeRedirectPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/")) return fallback;
  let url: URL;
  try {
    url = new URL(next, LOCAL_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== LOCAL_ORIGIN) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
