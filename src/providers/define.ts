import type { DnsProvider, ProviderDefinition, ProviderField } from "./types";

/**
 * The values `create` receives, typed by the declared fields: a required field is a `string`, an
 * `optional: true` field is `string | undefined`, and an undeclared name does not exist.
 */
export type ProviderConfig<F extends readonly ProviderField[]> = {
  readonly [K in F[number] as K extends { optional: true } ? never : K["name"]]: string;
} & {
  readonly [K in F[number] as K extends { optional: true } ? K["name"] : never]?: string;
};

/**
 * Declare a provider with `fields` as the single source of truth: `create` gets its configuration
 * typed by them. The result is a plain `ProviderDefinition`.
 */
export function defineProvider<const F extends readonly ProviderField[]>(spec: {
  type: string;
  label: string;
  fields: F;
  create(config: ProviderConfig<F>): DnsProvider;
}): ProviderDefinition {
  // `values` passed `fieldSchemas`, which derives from the same `fields`.
  return { ...spec, create: (values) => spec.create(values as ProviderConfig<F>) };
}
