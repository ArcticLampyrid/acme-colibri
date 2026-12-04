import { expect, it } from "vitest";
import { defineProvider } from "../../src/providers/define";

let received: unknown;

const sample = defineProvider({
  type: "sample",
  label: "Sample",
  fields: [
    { name: "zone_name", label: "Zone", secret: false },
    { name: "team_id", label: "Team", secret: false, optional: true },
    { name: "token", label: "Token", secret: true },
  ],
  create(config) {
    // Compile-time guarantees, checked by `pnpm typecheck`:
    const zone: string = config.zone_name;
    // @ts-expect-error an optional field may be absent
    const team: string = config.team_id;
    // @ts-expect-error an undeclared field does not exist
    void config.zone;
    void [zone, team];
    received = config;
    return { addTxtRecord: async () => {}, removeTxtRecord: async () => {} };
  },
});

it("returns a plain definition whose create receives the field values", () => {
  expect([sample.type, sample.label, sample.fields.map((f) => f.name)]).toEqual(["sample", "Sample", ["zone_name", "team_id", "token"]]);
  sample.create({ zone_name: "example.com", token: "tok" });
  expect(received).toEqual({ zone_name: "example.com", token: "tok" });
});
