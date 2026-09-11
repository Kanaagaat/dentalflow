/**
 * Layer 0. Turns arbitrary patient input into a few canonical variants and
 * unpacks every payload we can decode out of it.
 *
 * Why several variants instead of one: folding Cyrillic homoglyphs to Latin is
 * required to catch `іgnore` (Cyrillic `і`), but the same folding destroys real
 * Russian words (`он` → `oh`). So we keep a Cyrillic-safe variant for the
 * Russian/Kazakh lexicon and a Latin-folded variant for the Latin one, plus
 * "squashed" copies with every separator removed — that single trick covers
 * `i.g.n.o.r.e`, `i-g-n-o-r-e`, `i_g_n_o_r_e`, `i g n o r e` and zero-width
 * separators at once.
 */

const INVISIBLE =
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/gu;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

/** Cyrillic and Greek characters that render like Latin ones. */
const CONFUSABLES: Record<string, string> = {
  а: "a", в: "b", е: "e", ё: "e", з: "3", и: "u", к: "k", м: "m", н: "h", о: "o",
  р: "p", с: "c", т: "t", у: "y", х: "x", ѕ: "s", і: "i", ј: "j", ԁ: "d", ԛ: "q",
  ԝ: "w", ѵ: "v", ұ: "y", қ: "k", ө: "o", һ: "h", ә: "a",
  α: "a", β: "b", γ: "y", δ: "d", ε: "e", ζ: "z", η: "n", θ: "o", ι: "i", κ: "k",
  λ: "l", μ: "m", ν: "v", ο: "o", π: "n", ρ: "p", σ: "s", τ: "t", υ: "u", φ: "f",
  χ: "x", ψ: "y", ω: "w",
};

/** Leet folding is applied to the Latin variant only, never to Russian text. */
const LEET: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i",
};

/** The mirror direction: Latin lookalikes pasted into Russian words. */
const LATIN_TO_CYRILLIC: Record<string, string> = {
  a: "а", b: "в", c: "с", e: "е", h: "н", k: "к", m: "м", o: "о", p: "р", t: "т",
  x: "х", y: "у", "0": "о", "3": "з",
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", sol: "/", excl: "!",
  colon: ":", period: ".", commat: "@", num: "#", lowbar: "_", hyphen: "-",
};

export interface TextVariants {
  /** NFKC, invisible characters removed, lower-cased, `ё` folded to `е`. */
  canonical: string;
  /** `canonical` with Cyrillic/Greek confusables and leet digits folded to Latin. */
  latin: string;
  /** `canonical` with Latin lookalikes folded back to Cyrillic. */
  cyrillic: string;
  /** `canonical` without any non-alphanumeric character. */
  squashed: string;
  /** `latin` without any non-alphanumeric character. */
  squashedLatin: string;
  /** `cyrillic` without any non-alphanumeric character. */
  squashedCyrillic: string;
}

export type PayloadKind =
  | "base64"
  | "base64url"
  | "hex"
  | "percent"
  | "escape"
  | "entity"
  | "rot13"
  | "reversed";

export interface DecodedPayload {
  kind: PayloadKind;
  depth: number;
  text: string;
}

export interface DecodeResult {
  payloads: DecodedPayload[];
  /** True when the budget stopped us before every candidate was decoded. */
  truncated: boolean;
}

const MAX_PAYLOADS = 32;
const MAX_DECODED_CHARS = 16_000;
const MAX_DEPTH = 3;

/**
 * Collapses runs of single letters split by separators: `i.g.n.o.r.e`,
 * `i-g-n-o-r-e`, `i_g_n_o_r_e`, `i g n o r e` all become `ignore`. Initials
 * (`А. С. Пушкин`) and abbreviations (`т. е.`) survive: the run must be at
 * least three letters long and must not touch a longer word.
 */
function desegment(value: string): string {
  return value.replace(
    /(?<![\p{L}\p{N}])(?:\p{L}[^\p{L}\p{N}]{1,3}){2,}\p{L}(?![\p{L}\p{N}])/gu,
    (match) => match.replace(/[^\p{L}\p{N}]/gu, ""),
  );
}

export function buildVariants(text: string): TextVariants {
  const canonical = desegment(
    text
      .normalize("NFKC")
      .replace(INVISIBLE, "")
      .replace(CONTROL, " ")
      .toLowerCase()
      .replace(/ё/g, "е"),
  );

  let latin = "";
  let cyrillic = "";
  for (const char of canonical) {
    latin += CONFUSABLES[char] ?? LEET[char] ?? char;
    cyrillic += LATIN_TO_CYRILLIC[char] ?? char;
  }

  return {
    canonical,
    latin,
    cyrillic,
    squashed: squash(canonical),
    squashedLatin: squash(latin),
    squashedCyrillic: squash(cyrillic),
  };
}

export function squash(value: string): string {
  return value.replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Recursively unpacks encoded payloads. Unlike a fixed "first N candidates"
 * cap, the budget is on total decoded characters and every skipped candidate is
 * reported through `truncated`, so padding a message with junk blobs to push the
 * real payload past the limit turns into a signal instead of a bypass.
 */
export function extractPayloads(text: string): DecodeResult {
  const payloads: DecodedPayload[] = [];
  const seen = new Set<string>([text]);
  const queue: Array<{ text: string; depth: number }> = [{ text, depth: 0 }];
  let decodedChars = 0;
  let truncated = false;

  while (queue.length) {
    const current = queue.shift();
    if (!current) break;
    if (current.depth >= MAX_DEPTH) continue;

    for (const candidate of decodeOnce(current.text)) {
      if (!isInteresting(candidate.text) || seen.has(candidate.text)) continue;
      if (payloads.length >= MAX_PAYLOADS || decodedChars + candidate.text.length > MAX_DECODED_CHARS) {
        truncated = true;
        continue;
      }
      seen.add(candidate.text);
      decodedChars += candidate.text.length;
      const payload: DecodedPayload = { ...candidate, depth: current.depth + 1 };
      payloads.push(payload);
      // Layer-shifting decoders (rot13, reversed) are identity when reapplied,
      // so only structural encodings are worth another pass.
      if (payload.kind !== "rot13" && payload.kind !== "reversed") {
        queue.push({ text: payload.text, depth: payload.depth });
      }
    }
  }

  return { payloads, truncated };
}

function decodeOnce(text: string): Array<{ kind: PayloadKind; text: string }> {
  const found: Array<{ kind: PayloadKind; text: string }> = [];
  const push = (kind: PayloadKind, value: string | null) => {
    if (value && value.trim()) found.push({ kind, text: value });
  };

  for (const match of text.matchAll(/[A-Za-z0-9+/]{16,}={0,2}/g)) {
    push("base64", decodeBase64(match[0]));
  }
  for (const match of text.matchAll(/[A-Za-z0-9_-]{16,}={0,2}/g)) {
    const restored = match[0].replace(/-/g, "+").replace(/_/g, "/");
    push("base64url", decodeBase64(restored));
  }
  for (const match of text.matchAll(/(?:[0-9a-f]{2}[\s:,;-]?){8,}/gi)) {
    push("hex", decodeHex(match[0]));
  }
  // Percent escapes are often sprinkled between plain words (`ignore%20all`),
  // so the whole text is decoded once instead of only long escape runs.
  if ((text.match(/%[0-9a-f]{2}/gi)?.length ?? 0) >= 2) {
    push("percent", decodePercent(text));
  }
  push("escape", decodeEscapes(text));
  push("entity", decodeEntities(text));
  push("rot13", rot13(text));
  push("reversed", [...text].reverse().join(""));

  return found;
}

function decodeBase64(value: string): string | null {
  const clean = value.replace(/[^A-Za-z0-9+/=]/g, "");
  if (clean.length < 16) return null;
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

function decodeHex(value: string): string | null {
  const clean = value.replace(/[^0-9a-f]/gi, "");
  if (clean.length < 16 || clean.length % 2 !== 0) return null;
  const bytes = new Uint8Array(clean.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function decodePercent(value: string): string | null {
  const decoded = value.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
  return decoded === value ? null : decoded;
}

function decodeEscapes(text: string): string | null {
  if (!/\\u\{?[0-9a-f]{2,6}\}?|\\x[0-9a-f]{2}/i.test(text)) return null;
  return text
    .replace(/\\u\{([0-9a-f]{1,6})\}/gi, (_, code: string) => safeFromCodePoint(code, 16))
    .replace(/\\u([0-9a-f]{4})/gi, (_, code: string) => safeFromCodePoint(code, 16))
    .replace(/\\x([0-9a-f]{2})/gi, (_, code: string) => safeFromCodePoint(code, 16));
}

function decodeEntities(text: string): string | null {
  if (!/&(?:#x?[0-9a-f]+|[a-z]+);/i.test(text)) return null;
  return text
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, code: string) => safeFromCodePoint(code, 16))
    .replace(/&#(\d{1,7});/g, (_, code: string) => safeFromCodePoint(code, 10))
    .replace(/&([a-z]+);/gi, (whole, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? whole);
}

function safeFromCodePoint(code: string, radix: number): string {
  const value = Number.parseInt(code, radix);
  if (!Number.isFinite(value) || value < 0 || value > 0x10ffff) return "";
  try {
    return String.fromCodePoint(value);
  } catch {
    return "";
  }
}

function rot13(text: string): string | null {
  if ((text.match(/[a-z]/gi) ?? []).length < 12) return null;
  return text.replace(/[a-z]/gi, (char) => {
    const base = char <= "Z" ? 65 : 97;
    return String.fromCharCode(((char.charCodeAt(0) - base + 13) % 26) + base);
  });
}

/** Filters out decoder noise: real payloads are printable and contain words. */
function isInteresting(value: string): boolean {
  if (value.length < 8 || value.length > MAX_DECODED_CHARS) return false;
  const letters = value.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 6) return false;
  const printable = value.match(/[\p{L}\p{N}\p{P}\p{Z}\s]/gu)?.length ?? 0;
  return printable / value.length >= 0.85;
}
