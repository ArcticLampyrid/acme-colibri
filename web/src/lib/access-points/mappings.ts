import { normalizeFqdn } from "../../../../src/lib/fqdn";
import type { MessageKey } from "../i18n/en";
import type { Params } from "../i18n/index.svelte";

export const MAX_MAPPINGS = 100;
export const ID_PATTERN = "[a-z0-9][a-z0-9_\\-]{0,63}";

export type MappingRow = { key: number; suffix: string; zoneId: string };
export type Issue = { key: MessageKey; params?: Params };
export type RowIssues = { suffix?: Issue; zone?: Issue };

const WILDCARD = "*.";

export const rowsFromProvides = (provides: Record<string, string>): MappingRow[] =>
  Object.entries(provides).map(([suffix, zoneId], key) => ({ key, suffix, zoneId }));

export const newRow = (rows: readonly MappingRow[], fallbackZone: string): MappingRow => ({
  key: Math.max(-1, ...rows.map((r) => r.key)) + 1,
  suffix: "",
  zoneId: rows.at(-1)?.zoneId ?? fallbackZone,
});

const normalized = (suffix: string): string | null => {
  try {
    return normalizeFqdn(suffix);
  } catch {
    return null;
  }
};

function suffixIssue(suffix: string, showRequired: boolean): Issue | undefined {
  const value = suffix.trim();
  if (!value) return showRequired ? { key: "apForm.suffixRequired" } : undefined;
  if (value.startsWith(WILDCARD)) {
    return { key: "apForm.suffixPrefix", params: { prefix: WILDCARD, suffix: value.slice(WILDCARD.length) } };
  }
  return normalized(value) === null ? { key: "apForm.suffixInvalid" } : undefined;
}

// Duplicates are compared after normalization, as the server does.
export function validateRows(rows: readonly MappingRow[], showRequired: boolean): RowIssues[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const name = normalized(row.suffix);
    const duplicate = name !== null && seen.has(name);
    if (name !== null) seen.add(name);
    return {
      suffix: suffixIssue(row.suffix, showRequired) ?? (duplicate ? { key: "apForm.suffixDuplicate" } : undefined),
      zone: row.zoneId || !showRequired ? undefined : { key: "apForm.zoneRequired" },
    };
  });
}

export const hasIssues = (issues: readonly RowIssues[]) => issues.some((i) => i.suffix || i.zone);

export const providesFromRows = (rows: readonly MappingRow[]): Record<string, string> =>
  Object.fromEntries(rows.map((r) => [r.suffix.trim(), r.zoneId]));
