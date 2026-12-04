import { screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test } from "vitest";
import { initialLocale } from "../lib/i18n/index.svelte";
import { createBackend, renderApp } from "./backend";

beforeEach(() => localStorage.clear());

test("switches between English and Chinese and keeps the choice", async () => {
  const user = userEvent.setup();
  const view = await renderApp(createBackend({ user: null }));
  expect(document.documentElement.lang).toBe("en");
  await user.type(screen.getByLabelText("Passcode"), "wrong");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("The passcode is incorrect.");

  await user.click(screen.getByRole("combobox", { name: "Language" }));
  await user.click(await screen.findByRole("option", { name: "中文" }));

  expect(await screen.findByRole("heading", { name: "登录" })).toBeTruthy();
  expect(screen.getByText("口令不正确。")).toBeTruthy();
  expect(document.documentElement.lang).toBe("zh-CN");
  expect(localStorage.getItem("colibri_locale")).toBe("zh-CN");

  view.unmount();
  await renderApp(createBackend({ user: null }));
  expect(screen.getByRole("heading", { name: "登录" })).toBeTruthy();

  await user.click(screen.getByRole("combobox", { name: "语言" }));
  await user.click(await screen.findByRole("option", { name: "EN" }));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
  expect(document.documentElement.lang).toBe("en");
});

test("without a saved choice, the first supported browser language wins", () => {
  expect(initialLocale(["en-US", "zh-CN"])).toBe("en");
  expect(initialLocale(["fr-FR", "zh-TW", "en"])).toBe("zh-CN");
  expect(initialLocale(["fr-FR"])).toBe("en");
});
