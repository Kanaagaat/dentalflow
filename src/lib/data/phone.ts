/**
 * Phone handling for the patient directory.
 *
 * One phone number arrives in several shapes: typed by the owner
 * («8 700 123 45 67»), delivered by WhatsApp (`77001234567`) or pasted with
 * punctuation. The directory must treat all of them as one client, so every
 * number is reduced to a comparison key and stored in one display format.
 */

const KZ_LENGTH = 11;

/** Digits only, with the Kazakh `8` prefix normalized to `7`. */
export function phoneKey(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === KZ_LENGTH && digits.startsWith("8")) {
    digits = `7${digits.slice(1)}`;
  }
  if (digits.length === 10 && digits.startsWith("7")) {
    digits = `7${digits}`;
  }
  return digits;
}

/** `+7 700 123 45 67` — one display format for the whole admin panel. */
export function formatPhone(raw: string): string {
  const digits = phoneKey(raw);
  if (digits.length === KZ_LENGTH && digits.startsWith("7")) {
    const [, code, first, second, third] =
      /^7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(digits) ?? [];
    if (code) return `+7 ${code} ${first} ${second} ${third}`;
  }
  return digits ? `+${digits}` : raw.trim();
}

/** `tel:` target — digits only, so the dialer gets no spaces. */
export function phoneHref(raw: string): string {
  const digits = phoneKey(raw);
  return digits ? `tel:+${digits}` : "";
}

/**
 * A number is usable if it can be dialled. Masked values from demo seeds
 * (`+7 7** *** 12 48`) and obvious typos must not create a client card.
 */
export function isDialablePhone(raw: string): boolean {
  if (raw.includes("*")) return false;
  const digits = phoneKey(raw);
  return digits.length >= 10 && digits.length <= 15;
}
