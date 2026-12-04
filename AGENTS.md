## Spec Maintenance Criteria
1. All features currently implemented should be described in `/spec/*`.
2. Divide the spec into many small files if it is too long. Use bidirectional links to connect them.
3. The ideal spec are one that accurately reflects the current state of the module, is easy to read, and serves as a reliable reference for reproducing the behavior.
4. When working, please keep spec up-to-date. I.e., if you add a new feature, please update the spec accordingly. If you remove a feature, please remove it from the spec.
5. When editing spec, please make your changes integrated in the original text, rather than appending new text at the end. You should keep it as it exists on the beginning of this document.
6. Keep the document clean and easy to read, but do not hesitate to add necessary details to clarify the design. Record all important business logic in spec.
7. Make less but more accurate changes. Avoid making trivial changes that do not add value.

## Programming Style
- Prefer to use functional style over object-oriented style when possible.
- Pay attention to data flow and state management. Prefer immutable data structures when possible.
- Follow SSOT (Single Source of Truth) principle. Avoid duplicating data and logic across the codebase.
- Write modular code. Break down large functions into smaller, reusable functions. But avoid creating too many small functions that make the code hard to follow.
- Keep related data and functions together. Prefer to use AoS (Array of Structures) over SoA (Structure of Arrays) when it improves code clarity.
- Keep performance in mind, but do not sacrifice code readability for minor performance gains.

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
acme-colibri is a Cloudflare Worker implementing the acmeproxy / Lego httpreq protocol in front of upstream DNS providers, with a Svelte admin UI and D1 storage. Architecture, constraints, and behavior are specified in `/spec/*` (start at [spec/README.md](spec/README.md)); `README.md` is user-facing only and must stay concise.

## Commands
- `pnpm test` — run the test suite (see [spec/architecture.md](spec/architecture.md) for runtime and stubbing details).
- `pnpm test:web` — run the frontend and `@ui-sdk/core` agent test suite (see [spec/architecture.md](spec/architecture.md)).
- `pnpm typecheck` — run TypeScript and Svelte type checks across Worker, tests, scripts, and UI.
- `pnpm dev` — build the UI and start `wrangler dev` locally (see [spec/configuration.md](spec/configuration.md) and [spec/architecture.md](spec/architecture.md) for setup details).
