import { afterEach, describe, expect, it, vi } from "vitest";
import { fieldSchemas, getProviderDefinition, listProviderTypes, mergeFieldValues } from "../../src/providers";
import type { ProviderDefinition, ProviderField } from "../../src/providers/types";
import { stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

describe("registry contract", () => {
  const types = listProviderTypes();

  it("has unique type ids, sorted by label", () => {
    expect(new Set(types.map((t) => t.type)).size).toBe(types.length);
    for (let i = 1; i < types.length; i++) {
      expect(types[i - 1]!.label.localeCompare(types[i]!.label, "en", { sensitivity: "base" })).toBeLessThanOrEqual(0);
    }
  });

  const sample = (f: ProviderField) =>
    f.format === "domain" ? "example.com" : f.format === "https_base_url" ? "https://api.example.com" : f.multiline ? "line 1\nline 2" : "sample";

  it.each(types)("$type: fields are well-formed and create() neither throws nor does I/O", ({ type, label, fields }) => {
    expect(type).toMatch(/^[a-z0-9][a-z0-9_-]*$/);
    expect(label.trim()).not.toBe("");
    const names = fields.map((f) => f.name);
    expect(new Set(names).size, "field names must be unique across config and secrets").toBe(names.length);
    for (const f of fields) {
      expect(f.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(f.label.trim()).not.toBe("");
      expect(f.secret && f.optional, `${f.name}: optional secrets cannot be cleared in the UI`).toBeFalsy();
    }
    const calls = stubFetch(() => {
      throw new Error("create() must not fetch");
    });
    expect(() => getProviderDefinition(type)!.create(Object.fromEntries(fields.map((f) => [f.name, sample(f)])))).not.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("fieldSchemas", () => {
  const def: ProviderDefinition = {
    type: "sample",
    label: "Sample",
    fields: [
      { name: "zone", label: "Zone", secret: false, format: "domain" },
      { name: "endpoint", label: "Endpoint", secret: false, optional: true, format: "https_base_url" },
      { name: "token", label: "Token", secret: true },
      { name: "key_pem", label: "Key", secret: true, multiline: true },
    ],
    create: () => ({ addTxtRecord: async () => {}, removeTxtRecord: async () => {} }),
  };
  const PEM = "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----";
  const create = fieldSchemas(def, { partial: false });
  const patch = fieldSchemas(def, { partial: true });

  it("requires non-optional fields on create and normalizes formats", () => {
    expect(create.config.parse({ zone: " Example.COM. " })).toEqual({ zone: "example.com" });
    expect(create.config.parse({ zone: "example.com", endpoint: "https://api.example.com/v1" })).toEqual({
      zone: "example.com",
      endpoint: "https://api.example.com/v1",
    });
    const badEndpoints = ["http://api.example.com", "", "https://user:pw@api.example.com", "https://api.example.com/?x=1", "https://api.example.com/#", "https://api.example.com?"];
    for (const config of [{}, { zone: "*.example.com" }, ...badEndpoints.map((endpoint) => ({ zone: "a.com", endpoint }))]) {
      expect(create.config.safeParse(config).success, JSON.stringify(config)).toBe(false);
    }
    expect(create.config.safeParse({ zone: "a.com", endpoint: null }).success).toBe(false);
  });

  it("keeps newlines only in multiline fields and allows them to be longer", () => {
    const long = "x".repeat(4000);
    expect(create.secrets.parse({ token: "t", key_pem: `\n${PEM}\n` })).toEqual({ token: "t", key_pem: PEM });
    expect(create.secrets.safeParse({ token: "a\nb", key_pem: PEM }).success).toBe(false);
    // Values end up in upstream URL paths, where `.` and `..` would be resolved.
    for (const token of [".", " .. "]) expect(create.secrets.safeParse({ token, key_pem: PEM }).success, token).toBe(false);
    expect(create.secrets.safeParse({ token: "...", key_pem: PEM }).success).toBe(true);
    expect(create.secrets.safeParse({ token: "t", key_pem: long }).success).toBe(true);
    expect(create.secrets.safeParse({ token: long, key_pem: PEM }).success).toBe(false);
    expect(create.secrets.safeParse({ token: "t", key_pem: "x".repeat(16385) }).success).toBe(false);
  });

  it("accepts subsets on PATCH; null clears optional fields only", () => {
    expect(patch.config.parse({})).toEqual({});
    expect(patch.config.parse({ endpoint: null })).toEqual({ endpoint: null });
    expect(patch.config.safeParse({ zone: null }).success).toBe(false);
    expect(patch.secrets.safeParse({ token: null }).success).toBe(false);
    expect(mergeFieldValues({ zone: "a.com", endpoint: "https://x.example" }, { endpoint: null })).toEqual({ zone: "a.com" });
    expect(mergeFieldValues({ zone: "a.com" }, { endpoint: "https://y.example" })).toEqual({ zone: "a.com", endpoint: "https://y.example" });
  });
});
