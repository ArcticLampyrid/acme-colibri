## Spec Maintenance Criteria
1. All features currently implemented should be described in `/spec/*`.
2. Divide the spec into many small files if it is too long. Use bidirectional links to connect them.
3. The ideal spec are one that accurately reflects the current state of the module, is easy to read, and serves as a reliable reference for reproducing the behavior.
4. When working, please keep spec up-to-date. I.e., if you add a new feature, please update the spec accordingly. If you remove a feature, please remove it from the spec.
5. When editing spec, please make your changes integrated in the original text, rather than appending new text at the end. You should keep it as it exists on the beginning of this document.
6. Keep the document clean and easy to read, but do not hesitate to add necessary details to clarify the design. Record all important business logic in spec.
7. Make less but more accurate changes. Avoid making trivial changes that do not add value.

## Programming Style
- Taste matters. Form over expedience; philosophy first, engineering second.
- Do not write code that merely runs. Write code grounded in programming philosophy, type theory, and orthogonal primitives following MIT Axiomatic Design.
- Write code that is easy to read and understand.
- Use PNPM for package management, and PNPX for running packages.
- Prefer TypeScript than JavaScript.
- Avoid `try`/`catch` where possible
- Avoid using the `any` type
- Prefer pipeline style over imperative style when possible.
- Pay attention to data flow and state management.
- Prefer immutable data structures when possible.
- Follow SSOT (Single Source of Truth) principle. Avoid duplicating large data and logic across the codebase.
- Validate unknown values once at the boundary that owns them. Pass typed values inward instead of repeating `typeof value === "object"` and property-existence checks. Do not defensively revalidate values already guaranteed by a schema, constructor, or internal type.
- Before adding complexity for a speculative or vanishingly unlikely race or security edge case, explain the concrete failure mode, likelihood, and complexity cost to the user and get their buy-in. Do not silently expand scope for theoretical robustness.
- Write modular code. Break down large functions into smaller, reusable functions. But avoid creating too many small functions that make the code hard to follow.
- Do not extract single-use helpers preemptively. Inline the logic at the call site unless the helper is reused, hides a genuinely complex boundary, or has a clear independent name that improves the caller.
- Keep related data and functions together. Prefer to use AoS (Array of Structures) over SoA (Structure of Arrays) when it improves code clarity.
- Keep performance in mind, but do not sacrifice code readability for minor performance gains.
- Never create functions for too short code.
- Use Fail-fast principle. Don't hesitate to throw exceptions. Don't fill two many default values.
- Use DDD (Domain-Driven Design) principles.
- Move fast and break things. Don't be afraid of regression, it will be carefully tested before release.
- Adopt reusable primitives if possible.

## Testing
- Avoid mocks as much as possible, you shouldn't be using globalThis.\* at all unless it's the only option.
- Test actual implementation, do not duplicate logic into tests.
- Write as few tests as possible. Write precise prompts if and only if explicit constraints exist.

## Documentation Boundaries
- Keep README.md as a high-level, user-facing overview without low-level technical specifics or excessive detail.
- Defer technical internals to in-code comments or a separate design document rather than including them in README.md.

## Commit Guidelines
- Use stacked commits for large changes. Each commit should represent a single logical change.
- Follow conventional commit style for commit messages.
- Rebase and squash commits when necessary to keep the commit history clean and meaningful.
- Focus on key context, omitting common knowledge and obvious technical details.

## Code of Conduct
- Keep language concise and unambiguous, following ASD-STE100 principles for clear documentation and comments.

## UI/UX
- Prefer to use right angles, flat design, and no gradients. Use circles for necessary elements only, eg. process indicators.
- Use Carbon Design System for design guidelines.
- Prefer to use inline dialogs instead of system dialogs (eg. `alert`)
- Use responsive design principles to ensure the application works well on different screen sizes and devices.
- Handle multiple language support and localization well.

## Project Overview
acme-colibri implements the acmeproxy / Lego httpreq protocol in front of upstream DNS providers, with a Svelte admin UI. It deploys as a Cloudflare Worker (D1) or a standalone Docker container (Node + local SQLite); both share one core app and Drizzle schema. Architecture, constraints, and behavior are specified in `/spec/*` (start at [spec/README.md](spec/README.md)); `README.md` is user-facing only and must stay concise.

## Commands
- `pnpm test` — run the test suite (see [spec/architecture.md](spec/architecture.md) for runtime and stubbing details).
- `pnpm test:docker` — run the Docker runtime tests (libSQL adapter, Docker app) in plain Node.
- `pnpm test:web` — run the frontend and `@ui-sdk/core` agent test suite (see [spec/architecture.md](spec/architecture.md)).
- `pnpm typecheck` — run TypeScript and Svelte type checks across Worker, Docker/Node files, tests, and UI.
- `pnpm build:docker` / `pnpm start:docker` — build the UI + Node server bundle and run it locally (see [spec/architecture.md](spec/architecture.md)).
- `pnpm dev` — build the UI and start `wrangler dev` locally (see [spec/configuration.md](spec/configuration.md) and [spec/architecture.md](spec/architecture.md) for setup details).
