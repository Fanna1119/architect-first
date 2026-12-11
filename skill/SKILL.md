---
name: architect-first
description: Specification-first development. Turns vague requirements into an approved architecture, typed contracts, and a compiling stub skeleton BEFORE any implementation, then implements one bounded module at a time from a minimal context brief. Use when the user says "architect first", "design before code", "contract/spec first", "stub everything first", wants to plan a large system without burning tokens, wants to refactor an existing codebase into a maintainable modular structure (find duplication, replace hand-rolled code with libraries, remove pointless dependencies), wants an independent code review of changes or a pull request (verified findings, architecture-aware), wants a QA handoff (what a person still has to test by hand, derived from the requirements and the code), invokes /architect-first, or works in a repo containing a .architect/ directory.
argument-hint: "[discover | research [need] | design | specify | scaffold | verify | implement <module> | audit | review [--base ref] | qa-handoff | status | refactor | new-language <id>]"
---

# architect-first

The user wants the architecture decided deliberately and the contracts frozen before code is written, so that implementation becomes a bounded, mostly mechanical step per module. The state lives in `.architect/`. `blueprint.json` is the source of truth, and the code is generated from it, not the other way round.

## Rules, and why they exist

- **Business logic waits for approval.** A module gets function bodies only once it's `approved` and scaffolded. The user approves the design and contracts at the gates. Code written before then usually ends up shaping the design instead of following it.
- **Contracts change through the blueprint.** Generated files (the contract and the fakes) are rewritten by every scaffold. So a hand edit is lost, and it would silently diverge from what the user approved. To change an approved contract: `af reopen <id> --reason "…"` (logs the decision), edit the blueprint, then `af approve` and `af scaffold`. When a contract turns out to be wrong during implementation, raise a contract change request (`phases/implement.md`) instead of working around it.
- **Modules meet only through declared dependencies and public surfaces** (`index` / `contract`), and import only the packages they declare. That's what keeps each module implementable from its brief alone. `af verify` checks it.
- **Dependencies are injected.** Services receive collaborators through `create<X>(deps)`. Features depend on ports, not implementations. Each consumer gets only the members it `uses`. Time, env, randomness, network and storage are wrapped in infrastructure services, and only the generated composition root wires things together. This is what makes every unit testable with the generated fakes. `af validate` and `af verify` check it.
- **Libraries are a research decision.** Generic capabilities (validation, dates, HTTP, DB drivers, auth…) get a build-vs-library decision based on `af libs check` evidence, not memory. Libraries that do I/O go behind a port. A package needed mid-implementation is a contract change, because it changes what the module depends on.
- **Design for the current scope.** Specify the modules this iteration needs, completely, and park the rest under `requirements.md → Out of scope`.
- **`af` does the deterministic work**: validation, generation, ordering, progress counting and boundary checks. Its output is exact and cheap, so use it rather than working those out by reading files.

## The tool

```
AF="bun ${CLAUDE_SKILL_DIR}/scripts/af.ts"
```
Run it from the target project's root. `$AF help` lists every command. The ones you'll use most:
- **state:** `status`, `next`, `progress`
- **implementing:** `context <id>`, `verify [--run]`
- **blueprint edits:** `module add`, `api add`, `type add`, `error add`, `event add`, `subscribe add`, `invariant add`, `dep add`, `flow add`. These validate before saving and keep the JSON stable.
- **one module, without the whole file:** `module show <id>` prints one module as JSON; `module set <id> <field> <json|text>` changes one field, and `module set <id> --file <f>` writes back an edited copy of `module show`. Both validate like the add commands and refuse contract changes to approved modules. Use these instead of reading `blueprint.json`: on a large blueprint the whole file costs tens of thousands of tokens, and one module is a few hundred.
- **gates:** `approve`, `reopen`, `scaffold`
- **other phases:** `libs`, `scan`, `review`, `qa`, `graph`, `docs`

Useful facts:
- `af context <id>` inlines the signatures of a module's dependencies, so a module can be implemented without opening its dependencies' files.
- `af verify --run` shows the last 40 lines of a failing command.
- Show `$AF progress` output verbatim when reporting progress. It's counted from the code, so it's more reliable than an estimate.

**Languages.** The generated files come from the *language adapter* named by `config.language`. `typescript` and `rust` are built in. Others live in `.architect/languages/<id>/` (project) or `~/.architect-first/languages/<id>/` (user), and `$AF languages` lists them. If the project's language or framework has no adapter, say so and offer `new-language <id>`. Phases 1–3 work without one, but a hand-written imitation of a scaffold won't pass `af verify`.

**Workspaces.** A large codebase can be split into subsystems, each with its own blueprint, language and owners. `.architect/workspace.json` lists them, and each subsystem's architecture files live in `.architect/subsystems/<id>/`. Every command then works on one subsystem: the one named with `--in <id>`, or the one whose folder holds the current directory. Within a subsystem, the phases work exactly as in a single project. At the repository root, `status`, `progress`, `graph`, `validate`, `verify` and `next` cover every subsystem. `af workspace` lists the subsystems; `af workspace add <id> --path <dir>` adds one, and `af workspace split <from> <to> --modules a,b` moves modules between them. A module uses another subsystem's exported module as `"<subsystem>:<module>"`. Imports go through the language's own mechanisms (TypeScript `@<subsystem>/…` via tsconfig `paths`, Rust `<crate>::…` via the Cargo workspace and a dependency). `af scaffold` adds that wiring and `af verify` reports it while it's missing. Suggest a workspace when a project grows past roughly 50 modules or several teams.

Subsystems use each other only through modules listed in `"exports"`, written `"<subsystem>:<module>"` in `dependsOn` and `uses`. Those contracts show up in `af context` like any dependency, and a composition root receives the other subsystem's services instead of building them. `af approve` records the contracts a subsystem uses. When one changes, `af verify` fails for the subsystem using it: look at what changed, adapt the code or the blueprint, then run `af sync`. Before changing an exported module, `af impact <subsystem>:<module>` shows who uses it. That affects other teams, so tell the user.

## Phases

Each phase has its own file. Read the one for the current step when you get there.

| Argument | Phase file | Produces | Gate |
|---|---|---|---|
| `discover` | `phases/discover.md` | `.architect/requirements.md` | user confirms scope |
| `research [need]` | `phases/research.md` | `.architect/research.md`, `blueprint.libraries` | user approves library choices; no new libraries → no gate, reported at the design gate |
| `design` | `phases/design.md` | modules, layers, dependsOn in blueprint | user approves module map; ≤ 2 new modules and only additive changes → combined with the specify gate |
| `specify` | `phases/specify.md` | types, api, errors, events, subscribes, invariants, flows | user approves → `af approve` (drafts only) |
| `scaffold` | `phases/scaffold.md` | contracts, stubs, test todos | typecheck passes |
| `verify` | `phases/verify.md` | clean `af verify --run` | — |
| `implement <id>` | `phases/implement.md` | one module implemented; at the end, real end-to-end tests for the iteration's flows | `af verify --run` green; iteration done when flow todos are 0 |
| `audit` | `phases/audit.md` | drift / decision report | — |
| `review [--base ref]` | `phases/review.md` | verified findings in `.architect/review.json`, report in `.architect/REVIEW.md` | none (the user decides what to fix); `af verify` fails while a confirmed critical/high finding is open |
| `qa-handoff` | `phases/qa-handoff.md` | scenarios in `.architect/qa.json`, each traced to its source and marked automated or human; the handoff in `.architect/QA.md` | none; results are recorded only when the user reports running a scenario; `af verify` fails while a failed critical/high scenario is open |
| `refactor` | `phases/refactor.md` | `.architect/refactor.md`, flow tests pinning current behavior, then the codebase migrated module by module | user confirms behavior + passing flow tests; user approves the plan (covers design); every step keeps flow tests green |
| `new-language <id>` | `phases/new-language.md` | a language adapter in `.architect/languages/<id>/` (default), `~/.architect-first/languages/<id>/` or the skill | user agrees on where it lives and the conventions; done when a scaffold typechecks |
| `status` | (none) | `$AF status` and `$AF next`; the progress bars in a code block and a short summary | — |

With no argument:
- No `.architect/` yet → `discover`. If the project already has substantial code and the user wants to restructure it, use `refactor` instead.
- `.architect/refactor.md` has unticked migration steps → continue `refactor` at the first open step.
- Otherwise `$AF status` and `$AF next` show where things stand: draft modules → `specify`, approved but not scaffolded → `scaffold`, ready → `implement`. When every module in scope is complete and the flow todos are 0, offer `qa-handoff`.

**Blueprint reference.**
- `reference/blueprint.md` explains the fields, for design and specify.
- `.architect/blueprint.schema.json` has every field with its type, allowed values and description. `af validate` checks against it.
- `$AF languages` names an example blueprint in the project's language. It's a tiny to-do app, there to show structure. Derive the project's modules from its own `requirements.md`, not from the example.
- Signatures and types are written in the target language's syntax.

Keep chat summaries short: what changed, what's next, what needs a decision. The detail belongs in the artifacts.

## Artifacts (in the target project)

```
.architect/
  requirements.md     goal, scope, out-of-scope, constraints, flows, open questions (current iteration)
  iterations/NN.md    scope and out-of-scope of earlier iterations (moved here by discover)
  research.md         build-vs-library decisions with evidence (stars, releases, license)
  refactor.md         refactor plan: scan, behavior to preserve, findings, target modules, migration steps
  review.json         review findings (af review): lens, severity, file:line, evidence, status
  REVIEW.md           generated review report (af review report)
  review-rules.md     project-specific review rules (optional; from templates/review-rules.md)
  qa.json             QA handoff scenarios (af qa): steps, expected result, source, automation, reported result
  QA.md               generated QA handoff (af qa report)
  blueprint.json      machine-readable architecture + contracts (source of truth)
  blueprint.schema.json  JSON Schema of the blueprint (copied from the skill by init/scaffold)
  languages/<id>/     project language adapters (optional; af languages new)
  decisions.md        append-only log of contract/architecture changes
  ARCHITECTURE.md     generated human view (af docs)
src/<module>/          (file names per adapter; TypeScript shown)
  contract.ts         generated: types, errors, events, <X>Api, <X>Deps
  impl.ts             stubs → implementation (yours)
  index.ts            public surface
  testing.ts          generated fakes: fake<X>(overrides), fake<X>Deps(overrides)
  impl.test.ts        test.todo per behavior/subscription → real tests (yours)
tests/flows.test.ts   one end-to-end test per blueprint flow (yours; Rust: tests/flows.rs); they stay as the regression suite
```
