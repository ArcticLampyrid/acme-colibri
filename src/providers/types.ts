/**
 * One credential/config input of a provider. `name` is persisted in D1: never rename it.
 * `secret` fields are encrypted and never returned by the API.
 */
export type ProviderField = {
  name: string;
  label: string;
  secret: boolean;
  /** The value may be absent; `PATCH` can clear it with `null`. Fields added to an existing provider must be optional. */
  optional?: boolean;
  /** Keeps newlines (PEM keys, JSON documents) and allows up to 16384 characters instead of 2048 single-line ones. */
  multiline?: boolean;
  /** `domain`: normalized with `normalizeFqdn` before storage. `https_base_url`: must be an absolute `https:` URL. */
  format?: "domain" | "https_base_url";
  /** Short English help text, e.g. the default used when an optional field is blank. */
  hint?: string;
};

/** Operations the proxy needs from an upstream DNS provider. Both must be idempotent. */
export interface DnsProvider {
  /** Create TXT record `fqdn` (normalized, no trailing dot) with `value`. */
  addTxtRecord(fqdn: string, value: string): Promise<void>;
  /** Delete the TXT record(s) `fqdn` carrying exactly `value`. Missing records are not an error. */
  removeTxtRecord(fqdn: string, value: string): Promise<void>;
}

export type ProviderDefinition = {
  /** Persisted in D1: never rename it. */
  type: string;
  label: string;
  fields: readonly ProviderField[];
  /** Build a client from the merged (config + decrypted secrets) field values; optional fields may be absent. */
  create(values: Record<string, string>): DnsProvider;
};

/** Upstream failure; `message` is returned to ACME clients. It must never contain a credential. */
export class ProviderError extends Error {}
