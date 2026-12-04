import { domainMatchesSuffix } from "../../lib/fqdn";
import { ProviderError } from "../types";

/** TXT data in zone-file presentation format: one quoted character-string, `\` and `"` escaped. */
export const quoteTxt = (value: string): string => `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

const QUOTED_STRINGS = /^"(?:[^"\\]|\\.)*"(?:\s+"(?:[^"\\]|\\.)*")*$/s;

/**
 * Inverse of `quoteTxt`. Joins multiple character-strings (`"a" "b"` -> `ab`) and resolves
 * `\X` and `\DDD` escapes. Input that is not quoted presentation format is returned unchanged.
 */
export function unquoteTxt(s: string): string {
  const trimmed = s.trim();
  if (!QUOTED_STRINGS.test(trimmed)) return s;
  return Array.from(trimmed.matchAll(/"((?:[^"\\]|\\.)*)"/gs), (m) => m[1]!)
    .join("")
    .replace(/\\(\d{3}|.)/gs, (_, esc: string) => (esc.length === 3 ? String.fromCharCode(Number(esc)) : esc));
}

/**
 * Whether stored TXT data carries `value`, for APIs that store values literally but may return
 * them in quoted presentation format.
 */
export const sameTxt = (stored: string, value: string): boolean => stored === value || unquoteTxt(stored) === value;

/**
 * Record name of `fqdn` relative to `zone` (both normalized), e.g. `_acme-challenge.www` in `example.com`.
 * Returns `apex` when the record is the zone apex (CNAME-delegated challenge zones).
 */
export function relativeName(fqdn: string, zone: string, apex = "@"): string {
  if (fqdn === zone) return apex;
  if (!domainMatchesSuffix(fqdn, zone)) throw new ProviderError(`record "${fqdn}" is not in zone "${zone}"`);
  return fqdn.slice(0, -(zone.length + 1));
}

/**
 * Whether an owner name returned by an API denotes `fqdn` in `zone` (both normalized). Accepts the
 * absolute form (with or without the final dot), the relative form, and `""` / `@` for the apex.
 */
export function ownerMatches(name: string, fqdn: string, zone: string): boolean {
  const owner = name.trim().toLowerCase().replace(/\.$/, "");
  if (owner === fqdn) return true;
  if (owner === "" || owner === "@") return fqdn === zone;
  return `${owner}.${zone}` === fqdn;
}
