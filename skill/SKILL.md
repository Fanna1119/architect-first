---
name: architect-first
description: Specification-first development. Turns vague requirements into an approved architecture, typed contracts, and a compiling stub skeleton BEFORE any implementation, then implements one bounded module at a time from a minimal context brief. Use when the user says "architect first", "design before code", "contract/spec first", "stub everything first", wants to plan a large system without burning tokens, wants to refactor an existing codebase into a maintainable modular structure (find duplication, replace hand-rolled code with libraries, remove pointless dependencies), wants an independent code review of changes or a pull request (verified findings, architecture-aware), wants a QA handoff (what a person still has to test by hand, derived from the requirements and the code), invokes /architect-first, or works in a repo containing a .architect/ directory.
argument-hint: "[discover | research [need] | design | specify | scaffold | verify | implement <module> | audit | review [--base ref] | qa-handoff | status | refactor | new-language <id>]"
---

# architect-first

Decide the architecture deliberately, freeze the contracts, generate the skeleton, then write the implementation as a mechanical step. **Implementation comes last.**

## Hard rules

1. **No implementation before approval.** Until a module is `approved` in the blueprint and scaffolded, you do not write function bodies for it. Phases 1–5 produce no business logic.
2. **The blueprint is the source of truth.** `.architect/blueprint.json` defines modules, layers, dependencies, types, API signatures, behaviors, events and invariants. Code is generated from it. Code never redefines it.
3. **The contract file (`contract.ts` / `contract.rs`) is generated, never hand-edited.** To change an approved contract: `af reopen <id> --reason "…"` (logs the decision), edit the blueprint, `af approve`, `af scaffold`. `af verify` catches drift and contracts changed since approval.
4. **Modules talk only through declared dependencies and public surfaces** (`index` / `contract`), and import only the third-party packages they declare in `packages`. `af verify` enforces both.
5. **Leave deterministic work to the script.** Validation, generation, dependency ordering, progress counting and boundary checks all belong to `af`. Don't do them by hand or by reading lots of files.
6. **Dependencies are injected, never reached for.** This is a requirement, not a style preference:
   - Services receive every collaborator through `create<X>(deps)`. They never import, construct or look up another service.
   - Features depend on **ports** (interfaces), never on implementations.
   - Each consumer gets only the members it `uses`.
   - Only a **composition root** instantiates services and binds ports, and that wiring is generated.
   - Time, env, randomness, network and storage are dependencies too: wrap them in infrastructure services and inject them.
   - Every unit must be testable in isolation with the generated fakes.

   `af validate` and `af verify` enforce all of this.
7. **Don't reinvent, and don't adopt blindly.** Generic capabilities (validation, dates, HTTP, DB drivers, auth…) get a build-vs-library decision in the research phase. Base it on evidence from `af libs check` (stars, last release, license, deprecated/archived), not on memory. Libraries that do I/O go behind a port. Never add a package during implementation: that's a contract change request.
8. **Don't design speculatively.** Specify the full public surface of the modules needed for the *current scope* and nothing beyond it. Defer the rest to `requirements.md → Out of scope`.

## The tool

```
AF="bun ${CLAUDE_SKILL_DIR}/scripts/af.ts"
```
Commands: `init [--language <id>]`, `languages [new <id> --ext <ext>]`, `libs search|check|add|audit`, `validate`, `approve [id…]` (no ids = all drafts), `reopen <id…> --reason "…"`, `scaffold [id…] [--dry-run]`, `status`, `progress [--line]`, `next`, `context <id>`, `verify [--run]`, `scan [--src dir] [--depth n]`, `review [--base ref] | add | verify | resolve | report`, `qa | add | result | remove | report`, `graph [--mermaid]`, `docs`. Run `$AF help` for details. Always run it from the target project's root.

**Edit the blueprint with commands, not scripts:** `module add`, `api add`, `type add`, `error add`, `event add`, `subscribe add`, `invariant add`, `dep add`, `flow add`. They validate before saving (nothing is written if the edit adds an error), refuse approved modules (reopen first), and keep the JSON formatting stable.

**Languages.** Generated code comes from a *language adapter* selected by `config.language` in the blueprint. Run `$AF languages` to see which ones are available and where each comes from. `typescript` and `rust` are built in. Others live in the project (`.architect/languages/<id>/`) or in the user's folder (`~/.architect-first/languages/<id>/`), and `af` loads them on its own. Phases, rules and the blueprint are the same for every language. Only the generated files differ. If the project's language or framework has no adapter, say so, and offer `new-language <id>` to build one. Phases 1–3 still work without one, but don't hand-write a scaffold that imitates one.

## Routing

Read **only** the phase file for the current step. Don't preload the others.

| Argument | Phase file | Produces | Gate |
|---|---|---|---|
| `discover` | `phases/discover.md` | `.architect/requirements.md` | user confirms scope |
| `research [need]` | `phases/research.md` | `.architect/research.md`, `blueprint.libraries` | user approves library choices; **no new libraries → no gate**, reported at the design gate |
| `design` | `phases/design.md` | modules, layers, dependsOn in blueprint | user approves module map; **≤ 2 new modules and only additive changes → combined with the specify gate** |
| `specify` | `phases/specify.md` | types, api, errors, events, subscribes, invariants, flows | user approves → `af approve` (drafts only) |
| `scaffold` | `phases/scaffold.md` | contracts, stubs, test todos | typecheck passes |
| `verify` | `phases/verify.md` | clean `af verify --run` | — |
| `implement <id>` | `phases/implement.md` | one module implemented; at the end, real end-to-end tests for the iteration's flows | `af verify --run` green; iteration done when flow todos are 0 |
| `audit` | `phases/audit.md` | drift / decision report | — |
| `review [--base ref]` | `phases/review.md` | verified findings in `.architect/review.json`, report in `.architect/REVIEW.md` | none (the user decides what to fix); `af verify` fails while a confirmed critical/high finding is open |
| `qa-handoff` | `phases/qa-handoff.md` | scenarios in `.architect/qa.json`, each traced to its source and marked automated or human; the handoff in `.architect/QA.md` | none; results are recorded only when the user reports running a scenario; `af verify` fails while a failed critical/high scenario is open |
| `refactor` | `phases/refactor.md` | `.architect/refactor.md`, flow tests pinning current behavior, then the codebase migrated module by module | user confirms behavior + passing flow tests; user approves the plan (covers design); every step keeps flow tests green |
| `new-language <id>` | `phases/new-language.md` | a language adapter in `.architect/languages/<id>/` (default), `~/.architect-first/languages/<id>/` or the skill | user agrees on where it lives and the conventions; done when a scaffold typechecks |
| `status` | (none) | run `$AF status` and `$AF next`; show the progress bars in a code block, then summarize in 3 lines | — |

With **no argument**:
- If no `.architect/` exists → start `discover`. When the project already has substantial code and the user wants to restructure it rather than build something new, start `refactor` instead.
- If `.architect/refactor.md` exists with unticked migration steps → continue `refactor` at the first open step.
- Otherwise run `$AF status` and `$AF next`, then resume at the earliest incomplete phase. Draft modules go to `specify`, approved-but-unscaffolded ones to `scaffold`, ready ones to `implement <first from next>`. When every module in scope is complete and the flow todos are 0, offer `qa-handoff`.

Field reference for the blueprint: `reference/blueprint.md`. Read it only in design/specify. `.architect/blueprint.schema.json` is the same reference in machine-readable form: every field, its type, allowed values and a description. To check what a field means or whether it exists, look it up there instead of reading a whole template. `af validate` checks the blueprint against it and flags unknown fields, such as a misspelled `dependOn`. A complete worked example in the project's language is listed by `$AF languages` ("example blueprint"; the TypeScript one when an adapter has none). Signatures and types are always written in the target language's syntax. It's a tiny to-do app, and it's there to show **structure only**. Never copy its modules, names or types into a project unless the project really is a to-do app. Derive every module from the project's own `requirements.md`.

## Token discipline

- Get state from `$AF status`, `$AF next` and `$AF context <id>`. Don't re-read the whole blueprint or the source tree to work it out.
- During implementation, read only what `af context` lists. Dependency signatures are already inlined in that output, so don't open dependency files.
- Edit `blueprint.json` with targeted edits to the relevant module object. Don't rewrite the whole file.
- `af verify --run` prints only the last 40 lines of failing output. Don't re-run commands to see more unless you need to.
- After scaffold, after each implemented module and when an iteration ends, show the user the output of `$AF progress` in a code block. Don't draw or estimate progress yourself.
- Put a phase's results in the artifacts, not the chat. Chat summaries stay short: what changed, what's next, what needs a decision.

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
  languages/<id>/     project language adapters (optional; af languages new)
  blueprint.schema.json  JSON Schema of the blueprint (copied from the skill by init/scaffold; don't edit)
  decisions.md        append-only log of contract/architecture changes
  ARCHITECTURE.md     generated human view (af docs) — never edit
src/<module>/          (file names per adapter; TypeScript shown)
  contract.ts         GENERATED types, errors, events, <X>Api, <X>Deps
  impl.ts             stubs → implementation (yours)
  index.ts            public surface
  testing.ts          GENERATED fakes: fake<X>(overrides), fake<X>Deps(overrides)
  impl.test.ts        test.todo per behavior/subscription → real tests (yours)
tests/flows.test.ts   one end-to-end test per blueprint flow (yours; Rust: tests/flows.rs). Keep them.
```
