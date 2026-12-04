import { own, type FieldValues, type ProviderType, type ZoneProviderPatch } from "../api";

export type ConfigEntry = { key: string; label: string; value: string };

export function publicConfigEntries(config: FieldValues, typeDef: ProviderType | undefined): ConfigEntry[] {
  const declared = (typeDef?.fields ?? []).filter((f) => !f.secret && Object.hasOwn(config, f.name));
  const known = new Set(declared.map((f) => f.name));
  return [
    ...declared.map((f) => ({ key: f.name, label: f.label || f.name, value: own(config, f.name) ?? "" })),
    ...Object.entries(config)
      .filter(([key]) => !known.has(key))
      .map(([key, value]) => ({ key, label: key, value })),
  ];
}

// Only fields of the selected type, so values typed for another type are never sent.
const pick = (typeDef: ProviderType, values: FieldValues, secret: boolean): FieldValues =>
  Object.fromEntries(
    typeDef.fields
      .filter((f) => f.secret === secret)
      .map((f) => [f.name, (own(values, f.name) ?? "").trim()])
      .filter(([, value]) => value !== ""),
  );

export const createPayload = (typeDef: ProviderType, values: FieldValues) => ({
  config: pick(typeDef, values, false),
  secrets: pick(typeDef, values, true),
});

// Blank secret fields are left out, so the server keeps their stored values.
// Blank optional public fields are sent as `null`, so the server clears them.
export function patchPayload(typeDef: ProviderType, values: FieldValues): ZoneProviderPatch {
  const { config, secrets } = createPayload(typeDef, values);
  const cleared = typeDef.fields
    .filter((f) => !f.secret && f.optional && !Object.hasOwn(config, f.name))
    .map((f) => [f.name, null] as const);
  const patch = { ...config, ...Object.fromEntries(cleared) };
  return Object.keys(secrets).length > 0 ? { config: patch, secrets } : { config: patch };
}

export const initialValues = (typeDef: ProviderType | undefined, config: FieldValues = {}): FieldValues =>
  Object.fromEntries((typeDef?.fields ?? []).filter((f) => !f.secret).map((f) => [f.name, own(config, f.name) ?? ""]));
