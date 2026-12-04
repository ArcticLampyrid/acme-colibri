import { screen } from "@testing-library/svelte";
import { createAgent, type AgentComponent } from "@ui-sdk/svelte/agent";
import { beforeEach, expect, test } from "vitest";
import { accessPoint, createBackend, renderApp, zoneProvider } from "./backend";

let approve = false;
const agent = createAgent({ allow: (step) => !step.confirm || approve });

beforeEach(() => {
  localStorage.clear();
  approve = false;
});

const onPage = () =>
  agent.snapshot().filter((entry) => !entry.offPage && entry.component !== "more" && entry.component !== "closed");

function expectNamed(components: AgentComponent[]) {
  for (const entry of components) expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy();
  const labels = components.filter((c) => !c.disabled).map((c) => c.label);
  expect(labels.filter((label, i) => labels.indexOf(label) !== i), "duplicate labels").toEqual([]);
}

test("an agent finds every control and creates a zone provider and an access point", async () => {
  const backend = createBackend();
  await renderApp(backend);
  await screen.findByText("No access points yet.");

  expectNamed(onPage());
  const labels = onPage().map((entry) => entry.label);
  for (const label of ["Language", "Sign out", "Sections", "New access point", "Filter by ID, domain or provider", "Refresh"]) {
    expect(labels, `${label} is missing from the snapshot`).toContain(label);
  }

  let result = await agent.act({
    steps: [
      { ref: "Zone providers", action: "press" },
      { ref: "New zone provider", action: "press" },
    ],
  });
  expect(result.ok, result.error?.message).toBe(true);
  expectNamed(onPage());

  result = await agent.act({
    steps: [
      { ref: "Zone provider ID", action: "setValue", args: ["dns-agent"] },
      { ref: "Provider type", action: "setValue", args: ["ACME-DNS"] },
      { ref: "Server URL", action: "setValue", args: ["https://auth.example.net"] },
      { ref: "Subdomain", action: "setValue", args: ["abc"] },
      { ref: "API user", action: "setValue", args: ["u"] },
      { ref: "API password", action: "setValue", args: ["p"] },
      { ref: "Create", action: "press" },
    ],
  });
  expect(result.ok, result.error?.message).toBe(true);
  await screen.findByText("Zone provider dns-agent saved");
  expect(backend.lastRequest("POST")?.body).toMatchObject({ type: "acme-dns", secrets: { api_user: "u", api_password: "p" } });

  result = await agent.act({
    steps: [
      { ref: "Access points", action: "press" },
      { ref: "New access point", action: "press" },
      { ref: "Access ID", action: "setValue", args: ["agent-ap"] },
      { ref: "Domain suffix #1", action: "setValue", args: ["example.com"] },
      { ref: "Zone provider #1", action: "setValue", args: ["dns-agent"] },
      { ref: "Create", action: "press" },
    ],
  });
  expect(result.ok, result.error?.message).toBe(true);
  await screen.findByRole("dialog", { name: "Access Key for agent-ap" });
  expect(backend.lastRequest("POST")?.body).toEqual({ id: "agent-ap", provides: { "example.com": "dns-agent" } });
  expect(JSON.stringify(agent.snapshot())).not.toContain("key-agent-ap-1");

  for (const step of [
    { ref: "I saved the key", action: "press" },
    { ref: "Access Key for agent-ap", action: "press", args: ["Close"] },
    { ref: "Access Key for agent-ap", action: "setOpen", args: [false] },
  ]) {
    result = await agent.act({ steps: [step] });
    expect(result.ok, `${step.action} ${step.args ?? ""} discarded the key`).toBe(false);
    expect(screen.getByRole("dialog", { name: "Access Key for agent-ap" })).toBeTruthy();
  }
  expect(document.body.textContent).toContain("key-agent-ap-1");

  approve = true;
  result = await agent.act({ steps: [{ ref: "I saved the key", action: "press" }] });
  expect(result.ok, result.error?.message).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("an agent cannot delete or rotate without the person", async () => {
  const backend = createBackend({
    zoneProviders: [zoneProvider("dns-main", "acme-dns", { server_url: "https://a", subdomain: "b" })],
    accessPoints: [accessPoint("web", { "example.com": "dns-main" })],
  });
  await renderApp(backend);
  await screen.findByRole("rowheader", { name: /^web/ });
  expectNamed(onPage());
  let result = await agent.act({ steps: [{ ref: "Edit access point web", action: "press" }] });
  expect(result.ok, result.error?.message).toBe(true);
  expectNamed(onPage());
  result = await agent.act({ steps: [{ ref: "Cancel", action: "press" }] });
  expect(result.ok, result.error?.message).toBe(true);

  const rotate = { steps: [{ ref: "Rotate key for access point web", action: "press", args: ["Generate new key"] }] };
  const remove = { steps: [{ ref: "Delete access point web", action: "press", args: ["Delete permanently"] }] };
  expect((await agent.act(rotate)).ok).toBe(false);
  expect((await agent.act(remove)).ok).toBe(false);
  expect(backend.requests.some((r) => r.method !== "GET")).toBe(false);

  approve = true;
  result = await agent.act(remove);
  expect(result.ok, result.error?.message).toBe(true);
  await screen.findByText("Access point web deleted");
  expect(backend.accessPoints.has("web")).toBe(false);
});
