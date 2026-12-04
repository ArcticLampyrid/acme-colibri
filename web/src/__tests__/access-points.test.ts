import { screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test } from "vitest";
import { accessPoint, createBackend, renderApp, zoneProvider } from "./backend";

beforeEach(() => localStorage.clear());

const seed = () =>
  createBackend({
    zoneProviders: [
      zoneProvider("dns-main", "acme-dns", { server_url: "https://auth.example.net", subdomain: "abc" }),
      zoneProvider("r53", "route53", { hosted_zone: "Z1" }),
    ],
    accessPoints: [accessPoint("web", { "example.com": "dns-main", "example.org": "r53" })],
  });

const row = (id: string) => screen.getByRole("rowheader", { name: new RegExp(`^${id}`) }).closest("tr")!;

test("without zone providers, the access point tab leads to creating one", async () => {
  const user = userEvent.setup();
  await renderApp(createBackend());

  const create = await screen.findByRole("button", { name: "New access point" });
  expect(create.getAttribute("aria-disabled")).toBe("true");
  await user.click(screen.getByRole("button", { name: "Set up a zone provider" }));

  expect(await screen.findByRole("dialog", { name: "Add a zone provider" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: /Zone providers/ }).getAttribute("aria-selected")).toBe("true");
});

test("creates an access point from validated suffix rows and shows its key once", async () => {
  const user = userEvent.setup();
  const backend = seed();
  await renderApp(backend);

  await user.click(await screen.findByRole("button", { name: "New access point" }));
  const dialog = await screen.findByRole("dialog", { name: "Add an access point" });
  await user.type(within(dialog).getByLabelText("Access ID"), "mail");
  await user.type(within(dialog).getByLabelText("Domain suffix #1"), "*.example.com");
  expect(within(dialog).getByText('Remove "*.". The suffix example.com already covers it.')).toBeTruthy();
  await user.clear(within(dialog).getByLabelText("Domain suffix #1"));
  await user.type(within(dialog).getByLabelText("Domain suffix #1"), "example.com");

  await user.click(within(dialog).getByRole("button", { name: "Add domain suffix" }));
  await user.type(within(dialog).getByLabelText("Domain suffix #2"), "EXAMPLE.com.");
  expect(within(dialog).getByText("This suffix is already in the list.")).toBeTruthy();
  await user.clear(within(dialog).getByLabelText("Domain suffix #2"));
  await user.type(within(dialog).getByLabelText("Domain suffix #2"), "_acme-challenge.mail.example.net");
  await user.click(within(dialog).getByRole("combobox", { name: "Zone provider #2" }));
  await user.click(await screen.findByRole("option", { name: "r53" }));

  await user.click(within(dialog).getByRole("button", { name: "Add domain suffix" }));
  await user.click(within(dialog).getByRole("button", { name: "Create" }));
  expect(within(dialog).getByText("Enter a domain suffix.")).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Remove domain suffix #3" }));
  await user.click(within(dialog).getByRole("button", { name: "Create" }));

  const reveal = await screen.findByRole("dialog", { name: "Access Key for mail" });
  expect(backend.lastRequest("POST")?.body).toEqual({
    id: "mail",
    provides: { "example.com": "dns-main", "_acme-challenge.mail.example.net": "r53" },
  });
  expect(within(reveal).getByText("key-mail-1")).toBeTruthy();
  await user.click(within(reveal).getByRole("tab", { name: "acme.sh" }));
  expect(within(reveal).getByRole("tabpanel").textContent).toContain("export ACMEPROXY_PASSWORD='key-mail-1'");
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog", { name: "Access Key for mail" })).toBe(reveal);

  await user.click(within(reveal).getByRole("button", { name: "I saved the key" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.textContent).not.toContain("key-mail-1");
  expect(within(row("mail")).getByText("_acme-challenge.mail.example.net")).toBeTruthy();
});

test("edits the suffix mapping of an access point", async () => {
  const user = userEvent.setup();
  const backend = seed();
  await renderApp(backend);

  await user.click(await screen.findByRole("button", { name: "Edit access point web" }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Edit access point web" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit domains of web" });
  expect(within(dialog).getByLabelText("Access ID").hasAttribute("readonly")).toBe(true);
  await user.click(within(dialog).getByRole("button", { name: "Remove domain suffix #1" }));
  await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

  expect(await screen.findByText("Access point web saved")).toBeTruthy();
  expect(backend.lastRequest("PUT")).toEqual({
    method: "PUT",
    path: "/api/admin/access-points/web",
    body: { provides: { "example.org": "r53" } },
  });
  expect(row("web").textContent).not.toContain("example.com");
});

test("rotating a key and deleting an access point both ask first", async () => {
  const user = userEvent.setup();
  const backend = seed();
  await renderApp(backend);

  await user.click(await screen.findByRole("button", { name: "Rotate key for access point web" }));
  let confirm = await screen.findByRole("alertdialog", { name: "Rotate the key of web?" });
  await user.click(within(confirm).getByRole("button", { name: "Generate new key" }));
  const reveal = await screen.findByRole("dialog", { name: "Access Key for web" });
  expect(within(reveal).getByText("key-web-1")).toBeTruthy();
  await user.click(within(reveal).getByRole("button", { name: "Close" }));

  await user.click(screen.getByRole("button", { name: "Delete access point web" }));
  confirm = await screen.findByRole("alertdialog", { name: "Delete access point web?" });
  await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
  expect(backend.accessPoints.has("web")).toBe(true);

  await user.click(screen.getByRole("button", { name: "Delete access point web" }));
  confirm = await screen.findByRole("alertdialog", { name: "Delete access point web?" });
  await user.click(within(confirm).getByRole("button", { name: "Delete permanently" }));
  expect(await screen.findByText("Access point web deleted")).toBeTruthy();
  expect(backend.accessPoints.has("web")).toBe(false);
  expect(screen.getByText("No access points yet.")).toBeTruthy();
});

test("the form cannot close while the create request runs, so its one-time key is not lost", async () => {
  const user = userEvent.setup();
  const backend = seed();
  await renderApp(backend);

  await user.click(await screen.findByRole("button", { name: "New access point" }));
  const dialog = await screen.findByRole("dialog", { name: "Add an access point" });
  await user.type(within(dialog).getByLabelText("Access ID"), "slow");
  await user.type(within(dialog).getByLabelText("Domain suffix #1"), "slow.example.com");
  const release = backend.hold();
  await user.click(within(dialog).getByRole("button", { name: "Create" }));

  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await user.click(within(dialog).getByRole("button", { name: "Close" }));
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog", { name: "Add an access point" })).toBe(dialog);

  release();
  const reveal = await screen.findByRole("dialog", { name: "Access Key for slow" });
  expect(within(reveal).getByText("key-slow-1")).toBeTruthy();
});

test("a key for an access point without domains does not show example commands", async () => {
  const user = userEvent.setup();
  await renderApp(seed());

  await user.click(await screen.findByRole("button", { name: "New access point" }));
  const dialog = await screen.findByRole("dialog", { name: "Add an access point" });
  await user.type(within(dialog).getByLabelText("Access ID"), "bare");
  await user.click(within(dialog).getByRole("button", { name: "Remove domain suffix #1" }));
  await user.click(within(dialog).getByRole("button", { name: "Create" }));

  const reveal = await screen.findByRole("dialog", { name: "Access Key for bare" });
  expect(within(reveal).getByText("No domains allowed yet")).toBeTruthy();
  expect(within(reveal).queryByRole("tablist")).toBeNull();
  expect(reveal.textContent).not.toContain("example.com");
});
