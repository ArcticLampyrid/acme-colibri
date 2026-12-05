# Security

[Index](README.md) · Related: [data-model](data-model.md), [admin-auth](admin-auth.md), [acmeproxy-protocol](acmeproxy-protocol.md), [configuration](configuration.md), [dns-providers](dns-providers.md), [domain-rules](domain-rules.md), [admin-api](admin-api.md), [architecture](architecture.md)

## Access Keys

Generated server-side as 32 random bytes (base64url, 256 bit) and stored only as SHA-256 hex in the database. No API response ever contains an Access Key hash; only Access Point creation and key rotation return a plaintext Access Key (once), and neither keys nor hashes are ever logged. Verification hashes the presented key and compares in constant time (`timingSafeEqual`), including for unknown Access IDs. SHA-256 (no slow KDF) is appropriate because the keys are high-entropy.

## Zone provider secrets

Secret fields are serialized to JSON and encrypted with AES-256-GCM before storage: envelope `v1.<iv>.<ciphertext>` (base64url, random 96-bit IV). The key is derived from `SECRET_KEY` with HKDF-SHA-256 (purpose-specific `info`; separate keys for zone secrets, sessions and OIDC state). The additional authenticated data is `zone-provider:<id>`, so a ciphertext cannot be moved to another row. Secrets are decrypted only when serving a proxy request or merging a `PATCH`; they are never returned by any API or logged. Upstream OAuth access tokens are cached only in process (isolate) memory (never in the database), keyed by a SHA-256 digest of the credential identity, so different credentials never share a token. Rotating `SECRET_KEY` requires re-entering all provider tokens. Changing `SECRET_KEY` derivation or the ciphertext format requires a new versioned envelope prefix (beyond `v1.`) and a migration path for existing ciphertexts.

## Other measures

- **Admin configuration is trusted.** Only authenticated admins set provider fields, and self-hosted or proxied upstreams legitimately resolve to private, internal or special addresses. Provider URLs, regions and identifiers are therefore not checked against address or host lists, and there is no SSRF filtering. Field validation exists for correctness: values must form a well-formed request.
- Strict input validation: names ([domain-rules](domain-rules.md)), TXT values, body size, zod on every admin body. Request bodies are limited at ingress: by Cloudflare on the Worker (plan-dependent, 100 MB on Free and Pro), and to 50 MiB by the Docker listener (declared `Content-Length` or streamed bytes, without buffering; `413 {"error":"request body too large"}`, see [architecture](architecture.md#cross-cutting-behavior)). Provider fields with `format: https_base_url` must be `https:` (credentials are sent there) and carry no userinfo, query or fragment (a password in a public config field would be shown in plain text); no field value may be `.` or `..`, which would be resolved in upstream URL paths.
- Upstream errors are mapped to a short message (`502`): provider name plus the error detail that the provider reads from the upstream response, on one line and cut to 200 characters ([dns-providers](dns-providers.md#shared-helpers-srcprovidersshared)). The error text of the upstream is trusted: it is not searched for credential values, and the application itself never puts a credential into a message. Upstream response bodies are validated with zod before use. Upstream requests never follow redirects, so credentials are sent only to the configured host. Unexpected errors give a generic `500`.
- CSRF protection and cookie flags: see [admin-auth](admin-auth.md). OIDC ID tokens are accepted only with asymmetric signatures.
- `Cache-Control: no-store` on all application responses except `/health` and static assets.

## No audit logging

By requirement there is **no audit feature**: do not add audit tables, request/operation logging, or audit-style `console.log`. Only `console.error` diagnostics for failures (OIDC failure reasons, unexpected exceptions, invalid configuration) are permitted, and they must never include secrets, tokens, keys, key hashes, or passcodes. A failed Drizzle query (`DrizzleQueryError`) embeds its bound parameters in its message and stack, so only its SQL text and the driver error are logged. The Docker server logs only startup and shutdown lines.

This covers the application's own output. On the Worker, the platform's invocation logs (`[observability.logs]` in `wrangler.toml`) record each request's metadata in Cloudflare Workers Logs, outside the application.
