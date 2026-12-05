# DNS providers

[Index](README.md) · Related: [data-model](data-model.md), [acmeproxy-protocol](acmeproxy-protocol.md), [security](security.md), [admin-api](admin-api.md), [admin-ui](admin-ui.md), [domain-rules](domain-rules.md), [architecture](architecture.md)

## Abstraction (`src/providers/`)

A `ProviderDefinition` has `type`, `label`, `fields` and `create(values) → DnsProvider`, where `DnsProvider` offers `addTxtRecord(fqdn, value)` and `removeTxtRecord(fqdn, value)` (both idempotent). `values` merges the stored config and decrypted secrets; unset optional fields are absent. `create` does no I/O and does not throw: providers parse values (e.g. a JSON key) lazily inside the operations. Providers throw `ProviderError` for upstream failures (→ `502`); its message is returned to the ACME client.

Every provider is declared with `defineProvider({type, label, fields, create(config)})` (`src/providers/define.ts`), which returns a plain `ProviderDefinition`. `config` is `ProviderConfig<typeof fields>` — a required field is a `string`, an `optional: true` field is `string | undefined`, and an undeclared name is a compile error. The cast happens once, at the boundary, because `fieldSchemas` validated `values` from the same `fields`.

`fields` is the single source of truth: the admin API derives its strict zod validation from it (non-secret fields → stored `config`, secret fields → encrypted `secrets`), `GET /api/admin/provider-types` exposes it, and the UI renders its form from it. The registry (`src/providers/index.ts`) lists definitions sorted by `label` (English, case-insensitive).

## Fields

| Property | Meaning |
| --- | --- |
| `name` | Key in `config` / `secrets`. Unique across both halves of one provider (they are merged for `create`). |
| `label` | English form label. |
| `secret` | Encrypted at rest, never returned by the API. |
| `optional?` | May be absent. A `PATCH` can clear it with `null`. Not used on secret fields: in the UI a blank secret means "keep the current value", so it could not be cleared. |
| `multiline?` | Keeps newlines (PEM keys, JSON documents); up to 16384 characters. Other fields are single-line, up to 2048 characters. |
| `format?` | `domain`: normalized with `normalizeFqdn` ([domain-rules](domain-rules.md)) before storage. `https_base_url`: an absolute `https:` base URL without credentials, query or fragment, so providers can append API paths. |
| `hint?` | English help text, e.g. the default used for a blank optional field. |

Validation: every value is a string, trimmed, non-empty, within the length limit, and not `.` or `..` (values are used as URL path segments, where those would be resolved). On create, all non-optional fields are required and no other keys are allowed. On `PATCH`, any subset is allowed; omitted fields keep their stored value, and `null` removes an optional field (`null` for a required field → `400`).

**Compatibility:** `type` and field `name`s are stored in the database, so they never change. A field added to an existing provider must be `optional`, because existing rows do not have it. A removed provider type leaves its rows in place; the UI shows them as unknown and blocks editing ([admin-ui](admin-ui.md)).

## Shared helpers (`src/providers/shared/`)

Providers use these helpers instead of their own fetch, timeout, or TXT parsing code:

- `http.ts` — `upstream(name, errorSchema)` is native `fetch` for one upstream API. It returns `json(schema, input, init?)` and `send(input, init?)`, which take the arguments of `fetch`:
  - **Requests:** each request times out after 10 s and uses `redirect: "manual"`, so credentials go only to the given URL; a 3xx is an error. A request asks for JSON (`Accept`) and a string body is sent as JSON (`Content-Type`), unless its headers say otherwise. Queries are written into the URL with `URLSearchParams`.
  - **Responses:** `json` returns the 2xx body validated by the zod `schema`. This is the one boundary where an upstream body becomes a typed value: schemas name only the fields the provider reads (other fields are dropped), and providers never cast or check a body again. `send` returns the 2xx text: XML, or the response to a mutation that nobody reads (it may be empty).
  - **Errors:** a network failure or timeout throws `ProviderError("<name> API request failed" | "… timed out")`. A non-2xx response throws `UpstreamError` (a `ProviderError` with `status` and `body`: the JSON value, or the text when the body is not JSON) with the message `<name> API error: <detail>`. `errorSchema` is the zod schema that reads `detail` from an error body, e.g. `z.object({ message: z.string() }).transform((body) => body.message)`; several parts are joined with `: `, list items with `; `. A body it does not match (empty, an HTML error page, another shape) gives `HTTP <status>`. Whitespace in `detail` is collapsed and it is cut to 200 characters. The error text of the upstream is trusted: it is passed on without a search for credential values ([security](security.md#other-measures)).
  - **Errors in a 2xx body:** a 2xx body that does not match `schema` is an `UpstreamError` when `errorSchema` reads a message from it — the API reports the failure in the body, so the schema of such an API requires its success marker (Cloudflare `success: true`, Porkbun `status: "SUCCESS"`, Technitium `status: "ok"`) or rejects its failure marker (Tencent Cloud `Response.Error`, Vercel `error`, a failed Lightsail operation or Hetzner action). Otherwise it is `ProviderError("<name> API returned an invalid response")`.
  - **Classification:** `notFound`, for `.catch`, turns a `404` into `undefined` (the resource does not exist). `isRejection` is true when the upstream refused the request: a `4xx` other than `429`, or an error in a 2xx body.
- `records.ts` — `quoteTxt` / `unquoteTxt` (presentation format: escapes, multiple character-strings); `relativeName(fqdn, zone, apex = "@")`; `ownerMatches(name, fqdn, zone)` for owner names read back from an API (absolute, relative, or `""` / `@` at the apex); `sameTxt(stored, value)` for APIs that store values literally but may return them quoted.
- `paginate.ts` — `paginate(first, fetchPage)` collects a cursor-based listing (page number, offset, opaque token or link); `fetchPage` returns `{items, next}`. More than 20 pages (`MAX_PAGES`) is a `ProviderError`, never a silent truncation, because a missed record would turn a cleanup into a no-op or a present into a duplicate.
- `rrset.ts` — set algebra for APIs that store a name's TXT values as one set written as a whole. `adding` / `removing` are pure: from the set as read they compute a `Transition` — `noop`, `create(values)`, `replace(set, values)` or `delete(set)` — keeping sibling values in their stored form; a `TxtCodec` maps a value to its stored form and back (`presentationFormat` = `quoteTxt` / `unquoteTxt`). `rrsetProvider({codec, read, values, write, isConflict?})` turns a store into a `DnsProvider`: read, compute, and let `write` interpret the transition; when `isConflict` recognizes a lost conditional write, it re-reads and recomputes (at most 3 attempts).
- `signing.ts` — Web Crypto signing primitives: `sha256Hex`, `hmacSha256(Hex)`, RFC 3986 `uriEncode`, `canonicalQuery` / `canonicalUrl` (sorted, RFC 3986-encoded), `canonicalHeaders` (lowercased, trimmed, sorted), the `isoSeconds` / `basicDateTime` timestamps, and `signSigV4` (AWS `AWS4-HMAC-SHA256`, shared by Route 53 and Lightsail; signs `host`, `x-amz-date` and every given header). A vendor scheme used by one provider lives in that provider ([alidns](providers/alidns.md), [tencentcloud](providers/tencentcloud.md), [huaweicloud](providers/huaweicloud.md)). Every signer follows one contract: it takes `{method, url, headers, body, now?}` with the credentials and returns `{url, headers}` to send, where `url` carries the canonical query so the sent query is the signed one; put all query parameters into `url` before signing and send the returned `url` unchanged. Temporary STS session tokens are not supported. Each signer is tested against vectors produced by the vendor's official SDK (SigV4 in `test/providers/signing.test.ts`, the others with their provider).
- `oauth.ts` — `TokenProvider`s. `cachedTokenProvider({name, identity, fetchToken})` caches the tokens of any grant per isolate under the SHA-256 of the full credential identity (endpoint, client, scope, secret) until 60 s before `expires_in`; a response without `expires_in` is not cached. `createClientCredentialsTokenProvider({name, tokenUrl, clientId, clientSecret, scope})` is the OAuth 2.0 `client_credentials` grant on top of it (Azure, OVHcloud); the Google service-account grant lives in [gcloud](providers/gcloud.md). A token endpoint error is reported as `<name> API error: <error>: <error_description>`.

## Concurrency

Present and cleanup are idempotent and preserve sibling TXT values at the same name (for example the two challenges of a wildcard and an apex certificate). How concurrent writes to one name behave depends on the upstream API:

- **Per-value operations** (record IDs, PowerDNS `EXTEND`/`PRUNE`, Hetzner `add_records`/`remove_records`, Gandi verification and value `PATCH`, Scaleway add/delete) never touch other values.
- **Conditional set replacement** (Azure `If-Match`, Route 53 exact `DELETE` + `CREATE`, Google Cloud DNS exact deletion + addition) fails instead of overwriting a concurrent change. Azure declares the `412` as `isConflict`, so `rrsetProvider` re-reads and retries up to 3 times; Route 53 and Google Cloud DNS report the conflict as an upstream error (`502`); a later attempt re-reads the set.
- **Unconditional set replacement** (deSEC, Huawei Cloud) can lose a value when two writes to the same name overlap. Prefer an ACME client that presents challenges one after another, or a dedicated challenge zone.

## Failure handling: fail fast, no retries

Providers never retry a failed upstream call. A service failure (`5xx`), rate limit (`429`), timeout or network error fails the operation at once (`502`); the ACME client retries `/present` and `/cleanup`, and because both operations are idempotent and start by reading the current state, a client retry is always safe. This keeps retry policy in one place — the client — instead of 27 providers multiplying timeouts and request budgets.

Two narrowly defined cases are not retries of a failed call:

- **Optimistic-concurrency conflicts** may re-read and recompute, bounded to 3 attempts. Only `rrsetProvider` does this, and only for errors its store declares with `isConflict` — a conditional write that lost to a concurrent change, such as Azure's `412 Precondition Failed`. A conflict is not a failure of the service: the write was refused because the set it was computed from is stale.
- **An explicit duplicate refusal** of a create may be confirmed by one read: when the API refuses the request itself (`isRejection` — a `4xx` other than `429`, or an error in a 2xx body; GoDaddy, Vercel and IONOS use their documented `409`), the operation succeeds only if the read shows the value. Cloudflare and Alibaba Cloud recognize their duplicate error codes directly. A service failure on create is never followed by a read.

Polling an accepted asynchronous operation until it finishes (Hetzner actions) is part of that one operation, not a retry; its failure status fails the operation.

**Adding a provider:** declare it with `defineProvider` in `src/providers/<type>.ts` (an `rrsetProvider` when the API replaces whole sets), using the shared helpers — one `upstream` client, and a zod schema for every response it reads — add tests in `test/providers/<type>.test.ts` (stub upstream calls with `stubFetch` + `routes` from `test/helpers.ts`; `test/providers/registry.test.ts` checks every registered definition against the rules above), document it in `providers/<type>.md` (linked back to this file), then add the registry entry in `src/providers/index.ts` and a row to the table below. No schema change is needed. Use the provider code of [go-acme/lego](https://github.com/go-acme/lego) as `type` when porting.

## Providers

| Type | Label | Document |
| --- | --- | --- |
| `linode` | Akamai Cloud / Linode DNS | [providers/linode.md](providers/linode.md) |
| `alidns` | Alibaba Cloud DNS | [providers/alidns.md](providers/alidns.md) |
| `lightsail` | Amazon Lightsail DNS | [providers/lightsail.md](providers/lightsail.md) |
| `route53` | Amazon Route 53 | [providers/route53.md](providers/route53.md) |
| `bunny` | bunny.net DNS | [providers/bunny.md](providers/bunny.md) |
| `cloudflare` | Cloudflare | [providers/cloudflare.md](providers/cloudflare.md) |
| `desec` | deSEC | [providers/desec.md](providers/desec.md) |
| `digitalocean` | DigitalOcean | [providers/digitalocean.md](providers/digitalocean.md) |
| `dnsimple` | DNSimple | [providers/dnsimple.md](providers/dnsimple.md) |
| `domeneshop` | Domeneshop | [providers/domeneshop.md](providers/domeneshop.md) |
| `gandiv5` | Gandi LiveDNS | [providers/gandiv5.md](providers/gandiv5.md) |
| `godaddyv3` | GoDaddy Domains v3 | [providers/godaddyv3.md](providers/godaddyv3.md) |
| `gcloud` | Google Cloud DNS | [providers/gcloud.md](providers/gcloud.md) |
| `hetzner` | Hetzner Cloud DNS | [providers/hetzner.md](providers/hetzner.md) |
| `huaweicloud` | Huawei Cloud DNS | [providers/huaweicloud.md](providers/huaweicloud.md) |
| `ionos` | IONOS Hosting DNS | [providers/ionos.md](providers/ionos.md) |
| `luadns` | LuaDNS | [providers/luadns.md](providers/luadns.md) |
| `azuredns` | Microsoft Azure Public DNS | [providers/azuredns.md](providers/azuredns.md) |
| `netlify` | Netlify DNS | [providers/netlify.md](providers/netlify.md) |
| `ovh` | OVHcloud DNS | [providers/ovh.md](providers/ovh.md) |
| `porkbun` | Porkbun | [providers/porkbun.md](providers/porkbun.md) |
| `pdns` | PowerDNS Authoritative | [providers/pdns.md](providers/pdns.md) |
| `scaleway` | Scaleway DNS | [providers/scaleway.md](providers/scaleway.md) |
| `technitium` | Technitium DNS Server | [providers/technitium.md](providers/technitium.md) |
| `tencentcloud` | Tencent Cloud DNSPod | [providers/tencentcloud.md](providers/tencentcloud.md) |
| `vercel` | Vercel DNS | [providers/vercel.md](providers/vercel.md) |
| `vultr` | Vultr | [providers/vultr.md](providers/vultr.md) |
