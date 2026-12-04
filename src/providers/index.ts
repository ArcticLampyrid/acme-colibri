import { z } from "zod";
import { decryptJson } from "../lib/crypto";
import { normalizeFqdn } from "../lib/fqdn";
import { alidns } from "./alidns";
import { azuredns } from "./azuredns";
import { bunny } from "./bunny";
import { cloudflare } from "./cloudflare";
import { desec } from "./desec";
import { digitalocean } from "./digitalocean";
import { dnsimple } from "./dnsimple";
import { domeneshop } from "./domeneshop";
import { gandiv5 } from "./gandiv5";
import { gcloud } from "./gcloud";
import { godaddyv3 } from "./godaddyv3";
import { hetzner } from "./hetzner";
import { huaweicloud } from "./huaweicloud";
import { ionos } from "./ionos";
import { lightsail } from "./lightsail";
import { linode } from "./linode";
import { luadns } from "./luadns";
import { netlify } from "./netlify";
import { ovh } from "./ovh";
import { pdns } from "./pdns";
import { porkbun } from "./porkbun";
import { route53 } from "./route53";
import { scaleway } from "./scaleway";
import { technitium } from "./technitium";
import { tencentcloud } from "./tencentcloud";
import { vercel } from "./vercel";
import { vultr } from "./vultr";
import type { DnsProvider, ProviderDefinition, ProviderField } from "./types";

/**
 * Register new providers here (any order; the list is sorted by label).
 * Everything else (validation, encryption, UI form) derives from `fields`.
 */
const definitions: readonly ProviderDefinition[] = [
  alidns,
  azuredns,
  bunny,
  cloudflare,
  desec,
  digitalocean,
  dnsimple,
  domeneshop,
  gandiv5,
  gcloud,
  godaddyv3,
  hetzner,
  huaweicloud,
  ionos,
  lightsail,
  linode,
  luadns,
  netlify,
  ovh,
  pdns,
  porkbun,
  route53,
  scaleway,
  technitium,
  tencentcloud,
  vercel,
  vultr,
].toSorted((a, b) =>
  a.label.localeCompare(b.label, "en", { sensitivity: "base" }),
);

export const listProviderTypes = () =>
  definitions.map(({ type, label, fields }) => ({ type, label, fields }));

export const getProviderDefinition = (type: string): ProviderDefinition | undefined =>
  definitions.find((d) => d.type === type);

/** Associated data binding a secrets ciphertext to its zone provider row. */
export const secretsAad = (zoneProviderId: string) => `zone-provider:${zoneProviderId}`;

/** Decrypt a stored zone provider and build its upstream client. */
export async function instantiateProvider(
  secretKey: string,
  row: { id: string; type: string; config: Record<string, string>; secretsEnc: string },
): Promise<DnsProvider> {
  const def = getProviderDefinition(row.type);
  if (!def) throw new Error(`zone provider "${row.id}" has unknown type "${row.type}"`);
  const secrets = (await decryptJson(secretKey, secretsAad(row.id), row.secretsEnc)) as Record<string, string>;
  return def.create({ ...row.config, ...secrets });
}

const MAX_LENGTH = 2048;
const MULTILINE_MAX_LENGTH = 16384;

/** An `https:` base URL without credentials, query or fragment, so paths can be appended safely. */
const isHttpsBaseUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && !/[?#]/.test(value);
  } catch {
    return false;
  }
};

/** `.` and `..` would be resolved as path segments when a value is used in an upstream URL path. */
const NOT_DOT_SEGMENT = /^(?!\.{1,2}$)/s;

function valueSchema(field: ProviderField) {
  const text = z.string().trim().min(1).regex(NOT_DOT_SEGMENT, "must not be . or ..");
  const value = field.multiline
    ? text.max(MULTILINE_MAX_LENGTH)
    : text.max(MAX_LENGTH).regex(/^[^\r\n]*$/, "must be a single line");
  switch (field.format) {
    case "domain":
      return value.transform((v, ctx) => {
        try {
          return normalizeFqdn(v);
        } catch {
          ctx.addIssue({ code: "custom", message: "must be a valid domain name" });
          return z.NEVER;
        }
      });
    case "https_base_url":
      return value.refine(isHttpsBaseUrl, "must be an https:// URL without credentials, query or fragment");
    default:
      return value;
  }
}

/** `null` is accepted only in a `PATCH`, and only for optional fields: it clears the stored value. */
const fieldSchema = (field: ProviderField, partial: boolean) => {
  const value = valueSchema(field);
  if (!partial) return field.optional ? value.optional() : value;
  return field.optional ? value.nullable().optional() : value.optional();
};

type FieldSchemas<V> = { config: z.ZodType<Record<string, V>>; secrets: z.ZodType<Record<string, V>> };

/**
 * Strict zod schemas for the non-secret (`config`) and secret (`secrets`) halves of a provider's fields.
 * Without `partial` (create), required fields must be present. With `partial` (`PATCH`), any subset is
 * accepted and optional fields may be `null`. Parsed objects never contain undefined values.
 */
export function fieldSchemas(def: ProviderDefinition, opts: { partial: false }): FieldSchemas<string>;
export function fieldSchemas(def: ProviderDefinition, opts: { partial: true }): FieldSchemas<string | null>;
export function fieldSchemas(def: ProviderDefinition, { partial }: { partial: boolean }): FieldSchemas<string | null> {
  const build = (secret: boolean) =>
    z
      .object(Object.fromEntries(def.fields.filter((f) => f.secret === secret).map((f) => [f.name, fieldSchema(f, partial)])))
      .strict() as z.ZodType<Record<string, string | null>>;
  return { config: build(false), secrets: build(true) };
}

/** Apply a validated `PATCH` half: omitted fields keep their value, `null` removes it. */
export const mergeFieldValues = (
  current: Record<string, string>,
  patch: Record<string, string | null>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries({ ...current, ...patch }).filter((entry): entry is [string, string] => entry[1] !== null),
  );
