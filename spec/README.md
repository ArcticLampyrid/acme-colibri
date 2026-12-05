# acme-colibri specification

Reference description of the implemented behavior. Keep it in sync with the code (see [AGENTS.md](../AGENTS.md)).

| Document | Contents |
| --- | --- |
| [architecture.md](architecture.md) | Deployments (Cloudflare Worker, Docker), ports and adapters, request routing, code layout, build, testing |
| [configuration.md](configuration.md) | Application variables, secrets, bindings, Docker runtime variables |
| [data-model.md](data-model.md) | Zone Provider, Access Point, SQLite schema (D1 / libSQL), migrations, id rules |
| [acmeproxy-protocol.md](acmeproxy-protocol.md) | `/present`, `/cleanup`, accepted request bodies, status codes |
| [domain-rules.md](domain-rules.md) | FQDN normalization, suffix matching, operation scope |
| [dns-providers.md](dns-providers.md) | Provider abstraction, field metadata, shared helpers, provider list (details in `providers/<type>.md`) |
| [admin-auth.md](admin-auth.md) | OIDC mode, passcode mode, sessions, CSRF |
| [admin-api.md](admin-api.md) | Admin REST API |
| [admin-ui.md](admin-ui.md) | Svelte admin frontend |
| [security.md](security.md) | Credential handling and the no-audit constraint |
