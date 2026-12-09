# Phase 2 — Design

Goal: a module map in `blueprint.json`, giving each module an `id`, `layer`, `kind`, `responsibility`, `dependsOn` and `status: "draft"`, plus `implements` and `bindings` where ports are involved. Types and APIs come in `specify`, once the user has agreed on the map, because changing a map is cheap and changing contracts isn't.

The inputs are `reference/blueprint.md` (fields and layering rules), `.architect/requirements.md` and the decisions in `.architect/research.md`.

## How to decompose

Work bottom-up through the layers in `config.layers` (default `infrastructure → domain → feature → app`):

- **infrastructure**: generic technical primitives with no business meaning (event dispatcher, clock, config, logger, id generator, http client, db connection). This is the only layer where ambient side effects (`new Date()`, `process.env`, `fetch`) are expected.
- **domain**: business concepts and rules (Task, User, EmailAddress), usually `kind: "library"`. Also the **ports** the business needs from the outside world (`task-store`, `mailer`), as `kind: "port"`.
- **feature**: use cases composed from the domain (todo-list, auth, notifications), as `kind: "service"` with injected deps. They depend on ports, never on implementations.
- **app**: the outside edge. This means entry points (HTTP API, CLI, UI); **port implementations** (`task-store-postgres`, `task-store-memory`, `mailer-smtp`), as services with `implements`; and the **composition root(s)** (`kind: "composition"`) that wire it all together.

For each module, check:
- **One responsibility** that fits in one sentence. If it needs an "and", split it.
- **No duplicated capability.** Integrations consume feature modules. They never re-implement them (e.g. an email adapter only delivers messages; deciding *when* to notify belongs to the notifications feature).
- **Dependencies point downward only** (same layer is allowed unless `allowSameLayerDeps: false`). No cycles. If you need one, extract a shared lower module or use events.
- **Dependency injection by design.** For each feature, list what it needs from outside itself (storage, time, messaging, external APIs). Each of those becomes either an injected infrastructure service, or a **port** whose implementation lives in `app`. If a feature "just needs to call" something, that something is a dependency.
- **Invert dependencies on I/O.** Persistence and external systems are always ports with at least one implementation. An in-memory implementation is cheap and lets the whole app run and be tested without infrastructure. The layer rule then makes it impossible for a feature to depend on a concrete implementation.
- **One composition root per runtime configuration** (e.g. `app` for production, `app-dev` binding in-memory stores). It lists every module it instantiates in `dependsOn` and binds every port it reaches in `bindings`. `af validate` reports anything missing.
- **Composition over inheritance.** Build capabilities by combining small injected services, not by extending base classes or adding "manager" modules that do everything.
- **Use the research decisions.** A capability decided as "library" is not a module you build. It's a package that some module lists in `packages`. I/O libraries live only in the `app` module that implements the matching port (e.g. `mailer-resend` with `packages: ["resend"]`). Once the modules exist, run `$AF libs add <pkg> --purpose "…" --modules <ids>`. If the design needs a generic capability that research didn't cover, run the research phase for it first.
- Keep it to roughly **3–12 modules** for the first slice. Merging later is cheaper than maintaining many tiny modules.

## Done when

- Every module of the first slice is in `blueprint.json`, without `types`/`api` yet.
- `$AF validate` shows no errors.
- Unresolved design points are in each module's `openQuestions`.

`$AF module add <id> --layer L --resp "…" [--kind K] [--deps a,b]` and `$AF dep add <module> <dep…>` validate before saving and keep the file's formatting. Changing an approved module needs `$AF reopen <id> --reason "…"` first, so the change is logged.

**Gate:** show the user the `af graph` output plus one line of responsibility per module, and list any open questions. Continue to `specify` once they approve the module map. Include the research outcome if it had no gate of its own ("research: no new libraries").

**Small iterations: one combined gate.** If this iteration adds at most 2 modules and only *adds* to existing modules (new functions, types, events, subscriptions; no removed or changed signatures), don't stop here. Continue straight into `specify`, and show the module map and the contracts together at the specify gate. Anything that changes or removes an existing contract still gets its own design gate.
