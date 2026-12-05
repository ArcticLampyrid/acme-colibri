# Admin UI

[Index](README.md) · Related: [admin-api](admin-api.md), [admin-auth](admin-auth.md), [dns-providers](dns-providers.md), [architecture](architecture.md), [domain-rules](domain-rules.md)

Svelte 5 + Vite app in `web/`, built to `web/dist` and served as Workers static assets, or by the Node server in Docker ([architecture](architecture.md#request-routing)) (`pnpm build:web`; `pnpm dev:web` proxies `/api` to `wrangler dev` on :8787). Built with `@ui-sdk/svelte` and `@ui-sdk/core`, styled with IBM Carbon Design System tokens (right angles, flat surfaces, no gradients, WCAG AA contrast, and responsive table/dialog layouts). The theme follows `prefers-color-scheme`: Carbon White/Gray 10 in light mode and Carbon Gray 100 in dark mode. All colors are `--cds-*` custom properties in `web/src/app.css`; component rules reference only tokens, and the dark theme overrides the same tokens (the UI Shell header and toasts stay dark in both themes). Favicons and web manifest assets are generated at build time from the root `favicon.svg` via `@anolilab/unplugin-favicons/vite`.

## Shell, navigation, and localization

- **Carbon UI Shell header:** Displays the single product title (`ACME Colibri`) across all viewports, an `en` / `zh-CN` locale selector, and — when signed in — the current user identifier and a Sign out button.
- **Localization:** Locale preference is persisted in `localStorage` (`colibri_locale`), falls back to `navigator.languages` by matching the language subtag (defaulting to `en`), and synchronizes `document.documentElement.lang`.
- **Workspace tabs:** No client-side router; authenticated users see two tabs below the header — **Access points** and **Zone providers** — each showing its item count, plus a Refresh button and an inline error banner with Retry when loading fails.

## Authentication views and session handling

- **Session bootstrap & recovery:** On mount, the app fetches `GET /api/auth/session`. Network or server errors show an inline error notification with a Retry button.
- **Disabled mode (`disabled`):** Displays the required Worker environment variables (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `ADMIN_PASSWORD`) and a security warning to configure `OIDC_ALLOWED_EMAILS` or `OIDC_ALLOWED_GROUPS` so not every account authenticated by the issuer can administer the service.
- **Passcode mode (`passcode`):** Renders a passcode form using a `PasswordInput` with a visibility toggle, client-side required validation, and inline error feedback (`401` maps to an invalid-passcode message; other failures show the server message).
- **OIDC mode (`oidc`):** Renders a link to `/api/auth/oidc/login`. On load, `?login_error=` and `?error=` query parameters are read (`denied` vs generic sign-in failure) and removed via `history.replaceState` while preserving all other query parameters and URL hash.
- **Session expiry (`401`):** Any `401` response outside `/api/auth/*` clears the in-memory session, loaded data, open dialogs, and any active key reveal, returning to the sign-in view with a session-expired warning.

## Zone providers

- **Schema-driven forms:** Provider types and their fields are loaded exclusively from `GET /api/admin/provider-types` with zero hardcoded provider types. If the server returns no types, creation is disabled and a warning is shown; if an existing provider's type is missing from the registry, editing is blocked with a warning.
- **Dynamic field rendering:** Field metadata comes from the server ([dns-providers](dns-providers.md#fields)). Non-secret fields render as text inputs; secret fields render as `PasswordInput` controls with a show/hide toggle; `multiline` fields render as a monospace `Textarea` that keeps newlines (for PEM keys or JSON documents; a multiline secret is not masked, but it is marked `data-agent-hidden` and never filled back in). Optional fields are not `required` and their label ends with a localized "(optional)" marker (Carbon style, no asterisks); a `hint` renders as field help text. Field lookups use `Object.hasOwn` (`own()`) for prototype-safe handling of server-supplied field names.
- **Type selection & `PATCH` edits:** The type `Select` lists types in server order (sorted by label) and supports typeahead. A type is preselected only when the server offers exactly one; otherwise the fields appear after a type is chosen. Switching the provider type during creation clears all entered field values and errors so values never leak across types. Blank fields are left out of the create payload. When editing, `type` is locked, secret fields start empty with "Configured" / "Will be replaced" indicators, blank secret fields are omitted from the `PATCH /api/admin/zone-providers/:id` payload so the server preserves stored secrets, and blank optional non-secret fields are sent as `null` so the server clears them.
- **Deletion:** Uses an inline `AlertDialog` that warns beforehand if known access points reference the provider. On `409 Conflict`, it displays the server error inline and refreshes the access point list so referencing access points become visible.

## Access points

- **List & filtering:** Displays Access IDs, suffix-to-provider mappings (flagging missing providers), timestamps, and live client-side filtering by Access ID, domain suffix, or zone provider ID.
- **Create / Edit modal:** Validates Access ID (`[a-z0-9][a-z0-9_-]{0,63}`, 1–64 characters) and up to 100 `provides` rows (`suffix → zoneProviderId`). Suffix validation uses `normalizeFqdn` ([domain-rules](domain-rules.md)), allows narrow `_acme-challenge.*` suffixes, rejects `*.` wildcard prefixes, and detects duplicates after normalization. Dismissal (Escape, backdrop, Close, Cancel) is blocked while a save request is in flight so a newly created key response cannot be lost.
- **Rotate key & Delete:** Both actions use inline `AlertDialog` confirmations.
- **One-time Access Key Reveal dialog:** Opens after access point creation or key rotation. The plaintext key lives only in store memory and is cleared on dialog close, sign-out, or session expiry. The dialog is non-dismissible via Escape or backdrop (`dismissible={false}`), provides copy buttons for the endpoint, username, Access Key, and configuration snippets, and displays an info notice when `provides` is empty. When at least one suffix is present, tabbed client snippets are shown for **Lego** (default HTTPREQ mode), **acme.sh** (`dns_acmeproxy`), **Caddy** (`caddy-dns/acmeproxy`), **Certbot** (`certbot-httpreq` with per-access-point `/etc/letsencrypt/httpreq-<id>.ini`), **cert-manager.io** (`cert-manager-webhook-httpreq` with `Authorization: Basic` Secret), and generic **HTTPREQ** (`curl` examples for `/present` and `/cleanup`).

## Agent-readiness (`@ui-sdk/core`)

- `web/src/main.ts` registers the `@ui-sdk/svelte/agent` browser bridge (`connectAgent()`).
- Sensitive credential regions (the Access Key and client configuration snippets inside the key reveal dialog) are marked `data-agent-hidden` so browser agents cannot read plaintext keys.
- Destructive or irreversible actions — deleting a zone provider, deleting an access point, rotating an Access Key, and closing/discarding the one-time key reveal dialog — are marked `data-agent-confirm` and refused by `connectAgent()` (`allow: (step) => !step.confirm`), requiring human confirmation.
