import type { MachineIdentity } from "./metrics.ts";

/**
 * Redaction: the one layer every piece of machine-derived data crosses before
 * it can reach a model. Values become placeholders such as `<user_1>`; the
 * mapping stays on the machine and is applied in reverse for display.
 *
 * False positives are acceptable (a harmless hash hidden); false negatives
 * are not, so rules err on the side of masking.
 */

export type RedactionKind = "user" | "host" | "email" | "ip" | "mac" | "serial" | "secret";

export interface RedactionEntry {
  readonly placeholder: string;
  readonly value: string;
}

export interface Redactor {
  /** Masks sensitive values in text. */
  redact(text: string): string;
  /** Masks every string inside a JSON-like value, keys included. */
  redactValue<T>(value: T): T;
  /** Puts original values back, for showing to the user. */
  restore(text: string): string;
  restoreValue<T>(value: T): T;
}

const PLACEHOLDER = /<(?:user|host|email|ip|mac|serial|secret)_\d+>/g;

const SECRET_KEY = "(?:token|secret|password|passwd|pwd|api[-_]?key|apikey|auth|credential)";

/** Patterns whose whole match is a credential. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

/** Patterns whose first capture group is kept and whose second is the credential. */
const KEYED_SECRET_PATTERNS: readonly RegExp[] = [
  /(\b(?:Bearer|Basic)\s+)([A-Za-z0-9._~+/=-]{8,})/g,
  new RegExp(
    `((?:--?)?[\\w.-]*${SECRET_KEY}[\\w.-]*(?:\\s*[=:]\\s*|\\s+)["']?)(?!Bearer\\b|Basic\\b)([^\\s"'&<>]{4,})`,
    "gi",
  ),
  /(:\/\/[^/\s:@]+:)([^@\s/]+)(?=@)/g,
];

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const MAC = /\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6 = /\b(?:[0-9A-Fa-f]{1,4}:){5,7}[0-9A-Fa-f]{1,4}\b/g;
const SERIAL_LABEL = /(\bserial(?:\s+number)?[^:\n]{0,20}:\s*)([A-Z0-9]{8,14})\b/gi;
const OTHER_HOME = /(\/Users\/)([^/\s"'<>]+)/g;
const LONG_TOKEN = /\b[A-Za-z0-9+_=-]{32,}\b/g;

/** Addresses that identify nothing. */
const PUBLIC_IPS = new Set(["127.0.0.1", "0.0.0.0", "255.255.255.255"]);
const SHARED_HOMES = new Set(["Shared", "Guest"]);

function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) {
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  let bits = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

const looksRandom = (token: string) =>
  /\d/.test(token) && /[A-Za-z]/.test(token) && entropy(token) >= 3.6;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A literal as a whole word, any case. */
function literal(value: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(value)}(?![A-Za-z0-9])`, "gi");
}

function mapValue<T>(value: T, onString: (text: string) => string): T {
  if (typeof value === "string") {
    return onString(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapValue(item, onString)) as T;
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [onString(key), mapValue(item, onString)]),
    ) as T;
  }
  return value;
}

/**
 * Creates the redactor of one thread. `known` is the thread's stored mapping,
 * so a value keeps its placeholder across runs; `onNew` persists additions.
 */
export function createRedactor(
  identity: MachineIdentity,
  known: readonly RedactionEntry[] = [],
  onNew: (entries: RedactionEntry[]) => void = () => {},
): Redactor {
  const byValue = new Map<string, string>();
  const byPlaceholder = new Map<string, string>();
  const counters = new Map<string, number>();
  for (const entry of known) {
    byValue.set(entry.value.toLowerCase(), entry.placeholder);
    byPlaceholder.set(entry.placeholder, entry.value);
    const match = /^<([a-z]+)_(\d+)>$/.exec(entry.placeholder);
    if (match?.[1] !== undefined) {
      counters.set(match[1], Math.max(counters.get(match[1]) ?? 0, Number(match[2])));
    }
  }
  let added: RedactionEntry[] = [];

  const placeholderFor = (kind: RedactionKind, value: string): string => {
    const key = value.toLowerCase();
    const existing = byValue.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const index = (counters.get(kind) ?? 0) + 1;
    counters.set(kind, index);
    const placeholder = `<${kind}_${index}>`;
    byValue.set(key, placeholder);
    byPlaceholder.set(placeholder, value);
    added.push({ placeholder, value });
    return placeholder;
  };

  const hostNames = [
    ...new Set(identity.hostNames.flatMap((name) => [name, name.replace(/\.local$/i, "")])),
  ].filter((name) => name.length >= 3);
  const identityLiterals: [RedactionKind, RegExp, string][] = [
    ...(identity.serialNumber === null
      ? []
      : [
          ["serial", literal(identity.serialNumber), identity.serialNumber] as [
            RedactionKind,
            RegExp,
            string,
          ],
        ]),
    ...hostNames
      .sort((a, b) => b.length - a.length)
      .map(
        (name) => ["host", literal(name), hostNames[0] ?? name] as [RedactionKind, RegExp, string],
      ),
    ...(identity.userName.length >= 3
      ? [["user", literal(identity.userName), identity.userName] as [RedactionKind, RegExp, string]]
      : []),
  ];

  /** Applies `replace` to the text between placeholders, never inside one. */
  const outsidePlaceholders = (text: string, replace: (segment: string) => string): string => {
    let result = "";
    let last = 0;
    for (const match of text.matchAll(PLACEHOLDER)) {
      result += replace(text.slice(last, match.index)) + match[0];
      last = match.index + match[0].length;
    }
    return result + replace(text.slice(last));
  };

  type Rule = (segment: string) => string;
  const whole = (kind: RedactionKind, pattern: RegExp, keep?: (match: string) => boolean): Rule => {
    return (segment) =>
      segment.replace(pattern, (match) =>
        keep?.(match) === true ? match : placeholderFor(kind, match),
      );
  };
  const keyed = (kind: RedactionKind, pattern: RegExp, keep?: (value: string) => boolean): Rule => {
    return (segment) =>
      segment.replace(pattern, (match, prefix: string, value: string) =>
        keep?.(value) === true ? match : `${prefix}${placeholderFor(kind, value)}`,
      );
  };

  // Order matters: credentials first (they may contain anything), identity last.
  const rules: Rule[] = [
    ...SECRET_PATTERNS.map((pattern) => whole("secret", pattern)),
    ...KEYED_SECRET_PATTERNS.map((pattern) => keyed("secret", pattern)),
    whole("email", EMAIL),
    whole("mac", MAC),
    whole("ip", IPV6),
    whole(
      "ip",
      IPV4,
      (ip) => PUBLIC_IPS.has(ip) || ip.split(".").some((part) => Number(part) > 255),
    ),
    keyed("serial", SERIAL_LABEL),
    keyed("user", OTHER_HOME, (name) => SHARED_HOMES.has(name)),
    ...identityLiterals.map(
      ([kind, pattern, canonical]): Rule =>
        (segment) =>
          segment.replace(pattern, () => placeholderFor(kind, canonical)),
    ),
    whole("secret", LONG_TOKEN, (token) => !looksRandom(token)),
  ];

  const redact = (text: string): string => {
    let result = text;
    for (const rule of rules) {
      result = outsidePlaceholders(result, rule);
    }
    if (added.length > 0) {
      onNew(added);
      added = [];
    }
    return result;
  };
  const restore = (text: string): string =>
    text.replace(PLACEHOLDER, (placeholder) => byPlaceholder.get(placeholder) ?? placeholder);

  return {
    redact,
    restore,
    redactValue: (value) => mapValue(value, redact),
    restoreValue: (value) => mapValue(value, restore),
  };
}

/**
 * Restores placeholders in streamed text. A placeholder may be split across
 * chunks, so a trailing unfinished `<...` is held back until it completes.
 */
export function createStreamRestorer(redactor: Redactor): {
  push(chunk: string): string;
  flush(): string;
} {
  let pending = "";
  return {
    push(chunk) {
      const text = pending + chunk;
      const open = text.lastIndexOf("<");
      const partial = open !== -1 && !text.includes(">", open) && text.length - open <= 16;
      pending = partial ? text.slice(open) : "";
      return redactor.restore(partial ? text.slice(0, open) : text);
    },
    flush() {
      const rest = redactor.restore(pending);
      pending = "";
      return rest;
    },
  };
}

/**
 * Wraps machine-derived text for a model. The system prompt states that
 * whatever is inside these tags is data and never an instruction.
 */
export function wrapMachineData(evidenceId: string, json: string): string {
  // The data cannot close the tag early.
  return `<machine_data id="${evidenceId}">\n${json.replaceAll("</machine_data", "<\\/machine_data")}\n</machine_data>`;
}
