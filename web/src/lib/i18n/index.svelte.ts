import { getContext, setContext } from "svelte";
import { en, type MessageKey } from "./en";
import { zhCN } from "./zh-CN";

export const locales = [
  { value: "en", label: "EN", catalog: en },
  { value: "zh-CN", label: "中文", catalog: zhCN },
] as const;

export type Locale = (typeof locales)[number]["value"];
export type Params = Record<string, string | number>;

const STORAGE_KEY = "colibri_locale";

const isLocale = (value: unknown): value is Locale => locales.some((l) => l.value === value);

// Storage can throw, e.g. when the browser blocks site data.
function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function persist(locale: Locale) {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // The choice still applies to this page.
  }
}

const language = (tag: string) => tag.toLowerCase().split("-")[0];
const supported = (tag: string): Locale | undefined => locales.find((l) => language(l.value) === language(tag))?.value;

export function initialLocale(preferred: readonly string[] = navigator.languages): Locale {
  const stored = readStored();
  if (isLocale(stored)) return stored;
  return preferred.map(supported).find((l) => l !== undefined) ?? "en";
}

export const format = (template: string, params: Params = {}) =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : match));

export function createI18n(start: Locale = initialLocale()) {
  let locale = $state<Locale>(start);
  const catalog = $derived(locales.find((l) => l.value === locale)!.catalog);

  document.documentElement.lang = start;

  return {
    get locale() {
      return locale;
    },
    setLocale(next: Locale) {
      locale = next;
      persist(next);
      document.documentElement.lang = next;
    },
    t: (key: MessageKey, params?: Params) => format(catalog[key], params),
    formatDate: (iso: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)),
  };
}

export type I18n = ReturnType<typeof createI18n>;

const key = Symbol("i18n");
export const setI18n = (i18n: I18n) => setContext(key, i18n);
export const getI18n = () => getContext<I18n>(key);
