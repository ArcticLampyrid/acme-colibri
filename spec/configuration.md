# Configuration

[Index](README.md) · Related: [admin-auth](admin-auth.md), [security](security.md), [architecture](architecture.md)

Both deployments ([architecture](architecture.md)) read the same application variables (`AppEnvVars`, below).

- **Cloudflare Worker:** vars and secrets are set via the Cloudflare dashboard. For local development, use `.dev.vars` (see `.dev.vars.example`). D1 binding is `DB`; static assets binding is `ASSETS`.
- **Docker:** all values are plain environment variables (e.g. `env_file: .env` in `compose.yaml`; `.dev.vars.example` is a valid template). `pnpm start:docker` reads `.env` when present.

`.dev.vars.example` fails closed: `SECRET_KEY` is empty and no admin password is set, so a copy without edits does not run with publicly known credentials.

> Why not use `wrangler.toml`? Deployment-specific details—secret or not—don't belong in source control. While not officially recommended, keeping them separate remains a best practice.

> Do not store database id in `wrangler.toml` to avoid commiting deployment-specific details. Without ID, `wrangler` will find the database by name.

## Application variables

| Name | Kind | Required | Description |
| --- | --- | --- | --- |
| `SECRET_KEY` | secret | always | Random string, ≥ 32 chars. Root of all derived keys ([security](security.md)). Changing it invalidates sessions **and makes stored zone provider tokens undecryptable**. |
| `ADMIN_PASSWORD` | secret | passcode mode | Admin password in cleartext (set with `wrangler secret put`). |
| `OIDC_ISSUER` | var | OIDC mode | Issuer URL (https, or `http://localhost…`). Setting it **selects OIDC mode**. |
| `OIDC_CLIENT_ID` | var | OIDC mode | |
| `OIDC_CLIENT_SECRET` | secret | OIDC mode | |
| `OIDC_SCOPES` | var | no | Default `openid email profile` (add the scope your IdP needs for groups). |
| `OIDC_REDIRECT_URI` | var | no | Default `<request origin>/api/auth/oidc/callback` (Docker: the origin from `X-Forwarded-*`, see [architecture](architecture.md#cross-cutting-behavior)). |
| `OIDC_ALLOWED_EMAILS` | var | no | Comma-separated, case-insensitive. |
| `OIDC_ALLOWED_GROUPS` | var | no | Comma-separated, case-sensitive. |
| `OIDC_GROUPS_CLAIM` | var | no | Default `groups`. Exact claim name first, otherwise dotted path (e.g. `realm_access.roles`). Value may be an array or a string. |
| `SESSION_TTL_SECONDS` | var | no | Default 28800 (8 h); range 60 – 2 592 000. |

Mode selection (derived from env in `src/config.ts`): `OIDC_ISSUER` set → OIDC; else `ADMIN_PASSWORD` set → passcode; else the admin interface is **disabled** (admin API `503`, the UI shows a notice) while the ACME proxy keeps working. Only one mode is active at a time.

## Docker runtime variables

Read only by `src/entries/docker.ts` and validated at startup together with the application variables; any error stops the process.

| Name | Default | Description |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Listen address. |
| `PORT` | `3000` | Listen port (1 – 65535). `compose.yaml` publishes the same port on the host. |
| `DB_PATH` | `./data/acme-colibri.db` (image: `/data/acme-colibri.db`) | SQLite file; parent directories are created. |
| `STATIC_DIR` | `./web/dist` (image: `/app/web/dist`) | Built admin UI; must contain `index.html`. |
| `MIGRATIONS_DIR` | `./migrations` (image: `/app/migrations`) | Applied at startup ([data-model](data-model.md)). |
