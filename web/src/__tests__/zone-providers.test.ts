import { screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test } from "vitest";
import { accessPoint, createBackend, renderApp, route53, zoneProvider } from "./backend";
import type { ProviderType } from "../lib/api";

beforeEach(() => localStorage.clear());

const seed = () =>
  createBackend({
    zoneProviders: [
      zoneProvider("dns-main", "acme-dns", { server_url: "https://auth.example.net", subdomain: "abc" }),
      zoneProvider("legacy", "removed-type", { zone_ref: "z-1" }),
    ],
    accessPoints: [accessPoint("web", { "example.com": "dns-main" })],
  });

async function openZoneProviders() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: /Zone providers/ }));
  return user;
}

const row = (id: string) => screen.getByRole("rowheader", { name: new RegExp(`^${id}`) }).closest("tr")!;

test("renders the form of any provider type and splits public config from secrets", async () => {
  const backend = createBackend();
  await renderApp(backend);
  const user = await openZoneProviders();

  await user.click(screen.getByRole("button", { name: "New zone provider" }));
  const dialog = await screen.findByRole("dialog", { name: "Add a zone provider" });
  await user.type(within(dialog).getByLabelText("Zone provider ID"), "dns-new");
  await user.click(within(dialog).getByRole("combobox", { name: "Provider type" }));
  await user.click(await screen.findByRole("option", { name: "ACME-DNS" }));
  await user.type(within(dialog).getByLabelText("Server URL"), "https://auth.example.net");
  await user.type(within(dialog).getByLabelText("Subdomain"), "abc");
  const secret = within(dialog).getByLabelText("API user");
  expect(secret.getAttribute("type")).toBe("password");
  await user.type(secret, "user-1");
  await user.click(within(dialog).getByRole("button", { name: "Show API password" }));
  expect(within(dialog).getByLabelText("API password").getAttribute("type")).toBe("text");
  await user.type(within(dialog).getByLabelText("API password"), "pw-1");
  await user.click(within(dialog).getByRole("button", { name: "Create" }));

  expect(await screen.findByText("Zone provider dns-new saved")).toBeTruthy();
  expect(backend.lastRequest("POST")?.body).toEqual({
    id: "dns-new",
    type: "acme-dns",
    config: { server_url: "https://auth.example.net", subdomain: "abc" },
    secrets: { api_user: "user-1", api_password: "pw-1" },
  });
  const created = row("dns-new");
  expect(within(created).getByText("ACME-DNS")).toBeTruthy();
  expect(within(created).getByText("Server URL")).toBeTruthy();
  expect(created.textContent).not.toContain("pw-1");
});

test("editing never shows secrets and sends only the secrets that were typed", async () => {
  const backend = seed();
  await renderApp(backend);
  const user = await openZoneProviders();

  await user.click(screen.getByRole("button", { name: "Edit zone provider dns-main" }));
  let dialog = await screen.findByRole("dialog", { name: "Update zone provider dns-main" });
  expect((within(dialog).getByLabelText("Server URL") as HTMLInputElement).value).toBe("https://auth.example.net");
  const password = within(dialog).getByLabelText("API password") as HTMLInputElement;
  expect(password.value).toBe("");
  expect(password.placeholder).toBe("Leave blank to keep the current value");
  expect(within(dialog).getAllByText("Configured")).toHaveLength(2);
  await user.clear(within(dialog).getByLabelText("Subdomain"));
  await user.type(within(dialog).getByLabelText("Subdomain"), "xyz");
  await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

  await screen.findByText("Zone provider dns-main saved");
  expect(backend.lastRequest("PATCH")).toEqual({
    method: "PATCH",
    path: "/api/admin/zone-providers/dns-main",
    body: { config: { server_url: "https://auth.example.net", subdomain: "xyz" } },
  });

  await user.click(screen.getByRole("button", { name: "Edit zone provider dns-main" }));
  dialog = await screen.findByRole("dialog", { name: "Update zone provider dns-main" });
  await user.type(within(dialog).getByLabelText("API password"), "rotated");
  expect(within(dialog).getByText("Will be replaced")).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

  await screen.findAllByText("Zone provider dns-main saved");
  expect(backend.lastRequest("PATCH")?.body).toEqual({
    config: { server_url: "https://auth.example.net", subdomain: "xyz" },
    secrets: { api_password: "rotated" },
  });
});

test("unknown provider types fall back to raw config keys", async () => {
  await renderApp(seed());
  await openZoneProviders();

  const legacy = row("legacy");
  expect(within(legacy).getByText("Unknown type")).toBeTruthy();
  expect(within(legacy).getByText("zone_ref")).toBeTruthy();
  expect(within(row("dns-main")).getByText("Subdomain")).toBeTruthy();
});

test("a 409 keeps the delete dialog open with the server's reason; an unused provider is deleted", async () => {
  const backend = seed();
  await renderApp(backend);
  const user = await openZoneProviders();

  await user.click(screen.getByRole("button", { name: "Delete zone provider dns-main" }));
  let dialog = await screen.findByRole("alertdialog", { name: "Delete zone provider dns-main?" });
  expect(within(dialog).getByText(/Access points use this zone provider: web/)).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Delete provider" }));
  expect(await within(dialog).findByText('zone provider "dns-main" is used by access point(s): web')).toBeTruthy();
  expect(screen.getByRole("alertdialog")).toBe(dialog);
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(row("dns-main")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Delete zone provider legacy" }));
  dialog = await screen.findByRole("alertdialog", { name: "Delete zone provider legacy?" });
  await user.click(within(dialog).getByRole("button", { name: "Delete provider" }));
  expect(await screen.findByText("Zone provider legacy deleted")).toBeTruthy();
  expect(screen.queryByRole("rowheader", { name: /^legacy/ })).toBeNull();
  expect(document.activeElement?.textContent).toBe("Zone providers");
});

test("switching the type clears values, so a secret never becomes public config", async () => {
  const types: ProviderType[] = [
    { type: "alpha", label: "Alpha", fields: [{ name: "token", label: "Token", secret: true }] },
    {
      type: "beta",
      label: "Beta",
      fields: [
        { name: "token", label: "Token", secret: false },
        { name: "zone", label: "Zone", secret: false },
      ],
    },
  ];
  const backend = createBackend({ types });
  await renderApp(backend);
  const user = await openZoneProviders();

  await user.click(screen.getByRole("button", { name: "New zone provider" }));
  const dialog = await screen.findByRole("dialog", { name: "Add a zone provider" });
  await user.type(within(dialog).getByLabelText("Zone provider ID"), "switched");
  expect(within(dialog).queryByLabelText("Token")).toBeNull(); // several types: none is preselected
  await user.click(within(dialog).getByRole("combobox", { name: "Provider type" }));
  await user.click(await screen.findByRole("option", { name: "Alpha" }));
  await user.type(within(dialog).getByLabelText("Token"), "s3cret");
  await user.click(within(dialog).getByRole("combobox", { name: "Provider type" }));
  await user.click(await screen.findByRole("option", { name: "Beta" }));

  const token = within(dialog).getByLabelText("Token") as HTMLInputElement;
  expect(token.type).toBe("text");
  expect(token.value).toBe("");
  await user.type(token, "public-token");
  await user.type(within(dialog).getByLabelText("Zone"), "z1");
  await user.click(within(dialog).getByRole("button", { name: "Create" }));

  await screen.findByText("Zone provider switched saved");
  expect(backend.lastRequest("POST")?.body).toEqual({
    id: "switched",
    type: "beta",
    config: { token: "public-token", zone: "z1" },
    secrets: {},
  });
  expect(JSON.stringify(backend.requests)).not.toContain("s3cret");
});

test("field names that exist on Object.prototype work on create and edit", async () => {
  const types: ProviderType[] = [
    {
      type: "proto",
      label: "Proto",
      fields: [
        { name: "constructor", label: "Constructor", secret: false },
        { name: "toString", label: "To string", secret: true },
      ],
    },
  ];
  const backend = createBackend({ types });
  await renderApp(backend);
  const user = await openZoneProviders();

  await user.click(screen.getByRole("button", { name: "New zone provider" }));
  let dialog = await screen.findByRole("dialog", { name: "Add a zone provider" });
  expect((within(dialog).getByLabelText("Constructor") as HTMLInputElement).value).toBe("");
  await user.type(within(dialog).getByLabelText("Zone provider ID"), "proto");
  await user.type(within(dialog).getByLabelText("Constructor"), "c1");
  await user.type(within(dialog).getByLabelText("To string"), "t1");
  await user.click(within(dialog).getByRole("button", { name: "Create" }));
  await screen.findByText("Zone provider proto saved");
  expect(backend.lastRequest("POST")?.body).toMatchObject({ config: { constructor: "c1" }, secrets: { toString: "t1" } });
  expect(within(row("proto")).getByText("Constructor")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Edit zone provider proto" }));
  dialog = await screen.findByRole("dialog", { name: "Update zone provider proto" });
  expect((within(dialog).getByLabelText("To string") as HTMLInputElement).value).toBe("");
  expect(within(dialog).getByText("Configured")).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
  await screen.findAllByText("Zone provider proto saved");
  expect(backend.lastRequest("PATCH")?.body).toEqual({ config: { constructor: "c1" } });
});

test("optional fields may stay blank and are cleared on edit; multiline secrets keep newlines", async () => {
  const types: ProviderType[] = [
    {
      type: "gcloud",
      label: "Google Cloud DNS",
      fields: [
        { name: "project", label: "Project ID", secret: false, optional: true, hint: "Default: project of the service account" },
        { name: "service_account", label: "Service account JSON", secret: true, multiline: true },
      ],
    },
    route53,
  ];
  const json = '{\n  "type": "service_account"\n}';
  const backend = createBackend({ types });
  await renderApp(backend);
  const user = await openZoneProviders();

  await user.click(screen.getByRole("button", { name: "New zone provider" }));
  let dialog = await screen.findByRole("dialog", { name: "Add a zone provider" });
  await user.type(within(dialog).getByLabelText("Zone provider ID"), "gdns");
  await user.click(within(dialog).getByRole("combobox", { name: "Provider type" }));
  await user.click(await screen.findByRole("option", { name: "Google Cloud DNS" }));
  expect((within(dialog).getByLabelText("Project ID (optional)") as HTMLInputElement).required).toBe(false);
  expect(within(dialog).getByText("Default: project of the service account")).toBeTruthy();
  const account = within(dialog).getByLabelText("Service account JSON") as HTMLTextAreaElement;
  expect([account.tagName, account.required, account.hasAttribute("data-agent-hidden")]).toEqual(["TEXTAREA", true, true]);
  await user.click(account);
  await user.paste(json);
  await user.click(within(dialog).getByRole("button", { name: "Create" }));

  await screen.findByText("Zone provider gdns saved");
  expect(backend.lastRequest("POST")?.body).toEqual({ id: "gdns", type: "gcloud", config: {}, secrets: { service_account: json } });

  await user.click(screen.getByRole("button", { name: "Edit zone provider gdns" }));
  dialog = await screen.findByRole("dialog", { name: "Update zone provider gdns" });
  expect((within(dialog).getByLabelText("Service account JSON") as HTMLTextAreaElement).value).toBe("");
  await user.type(within(dialog).getByLabelText("Project ID (optional)"), "p-1");
  await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(dialog.isConnected).toBe(false));
  expect(backend.lastRequest("PATCH")?.body).toEqual({ config: { project: "p-1" } });
  expect(within(row("gdns")).getByText("p-1")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Edit zone provider gdns" }));
  dialog = await screen.findByRole("dialog", { name: "Update zone provider gdns" });
  await user.clear(within(dialog).getByLabelText("Project ID (optional)"));
  await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(dialog.isConnected).toBe(false));
  expect(backend.lastRequest("PATCH")?.body).toEqual({ config: { project: null } });
  expect(within(row("gdns")).queryByText("p-1")).toBeNull();
});
