# Phase 3 — Specify

Goal: every in-scope module has a complete public contract, `af validate` shows 0 errors and 0 warnings, and the user has approved it.

Specify in dependency order (`$AF graph`), so each module can reference types its dependencies already define. For each module, add:

- `types`: every type that appears in the public API. Use branded ids (`string & { readonly __brand: "TaskId" }`), explicit unions for states, and input types per command (`AddTaskInput`).
- `errors`: one named error per distinct failure the caller can act on.
- `api`: the **complete public surface for the current scope**. Every entry needs:
  - `signature` as a function type: `(input: X) => Promise<Y>`. Use Promise only for real I/O.
  - `doc`: one line.
  - `behaviors`: observable, testable statements, including edge cases and failures ("rejects an empty title with InvalidTitleError", "returns null for an unknown id"). Each behavior becomes a test, so 1–5 per function is usually right.
  - `throws`: the error names.
- `events`: name (`entity.past-tense-verb`) and payload type, for every state change other modules may care about.
- `subscribes`: events from other modules this module reacts to, as `{ "event": "status.updated", "from": "repo-status", "doc": "rebuilds the tree" }`. `af validate` checks that `from` declares the event and that it can reach this module (`from` is in `dependsOn`, or both depend on the same event dispatcher). Each subscription becomes a test todo. A subscription recorded only in `notes` isn't checked, so renaming the event would break it silently.
- `invariants`: rules that must always hold. These become tests as well. Write the actual numbers ("at most 3 requests in flight"); the implementation must match them.
- `uses` (services): for each injected dependency, the members this module actually calls, e.g. `{ "events": ["emit"] }`. The generated `Deps` then asks for `Pick<EventsApi, "emit">`, which documents the real coupling and keeps fakes minimal (interface segregation). Omit `uses` for a dependency only when the module uses most of its API.
- `packages`: the third-party packages this module may import, each of which must be in `blueprint.libraries` (from research). Keep the list minimal. Library types must not leak into a port's API: the port speaks domain types, and the implementation translates.
- Ports: specify the API from the **consumer's** point of view ("what does todo-list need from storage?"), not from what a database happens to offer. Their behaviors are the contract every implementation is tested against.

## Quality bar (check before you ask for approval)

- No `any`, and no `unknown` unless the value really is opaque.
- No function exists "just in case". Each one traces back to a flow in `requirements.md`.
- Every type a signature references is defined in this module or in a declared dependency. `af validate` enforces this.
- Behaviors describe *what* happens, never *how*.
- Every behavior is testable with injected fakes. If a behavior depends on time, ids, randomness, env or network, the module must have an injected dependency that provides it (e.g. "sets createdAt from clock.now()").
- APIs stay small and cohesive. `af validate` warns above `config.maxApiFunctions` (default 8). If the module has more than one responsibility, split it. If it is one cohesive surface, keep every function and record why: `"acknowledge": { "api-size": "<reason>" }`. Merging functions (e.g. a getter with a side effect) just to get under the limit makes the API worse, not smaller.
- `openQuestions` is empty. Resolve each question with the user or move it out of scope.

## Flows

Add `flows` (top level of the blueprint), one per key flow in `requirements.md → Actors and key flows` that this iteration delivers:
```json
{ "id": "add-and-complete", "title": "User adds a task and completes it",
  "steps": ["add a task", "complete it", "the done list shows it"], "modules": ["todo-list", "app"] }
```
`af scaffold` turns each one into a pending end-to-end test (`tests/flows.rs`, `tests/flows.test.ts`, or `config.flowTests`) that builds the real app through the composition root. These are where integration bugs show up that per-module tests with fakes can't see.

## Done when

- `$AF validate` shows 0 errors and 0 warnings. Warnings matter here: each one is a missing doc, missing behaviors or an unknown error.
- The quality bar above holds.
- `$AF docs` has written `.architect/ARCHITECTURE.md` for the user to review.

The edit commands validate before saving: `$AF api add <module> <name> --sig "…" --doc "…" --behavior "…" [--behavior …] [--throws E]`, `$AF type add`, `$AF error add`, `$AF event add`, `$AF subscribe add`, `$AF invariant add`, `$AF flow add` (see `$AF help`). For anything they don't cover, `$AF module set <id> <field> <json>` changes one field, or `$AF module show <id>` → edit a copy → `$AF module set <id> --file <copy>`. Don't read the whole `blueprint.json` for this: it grows with every module, and one module is all an edit needs.

**Gate:** once the user approves, run `$AF approve`. Without ids it approves only the draft modules and prints which ones; already approved modules are untouched. Approval is the point at which contracts freeze: it records the date and a contract hash, and `af verify` flags any later change that skipped `af reopen`.

## Changing an approved module

Run `$AF reopen <id…> --reason "why"`. It sets only those modules back to draft and appends a decision entry to `decisions.md`. Edit their contracts, run `$AF approve` (which approves just them), then `$AF scaffold`. Setting `status` by hand skips the decision log, and re-approving every module would refresh approval hashes the user never looked at, which hides what actually changed.
