<div align="center">
  <img src="./docs/assets/hero-banner.svg" alt="acme-colibri — Scoped ACME DNS-01 Proxy" width="100%" />

  <p>
    <strong>Issue ACME DNS-01 certificates across many DNS providers without putting root DNS API keys on your servers.</strong><br />
    Self-host globally on <strong>Cloudflare Workers + D1</strong> or anywhere with <strong>Docker + SQLite</strong>.
  </p>

  <p>
    <a href="#quick-start"><img src="https://img.shields.io/badge/WORKERS_%2B_D1-0f62fe?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers + D1" /></a>
    <a href="#quick-start"><img src="https://img.shields.io/badge/DOCKER_%2B_SQLITE-161616?style=flat-square&logo=docker&logoColor=white" alt="Docker + SQLite" /></a>
    <a href="#supported-dns-providers"><img src="https://img.shields.io/badge/DNS-MULTI--PROVIDER-393939?style=flat-square" alt="Multi-Provider DNS" /></a>
    <a href="https://go-acme.github.io/lego/dns/httpreq/"><img src="https://img.shields.io/badge/PROTOCOL-ACMEPROXY_%2F_HTTPREQ-393939?style=flat-square" alt="acmeproxy / httpreq protocol" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-161616?style=flat-square" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#how-it-works">How It Works</a> ·
    <a href="#why-acme-colibri">Why acme-colibri</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#first-certificate-in-3-steps">First Certificate</a> ·
    <a href="#supported-dns-providers">DNS Providers</a> ·
    <a href="#development--specifications">Development</a>
  </p>
</div>

---

## How It Works

**acme-colibri** implements the standard [`acmeproxy` / Lego `httpreq`](https://go-acme.github.io/lego/dns/httpreq/) protocol (`POST /present` and `POST /cleanup`). Instead of distributing full-privilege DNS credentials to every machine, each host receives a scoped **Access ID + Access Key** limited to specific domain suffixes.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#f4f4f4', 'primaryTextColor': '#161616', 'primaryBorderColor': '#161616', 'lineColor': '#0f62fe', 'secondaryColor': '#e0e0e0', 'tertiaryColor': '#ffffff', 'fontFamily': 'IBM Plex Sans, sans-serif' }}}%%
flowchart LR
    subgraph Hosts["ACME Clients on Your Servers"]
        C["Lego · Caddy · Certbot<br/>acme.sh · cert-manager"]
    end

    subgraph Colibri["acme-colibri (Workers + D1 or Docker + SQLite)"]
        API["POST /present & /cleanup<br/>HTTP Basic (Access ID + Key)"]
        Vault["AES-256-GCM Encrypted<br/>Zone Provider Credentials"]
        UI["Svelte Admin UI<br/>OIDC or Passcode Auth"]
    end

    subgraph Upstream["Upstream DNS Providers"]
        DNS["Cloudflare · Route 53 · Aliyun<br/>DNSPod · GCloud · Hetzner · ..."]
    end

    C -- "Scoped Domain Request<br/>(_acme-challenge.example.com)" --> API
    API --> Vault
    Vault -- "TXT Record Only" --> DNS

    style Colibri fill:#f4f4f4,stroke:#0f62fe,stroke-width:2px
    style Hosts fill:#ffffff,stroke:#8d8d8d,stroke-width:1px
    style Upstream fill:#ffffff,stroke:#8d8d8d,stroke-width:1px
```

## Why acme-colibri

| | |
| :--- | :--- |
| **Blast-Radius Isolation**<br />Replace root DNS tokens on your servers with per-host Access Points restricted to domain suffixes (`example.com` covers the domain and all its subdomains) and to `_acme-challenge` TXT records. | **Zero-Trust Credentials**<br />Upstream DNS secrets are encrypted at rest with **AES-256-GCM** (`SECRET_KEY`). Client Access Keys are shown once and stored as **SHA-256** hashes. |
| **Dual Runtime, One Core**<br />Deploy serverless on **Cloudflare Workers + D1** or self-host in a single **Docker + SQLite** container from the exact same codebase and schema. | **Built-in Admin UI**<br />Manage Zone Providers, domain suffixes, key rotation, and ready-to-copy ACME client snippets in a multi-language UI secured by **OIDC** or **Passcode**. |

<div align="center">
  <img src="./docs/assets/admin-ui-showcase.png" alt="acme-colibri Admin UI in Carbon Light and Dark themes: Access Points dashboard and one-time Access Key dialog with multi-client snippets" width="100%" />
  <p><em>Admin UI (auto Light &amp; Dark Carbon themes) — manage scoped Access Points and generate one-time Access Keys with copyable snippets for every major ACME client.</em></p>
</div>

---

## Quick Start

| Target | Stack | Best For |
| :--- | :--- | :--- |
| **Option A: Docker Standalone** | Node.js + local SQLite (`/data`) | VPS, homelabs, private networks, and single-command self-hosting |
| **Option B: Cloudflare Workers** | Workers + D1 serverless SQL | Zero-maintenance global edge deployment with high availability |

<details open>
<summary><strong>Option A: Docker (Standalone Self-Hosting)</strong></summary>

<br />

**1. Create your `.env` file**
```bash
cp .dev.vars.example .env
```

**2. Set `SECRET_KEY` and an admin sign-in method (`ADMIN_PASSWORD` or `OIDC_*`)**
```dotenv
# Generate with: openssl rand -base64 48
SECRET_KEY=replace-with-a-long-random-secret
ADMIN_PASSWORD=replace-with-a-strong-passcode
```

**3. Start the container**
```bash
docker compose up -d --build
```

> [!NOTE]
> - Listens on `http://localhost:3000` by default (override host port via `PORT=8080 docker compose up -d`; health check at `GET /health`).
> - SQLite data is persisted and auto-migrated in the `data` Docker volume (`/data/acme-colibri.db`).
> - `.dev.vars.example` fails closed (`SECRET_KEY` is empty, so startup fails until configured).
> - Behind a reverse proxy, `X-Forwarded-Proto` and `X-Forwarded-Host` are recognized automatically for OIDC callbacks and HTTPS cookies.

</details>

<details open>
<summary><strong>Option B: Cloudflare Workers (Recommended for Production)</strong></summary>

<br />

**1. Install dependencies & create the D1 database**
```bash
pnpm install
pnpm wrangler d1 create acme-colibri
```
Then apply migrations (`wrangler` resolves the database by name, so you do not need to commit `database_id` to `wrangler.toml`):
```bash
pnpm run db:migrate:remote
```

**2. Store the master encryption key**
```bash
# Generate with: openssl rand -base64 48
pnpm wrangler secret put SECRET_KEY
```

**3. Configure Admin Sign-in** (set `ADMIN_PASSWORD` or `OIDC_*` — see details below)
```bash
pnpm wrangler secret put ADMIN_PASSWORD
```

**4. Deploy the Worker**
```bash
pnpm run deploy
```

**5. Attach a Custom Domain or Route**

`wrangler.toml` sets `workers_dev = false` by default so your proxy is not exposed on `*.workers.dev`. Attach a **Custom Domain** or **Route** in the Cloudflare Dashboard (or set `workers_dev = true` if you want a `*.workers.dev` URL).

</details>

<details>
<summary><strong>Configure Admin Sign-in (OIDC or Passcode)</strong></summary>

<br />

Only one mode is active at a time (`OIDC_ISSUER` takes precedence over `ADMIN_PASSWORD`). If neither is set, the Admin UI is disabled while the ACME proxy keeps serving:

- **OIDC (Single Sign-On)**: Set `OIDC_ISSUER` and `OIDC_CLIENT_ID` in `.env` (Docker) or the Cloudflare dashboard (Workers), and set `OIDC_CLIENT_SECRET` as a secret. Restrict admins with the comma-separated `OIDC_ALLOWED_EMAILS` / `OIDC_ALLOWED_GROUPS`; with neither set, *every* user your identity provider authenticates is an admin. Register `https://<your-host>/api/auth/oidc/callback` as the Redirect URI with your identity provider.
- **Passcode (`ADMIN_PASSWORD`)**: Set `ADMIN_PASSWORD` as a secret. Verification is a constant-time comparison without a slow password hash (it must fit the Workers free-plan 10 ms CPU limit), so use a long random password and rate-limit `/api/auth/login` at Cloudflare or your reverse proxy.

See [`spec/configuration.md`](spec/configuration.md) for the full variable reference.

</details>

---

## First Certificate in 3 Steps

<p align="center">
  <img src="./docs/assets/clients-poster.svg" alt="Connect Lego, Caddy, Certbot, acme.sh, and cert-manager via acme-colibri" width="100%" />
</p>

1. **Add a Zone Provider**: Open `https://<your-host>`, go to **Zone Providers**, choose your DNS provider, and save its API credentials.
2. **Create an Access Point**: Go to **Access Points**, map each allowed domain suffix to a Zone Provider (`example.com` covers `example.com`, `*.example.com`, and deeper subdomains), and copy the `Access ID` + one-time `Access Key`.
3. **Run Your ACME Client**: Point any `httpreq` / `acmeproxy`-compatible client at your instance:

```bash
HTTPREQ_ENDPOINT="https://acme-auth.example.com" \
HTTPREQ_USERNAME='<access id>' \
HTTPREQ_PASSWORD='<access key>' \
lego --email you@example.com \
  --dns httpreq \
  -d "example.com" \
  -d "*.example.com" \
  run
```

> [!TIP]
> When you create or rotate an Access Point in the Admin UI, the modal automatically generates ready-to-copy configuration snippets for **Lego**, **Caddy**, **Certbot**, **`acme.sh`**, and **cert-manager.io**.

---

## Supported DNS Providers

<details>
<summary><strong>View all supported upstream DNS providers &amp; identifiers</strong></summary>

<br />

| Provider (`type`) | Provider (`type`) | Provider (`type`) |
| :--- | :--- | :--- |
| Akamai Cloud / Linode (`linode`) | Domeneshop (`domeneshop`) | Netlify DNS (`netlify`) |
| Alibaba Cloud DNS (`alidns`) | Gandi LiveDNS (`gandiv5`) | OVHcloud DNS (`ovh`) |
| Amazon Lightsail DNS (`lightsail`) | GoDaddy Domains v3 (`godaddyv3`) | Porkbun (`porkbun`) |
| Amazon Route 53 (`route53`) | Google Cloud DNS (`gcloud`) | PowerDNS Authoritative (`pdns`) |
| bunny.net DNS (`bunny`) | Hetzner Cloud DNS (`hetzner`) | Scaleway DNS (`scaleway`) |
| Cloudflare (`cloudflare`) | Huawei Cloud DNS (`huaweicloud`) | Technitium DNS Server (`technitium`) |
| deSEC (`desec`) | IONOS Hosting DNS (`ionos`) | Tencent Cloud DNSPod (`tencentcloud`) |
| DigitalOcean (`digitalocean`) | LuaDNS (`luadns`) | Vercel DNS (`vercel`) |
| DNSimple (`dnsimple`) | Microsoft Azure Public DNS (`azuredns`) | Vultr (`vultr`) |

See [`spec/dns-providers.md`](spec/dns-providers.md) for provider-specific credential fields and upstream details.

</details>

---

## Development & Specifications

<details>
<summary><strong>Local development commands &amp; architecture specs</strong></summary>

<br />

```bash
pnpm install
cp .dev.vars.example .dev.vars   # Set SECRET_KEY and ADMIN_PASSWORD (or OIDC_*)
pnpm run db:migrate:local
pnpm run dev
```

| Command | Description |
| :--- | :--- |
| `pnpm run dev` | Build the UI and start the local Worker dev server (`wrangler dev`) |
| `pnpm test` | Run the Worker & core test suite |
| `pnpm test:docker` | Run the Docker / Node.js + SQLite runtime test suite |
| `pnpm test:web` | Run the Svelte UI & `@ui-sdk/core` agent test suite |
| `pnpm run typecheck` | Run TypeScript and Svelte type checks across the project |

Architecture, protocol behavior, and contributor guidelines are documented in [`spec/README.md`](spec/README.md) and [`AGENTS.md`](AGENTS.md).

</details>

---

## License

[MIT](LICENSE)
