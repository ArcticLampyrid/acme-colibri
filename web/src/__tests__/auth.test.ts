import { screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createBackend, PASSCODE, renderApp } from "./backend";

beforeEach(() => localStorage.clear());
afterEach(() => history.replaceState(null, "", "/"));

test("disabled mode explains how to turn the admin interface on", async () => {
  await renderApp(createBackend({ mode: "disabled", user: null }));

  expect(screen.getByRole("heading", { name: "Admin interface disabled" })).toBeTruthy();
  expect(screen.getByText("ADMIN_PASSWORD")).toBeTruthy();
  expect(screen.getByText("OIDC_CLIENT_SECRET")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
});

test("passcode sign-in refuses a wrong passcode, opens the workspace, and signs out", async () => {
  const user = userEvent.setup();
  const backend = createBackend({ user: null });
  await renderApp(backend);

  await user.type(screen.getByLabelText("Passcode"), "wrong");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByText("The passcode is incorrect.")).toBeTruthy();

  await user.clear(screen.getByLabelText("Passcode"));
  await user.type(screen.getByLabelText("Passcode"), PASSCODE);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("heading", { name: "Administration" })).toBeTruthy();
  expect(backend.lastRequest("POST")?.body).toEqual({ password: PASSCODE });
  expect(within(screen.getByRole("banner")).getByText("admin")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Sign out" }));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
});

test("OIDC mode links to the identity provider and shows a callback error once", async () => {
  history.replaceState(null, "", "/?tab=keep&login_error=denied");
  await renderApp(createBackend({ mode: "oidc", user: null }));

  const link = screen.getByRole("link", { name: "Sign in with single sign-on" });
  expect(link.getAttribute("href")).toBe("/api/auth/oidc/login");
  expect(screen.getByText("This account is not allowed to administer this service.")).toBeTruthy();
  expect(location.search).toBe("?tab=keep");
  expect(screen.queryByLabelText("Passcode")).toBeNull();
});

test("an expired session returns to sign-in with a notice", async () => {
  const user = userEvent.setup();
  const backend = createBackend();
  await renderApp(backend);

  backend.expireSession();
  await user.click(screen.getByRole("button", { name: "Refresh" }));

  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
  expect(screen.getByText("Your session has expired. Sign in again to continue.")).toBeTruthy();
});
