# architect-first

A Claude Code skill for **specification-first development**. You decide the architecture first, freeze the contracts, and generate a skeleton that compiles. Writing the implementation then becomes a small, mechanical step done one module at a time.

```
requirements → architecture → contracts → compiling stubs → implement one module → verify → review → QA handoff
```

You always know where the project stands. This is the example to-do app halfway through implementation, as `af status` shows it:

```
$ af status
module                  layer           spec      state        stubs  todos
clock                   infrastructure  approved  complete     0/1    0
events                  infrastructure  approved  complete     0/2    0
task                    domain          approved  complete     0/2    0
task-store              domain          approved  complete     0/0    0
todo-list               feature         approved  scaffolded   4/4    9
task-store-memory       app             approved  scaffolded   4/4    5
app                     app             approved  complete     0/0    0

flows: 1 in tests/flows.test.ts, 1 todo(s)

overall                  ██████████░░░░░░░░░░  52%   5/7 modules complete
  contracts approved     ████████████████████ 100%   7/7 modules
  skeleton generated     ████████████████████ 100%   7/7 modules
  functions implemented  ███████░░░░░░░░░░░░░  38%   5/13 functions
  tests written          █████████░░░░░░░░░░░  48%   13/27 tests
  integration (flows)    ░░░░░░░░░░░░░░░░░░░░   0%   0/1 flows
Counted from stubs and test todos; `af verify --run` shows whether it passes.
```

Every number is counted from the code and the blueprint: approved contracts, generated files, the stubs still left and the tests still marked todo. No LLM is involved in counting. How the percentage is built is under [Progress](#progress).

> **New here?** [GUIDE.md](GUIDE.md) is a short step-by-step walkthrough: setting up a project, then each phase from requirements to QA handoff, with what you say and what Claude does. This README is the full reference.

---

## Usage

In any project, inside Claude Code (after [installing](#installation) the skill). For a walkthrough of a whole project, see [GUIDE.md](GUIDE.md).

| Command | What happens |
|---|---|
| `/architect-first` | Picks up where the project left off. It starts at *discover* if there is no `.architect/` folder yet. |
| `/architect-first discover` | Clarify the goal, scope, out-of-scope items and constraints → `.architect/requirements.md` |
| `/architect-first research [need]` | Build or use a library? Candidates are checked for stars, last release, license, deprecated/archived → `.architect/research.md` |
| `/architect-first design` | Define modules, layers and dependencies (no types or API yet) |
| `/architect-first specify` | Define every type, function signature, behavior, error, event and invariant |
| `/architect-first scaffold` | Generate contracts, stubs and test todos; the typecheck must pass |
| `/architect-first verify` | Check consistency between the blueprint and the code |
| `/architect-first implement <module>` | Implement one module against its frozen contract |
| `/architect-first audit` | Look for architectural drift and workarounds |
| `/architect-first status` | Summarize progress and what's ready next |
| `/architect-first review [--base main]` | Independent review of a change: static checks plus a pass per lens (correctness, security, performance, architecture, tests, maintainability), every finding verified before it's reported (see [Code review](#code-review)) |
| `/architect-first qa-handoff` | The scenarios a person still has to test by hand, each derived from a requirement, flow, contract or review finding and marked as covered by a test or not (see [QA Handoff](#qa-handoff)) |
| `/architect-first refactor` | Bring an existing codebase into this structure (see [Refactoring an existing codebase](#refactoring-an-existing-codebase)) |

You can also just say "let's architect this first" and the skill triggers on its own.

### Refactoring an existing codebase

`/architect-first refactor` takes a project that already exists and brings it into this structure without changing what it does.

1. **Scan.** `af scan` collects the facts without a blueprint and without reading every file:
   - the top-level parts of `src/` and who imports whom
   - import cycles
   - packages that are declared but never imported, or imported by only 1–2 files
   - duplicated blocks
   - large files
   - hidden dependencies (clock, env, randomness, network, storage)
   - files whose names suggest generic code

   `af libs check` adds the health of every dependency.
2. **Pin the behavior.** The main user flows become end-to-end tests against the *current* code, and they must pass before anything moves. They stay green through every later step.
3. **Plan.** `.architect/refactor.md` lists:
   - what to shorten (duplicates, oversized files, dead code)
   - hand-rolled code a library already does
   - libraries to remove (unused, trivial, deprecated, or overlapping)
   - cycles to break and dependencies to inject
   - the target module map
   - the ordered migration steps

   You approve the plan.
4. **Migrate.** Each step moves existing code behind a generated contract, lowest layer first. Modules can adopt a directory where it is (`"path"`), so code doesn't have to move twice. After every step the flow tests and `af verify --run` pass. Files outside any module are the legacy code that's left, and `af progress` shows how far along you are.

A small example project with the usual problems:

```
$ af scan
Scan of src/ (typescript): 5 files (1 tests), 347 lines

Top-level parts (candidate modules), by size:
  report     324 lines    1 files   uses: —   used by: —
  utils       15 lines    1 files   uses: —   used by: —
  api          6 lines    2 files   uses: db   used by: db
  db           2 lines    1 files   uses: api   used by: api

Import cycles between parts:
  api ↔ db

Packages:
  declared but never imported: moment, typescript  (some may be tools: CLIs, type packages, build plugins)
  imported by 1–2 files: left-pad (1), lodash (1)
  all imported: 2 (left-pad 1, lodash 1)

Duplicated blocks (≥ 8 identical lines, ignoring blank lines, brackets, imports and comments):
   11 lines  src/report.ts:2-12  ≡  src/utils/date-format.ts:3-13

Large files (> 300 lines):
    324  src/report.ts

Hidden dependencies (ambient clock, env, randomness, network, storage):
  db: 1× → read configuration through an injected config service
  db: 1× → inject a clock

Names that suggest generic code (check whether a library already does it):
  src/utils/date-format.ts
```

### Approval gates

Claude stops and waits for you at these points:

1. **After discover**: you confirm what is in scope and what is not.
2. **After research**: you approve the library choices (e.g. "validation → zod; email → port + resend; dates → build"). If an iteration needs no new library, there's no separate gate; it's reported at the design gate.
3. **After design**: you approve the module map (`af graph` output plus one line per module). For a small iteration (at most 2 new modules, only additive changes) this is combined with the specify gate.
4. **After specify**: you review `.architect/ARCHITECTURE.md`, and on your approval Claude runs `af approve`. **This freezes the contracts.**
5. **During implement**: if a contract turns out to be wrong, Claude stops and writes a *contract change request* instead of working around it. Nothing changes until you approve it.

### Code review

`/architect-first review` reviews a change set: uncommitted work, `--staged`, or a branch with `--base main`. It works on any git repository; with a blueprint it also reviews against the architecture.

1. **Context and static checks (script).** `af review` finds the changed lines with git and lists:
   - the module that owns each file, the affected modules with their dependencies and dependents
   - the importers of changed files (the call sites a change can break)
   - decisions that mention those modules, and your rules from `.architect/review-rules.md`

   It runs static checks on the changed lines and records what they find:
   - possible secrets
   - debug output and new TODOs
   - hidden dependencies
   - duplicated blocks
   - hand-edited generated files
   - boundary violations
   - contracts changed without a reopen
   - code that changed while its tests didn't
2. **A pass per lens (model).** Correctness, security, performance, architecture, tests, maintainability. A large change gets one subagent per lens. The architecture lens asks:
   - Does this violate a decision?
   - Does it add an undeclared dependency?
   - Does it cross a boundary?
   - Does it duplicate another module?
   - Does it contradict a contract?
3. **Verification.** Each finding is challenged before it is reported:
   - Can it happen?
   - Is it handled elsewhere?
   - Did this change introduce it?
   - Can a failing test show it?

   The verdict and how it was checked are recorded; rejected findings are counted as false positives, not shown as problems.
4. **Report.** `af review report` lists the confirmed findings by severity with evidence and a fix, and writes `.architect/REVIEW.md`. Fixes happen only when you ask. Static-check findings close themselves when the problem is gone.

Findings feed the rest of the tooling:
- `af status` shows the open and closed counts.
- `af progress` gets a "review findings closed" bar.
- `af verify` fails while a confirmed critical or high finding is open.

```
$ af review
Review round 1 · uncommitted changes (vs HEAD) · 3 file(s), +11 −0

Changed files:
  M src/task/contract.ts    +1 −0       [task] GENERATED (never edit by hand)  lines 57
  A src/todo-list/extra.ts  +2 −0       [todo-list] source
  M src/todo-list/impl.ts   +8 −0       [todo-list] impl  lines 23-30

Modules affected (review against their contracts: `af context <id>`):
  task (domain, library, approved)  depends on: —  used by: task-store, todo-list, task-store-memory
  todo-list (feature, service, approved)  depends on: events, clock, task-store, task  used by: app

Importers of changed files (call sites a change can break):
  src/task/contract.ts ← src/task-store/contract.ts, src/task/impl.ts, src/task/index.ts, src/todo-list/contract.ts
  src/todo-list/impl.ts ← src/todo-list/index.ts

Project review rules: none (.architect/review-rules.md)

Static checks: 7 new finding(s)
  R-001 [low/maintainability] src/todo-list/impl.ts:25: debug output left in
  R-002 [medium/architecture] src/todo-list/impl.ts:26: hidden dependency: inject a clock
  R-003 [low/maintainability] src/todo-list/impl.ts:27: unresolved TODO added
  R-004 [critical/security] src/todo-list/impl.ts:28: possible hard-coded secret  (unverified)
  R-005 [high/architecture] src/task/contract.ts: generated file edited by hand (it is rendered from the blueprint)
  R-006 [high/architecture] src/todo-list/extra.ts: [todo-list] reaches into [clock] internals ("impl"); import from its index or contract
  R-007 [medium/tests] src/todo-list/extra.ts: [todo-list] code changed but none of its tests did  (unverified)

Next: review the diff through each lens, record findings with `af review add`, verify each one, then `af review report`.
```

### QA Handoff

The last step is `/architect-first qa-handoff`: a practical list of what a person still has to test in the running software. Review asks whether the code is right, `af verify --run` asks whether the tools pass, and the QA handoff asks what a human should check before anyone trusts it.

**It is a handoff, not a declaration of quality.** Claude writes scenarios; it never runs a manual scenario, never records a result you didn't report, and never calls something tested that only exists on paper.

1. **Sources (script).** `af qa` lists what the scenarios have to be derived from:
   - the requirements: scope, key flows, constraints such as browsers and platforms
   - each flow and whether its end-to-end test is written, still a todo, or missing
   - each module's behaviors and invariants, and which of them still have only a todo test
   - review findings: open and won't-fix ones as known risks, resolved ones as regression checks
   - the environment variables the code reads, the ports and what implements them, the libraries
2. **Scenarios (model).** Each one has steps, an expected result, a priority (critical, high, medium, low), a type (functional, edge, security, ux, integration, environment) and at least one **source**: a flow, a module or function, a review finding, a decision or a requirement line. `af qa add` refuses a scenario without a source, so the list stays derived from the project instead of becoming a generic checklist.
3. **Automation, checked.** A scenario is *automated* only when it cites a real test. `af qa add --automated <file[:test name]>` refuses the claim when that test is missing or still a todo. *Partial* means a test covers part of it (say, the logic with fakes) and a person still runs it. Everything else needs a human.
4. **Handoff.** `af qa report` writes `.architect/QA.md`: what needs a human, grouped by type and sorted by priority, and what automated tests cover. Results are recorded with `af qa result <id> --pass|--fail` only when the person who ran the scenario reports them.

Scenarios feed the rest of the tooling:
- `af status` shows how many scenarios there are, and how many passed, failed or haven't been run.
- `af progress` gets a "human QA passed" bar.
- `af verify` fails while a failed critical or high scenario is open.

```
$ af qa report
# QA handoff: todo-app

Generated 2026-12-08. **These are scenarios to test, not results.** Nothing below has been tested by a person unless it shows a recorded result.

4 scenario(s) need a human (0 passed, 0 failed, 4 untested) · 1 covered by automated tests · 24% overall per `af progress`; run `af verify --run` for the automated result

## Needs a human

### 1. Core functionality

- [ ] **Q-001 · critical** Add a task and complete it
  1. Open the app with an empty list
  2. Add a task titled 'Buy milk'
  3. Mark it done
  4. Reload the page
  - Expected: The task is shown as done with today's completion time, also after the reload
  - Source: flow:add-and-complete, req:Tasks survive a page reload

### 2. Edge cases

- [ ] **Q-002 · high** A whitespace-only title is refused
  1. Add a task titled '   ' (three spaces)
  - Expected: The form shows that the title is empty; no task is added
  - Source: task.newTask
  - Automated in part: src/task/impl.test.ts

- [ ] **Q-003 · medium** Completing a task twice
  1. Complete a task
  2. Open it in a second tab and complete it again
  - Expected: The second attempt shows that the task is already done; the completion time doesn't change
  - Source: todo-list.complete

### 3. Environment-specific

- [ ] **Q-004 · medium** The key flow in Safari
  1. Run Q-001 in the current Safari
  - Expected: Same result as in Chrome
  - Source: req:Runs in current Chrome and Safari

## Covered by automated tests

Run by `af verify --run`; spot-check if you like.

- Q-005 · medium · Titles are trimmed: src/task/impl.test.ts:trims the title
```

---

## Who this is for

This skill is for **developers who know what they're doing** and want AI-written code that follows a deliberate system design. You are the architect: Claude proposes the modules, dependencies and contracts, and you are expected to judge them before approving.

It fits if you:

- can read a type signature and an interface, and will push back on a bad one
- understand module boundaries, layering and dependency injection, or want to work strictly by them
- are building something that will live through several iterations and should stay maintainable
- accept a few review gates up front in exchange for control over the result

It's probably not for you if you want to describe an idea and get a working app with no decisions to make, or if you're writing a throwaway script or a quick prototype. The process would only slow you down.

The skill enforces structure: approved contracts, declared dependencies, import boundaries and a test slot for every specified behavior. It can't tell you whether the design is a good one. That judgment is yours.

---

## Why this exists

When you ask an AI to "build feature X", it works out the architecture, interfaces, implementation and tests all at once. Every new feature makes it revisit earlier decisions and re-read large parts of the codebase. That is slow, burns tokens, and lets the architecture drift.

A developer working without AI separates those steps: requirements, then architecture, then contracts, then skeleton, then tests, and only then implementation. This skill makes Claude work the same way:

- **Design decisions are made once, deliberately**, and written to a file (the blueprint).
- **Contracts are generated from that file**, so they can't be changed casually during coding.
- **Implementing a module needs only a small brief** (`af context <module>`), not the whole project.
- **Deterministic work is done by a script.** Validation, code generation, dependency ordering, boundary checks and progress tracking cost no LLM tokens.
- **Dependency injection is required.** Every unit can be developed, tested, replaced and reused on its own (see [Dependency injection](#dependency-injection)).

---

## Installation

Requirements: [Bun](https://bun.sh) installed globally. The CLI has no npm dependencies.

**As a plugin (recommended).** This repository is a Claude Code plugin marketplace. In Claude Code:

```
/plugin install architect-first --marketplace Fanna1119/architect-first
```

That's the one-step form (Claude Code 2.1.275 or later). On older versions use two steps: `/plugin marketplace add Fanna1119/architect-first`, then `/plugin install architect-first@architect-first`. From a shell: `claude plugin marketplace add Fanna1119/architect-first` and `claude plugin install architect-first@architect-first`.

The skill is then available as `/architect-first:architect-first`, and as plain `/architect-first` when nothing else has that name. Get updates with `claude plugin update architect-first@architect-first`. Users get a new version only when `version` in `skill/.claude-plugin/plugin.json` goes up, so bump it with every release.

**From a clone, for development.** Link the skill folder, and edits in `skill/` take effect immediately:

```sh
git clone https://github.com/Fanna1119/architect-first architect-first
ln -s "$PWD/architect-first/skill" ~/.claude/skills/architect-first
```

Use one or the other: with both, the skill shows up twice. To try the plugin build without installing it, run `claude --plugin-dir ./skill`. To check the manifests, run `claude plugin validate .`.

How it's packaged:
- `.claude-plugin/marketplace.json` at the repo root lists one plugin with source `./skill`.
- `skill/` is the plugin root. It holds `.claude-plugin/plugin.json` and `SKILL.md` directly, so it loads as a single skill.
- `SKILL.md` finds its CLI through `${CLAUDE_SKILL_DIR}`, so the same files work as a plugin and as a linked personal skill.

---

## The blueprint

`.architect/blueprint.json` is the **single source of truth** for your system's architecture and contracts. It is plain JSON, so both Claude and the `af` script can read it.

The human-readable view, `.architect/ARCHITECTURE.md`, is *generated* from it (`af docs`). The `contract.ts` files in your code are *generated* from it as well (`af scaffold`). You never maintain the same information in two places.

### Where it comes from

`af init` creates it from `skill/templates/blueprint.empty.json`: default config plus an empty module list. It is then filled in over two phases:

| Phase | What gets added to each module |
|---|---|
| **design** | `id`, `layer`, `kind`, `responsibility`, `dependsOn`, `status: "draft"` |
| **specify** | `types`, `errors`, `api`, `events`, `invariants`, and `openQuestions` resolved |

> **About the example:** `skill/languages/typescript/example.json` (and its Rust twin `skill/languages/rust/example.json`) contains a minimal to-do app (`events` → `task` → `todo-list`). It is only a **reference example**: it shows the *shape* of a good blueprint, and it is the fixture the tests use. It is never copied into your projects, and the skill tells Claude not to reuse its modules or names.

### Structure

The blueprint has a JSON Schema, [`blueprint.schema.json`](skill/templates/blueprint.schema.json), with a description on every field. `af init` and `af scaffold` copy it to `.architect/`, and the blueprint points to it with `"$schema"`, so editors such as VS Code give completion, hover docs and validation as you type. Claude uses it as a compact field reference. `af validate` checks against it too: wrong types and values are errors, and unknown fields are warnings (`modules[todo-list]: unknown field "dependOn" is ignored (did you mean "dependsOn"?)`), because a misspelled field would otherwise be silently ignored.

A blueprint has three parts. The examples below use a simple **to-do app** because everyone knows what one does. In your project, the modules come from your own requirements.

#### 1. `project`

```json
"project": { "name": "todo-app", "summary": "One-line description." }
```

#### 2. `config`: how code is generated and checked

```jsonc
"config": {
  "language": "typescript",        // language adapter: typescript | rust | a project/user adapter (see "Languages")
  "srcRoot": "src",                // module folders go here: src/<module-id>/
  "testFramework": "bun",          // bun | vitest | jest — affects generated test imports
  "importExtension": "",           // "" (bundler), ".js" (Node ESM), ".ts"
  "options": {},                   // free-form, adapter/framework-specific
  "layers": ["infrastructure", "domain", "feature", "app"],  // lowest first
  "allowSameLayerDeps": true,      // may a feature depend on another feature?
  "aliases": { "@/": "src/" },     // optional — lets boundary checks resolve alias imports
  "commands": {                    // run by `af verify --run`
    "typecheck": "bunx tsc --noEmit",
    "test": "bun test"
  }
}
```

**Layers** are the core architectural rule. A module may depend only on modules in its own layer or a lower one:

| Layer | Contains | Example |
|---|---|---|
| `infrastructure` | Generic technical primitives with no business meaning; the only place for ambient side effects | event dispatcher, clock, config, logger, http client |
| `domain` | Core concepts and rules, plus **ports** (interfaces) for what the business needs from outside | Task, User; `task-store` port |
| `feature` | Use cases built from the domain; depend on ports, never implementations | todo-list, auth, notifications |
| `app` | The edge: entry points, **port implementations**, **composition roots** | HTTP API, CLI, `task-store-postgres`, `app` |

So the `http-api` (app) may use `todo-list` (feature), but `todo-list` may never import `http-api`. Core logic stays independent of how it's exposed, and integrations can't grow their own copies of it. Because port implementations live in `app`, the layer rule also makes it impossible for a feature to depend on a concrete database adapter.

#### 3. `modules`: the building blocks

**After design**, a module is just its place in the architecture:

```json
{
  "id": "todo-list",
  "layer": "feature",
  "kind": "service",
  "status": "draft",
  "responsibility": "Add, complete and list tasks.",
  "dependsOn": ["events", "task"]
}
```

| Field | Meaning |
|---|---|
| `id` | kebab-case name; also the folder name (`src/todo-list/`) unless `path` is set |
| `layer` | one of `config.layers` |
| `kind` | `service` (default): a factory `createTodoList(deps)` that receives its dependencies. `library`: plain exported functions, imported directly (value types like `task`). `port`: an interface only, implemented elsewhere. `composition`: generated wiring. See [Dependency injection](#dependency-injection) |
| `implements` | (service) the port this module implements; its API is the port's |
| `uses` | (service) per dependency, the members actually used, e.g. `{ "events": ["emit"] }` |
| `subscribes` | (service) events from other modules it reacts to, e.g. `[{ "event": "task.added", "from": "todo-list" }]`; validated, and each gets a test todo |
| `bindings` | (composition) port → implementing module |
| `allowSideEffects` | exempt an edge module from the hidden-dependency warning |
| `status` | `draft` while being designed; `approved` once you sign off (`af approve`) |
| `responsibility` | one sentence; if it needs "and", it's probably two modules |
| `dependsOn` | the only modules it may use |

**After specify**, the module has a full contract:

```json
{
  "types": [
    { "name": "AddTaskInput", "definition": "{ title: string }" },
    { "name": "ListFilter", "definition": "{ status?: TaskStatus }" }
  ],
  "errors": [{ "name": "TaskNotFoundError" }],
  "api": [
    {
      "name": "complete",
      "signature": "(id: TaskId) => Promise<Task>",
      "doc": "Mark a task done",
      "behaviors": [
        "sets status done",
        "emits task.completed",
        "throws TaskNotFoundError for an unknown id"
      ],
      "throws": ["TaskNotFoundError"]
    }
  ],
  "events": [{ "name": "task.completed", "payload": "{ task: Task }" }],
  "invariants": ["task ids are unique within the list"],
  "openQuestions": []
}
```

| Field | Meaning |
|---|---|
| `types` | every data shape used in the public API, written in the adapter's type syntax (TypeScript syntax). `Task`, `TaskId` and `TaskStatus` above come from the `task` module; that only works because `task` is in `dependsOn` |
| `errors` | named failures a caller can act on; generated as error classes |
| `api` | the complete public surface for the current scope |
| `api[].signature` | a function type in the adapter's syntax; for TypeScript, `(args) => Return` |
| `api[].behaviors` | observable, testable statements. **Each one becomes a `test.todo`** |
| `events` | state changes other modules may react to |
| `invariants` | rules that must always hold; these become tests too |
| `openQuestions` | unresolved design points; **must be empty before approval** |
| `notes` | free text, shown in the implementation brief |

### What the blueprint turns into



```
blueprint.json ──af scaffold──▶ src/todo-list/
                                 ├── contract.ts    GENERATED · regenerated on every scaffold · never edit
                                 ├── impl.ts        stubs throwing NOT_IMPLEMENTED · you implement
                                 ├── index.ts       public surface (other modules import only from here)
                                 ├── testing.ts     GENERATED fakes: fakeTodoList(), fakeTodoListDeps()
                                 └── impl.test.ts   one test.todo per behavior/invariant · you write the tests
```

The generated `contract.ts` for `todo-list` contains (abridged):

```ts
import type { EventsApi } from "../events/contract";              // service dep → injected
import type { Task, TaskId, TaskStatus } from "../task/contract";  // types from a declared dependency

export type AddTaskInput = { title: string };
export type ListFilter = { status?: TaskStatus };
export class TaskNotFoundError extends Error { /* … */ }

export interface TodoListEvents {
  "task.added": { task: Task };
  "task.completed": { task: Task };
}

export interface TodoListApi {
  /** Mark a task done
   *  - sets status done
   *  - emits task.completed
   *  - throws TaskNotFoundError for an unknown id */
  complete: (id: TaskId) => Promise<Task>;
  // … add, getById, list
}

export interface TodoListDeps { events: EventsApi }
```

…and `impl.ts` starts as:

```ts
export function createTodoList(deps: TodoListDeps): TodoListApi {
  return {
    // (id: TaskId) => Promise<Task>
    complete: async () => {
      throw new Error("NOT_IMPLEMENTED: todo-list.complete");
    },
    // … add, getById, list
  };
}
```

The whole project compiles at this point, even though nothing works yet. That compiling skeleton is the milestone: every module, interface and dependency exists and fits together.

### Changing the blueprint after approval

Contracts are frozen, but they aren't fixed forever. Implementation sometimes shows that a contract is wrong. In that case:

1. Claude writes a **contract change request**: the problem, the exact blueprint change it proposes, and which modules are affected.
2. You approve it.
3. `af reopen <id> --reason "…"` sets just that module back to draft and appends the decision to `.architect/decisions.md`.
4. Claude makes the change with the edit commands (`af api add`, `af type add`, …), which validate before saving, then `af approve` approves only the reopened module.
5. `af scaffold` regenerates `contract.ts`, appends tests for any new API members or subscriptions, and reports stubs missing from `impl.ts`. The typecheck flags them as well.

If someone edits `contract.ts` directly, `af verify` reports it as drift. If someone edits an approved module in the blueprint without reopening it, `af verify` reports "contract changed since approval" (approval stores a contract hash).

---

## The `af` CLI

Everything deterministic lives in `skill/scripts/af.ts`. Run it from your project root:

```sh
bun ~/.claude/skills/architect-first/scripts/af.ts <command>
```

| Command | Purpose |
|---|---|
| `init [name] [--language <id>]` | Create `.architect/` with an empty blueprint (language defaults applied), `requirements.md` and `decisions.md` |
| `languages` | List the available language adapters |
| `languages new <id> --ext <ext> [--detect file,…]` | Start an adapter for a new language: a compiling, registered skeleton plus the next steps |
| `validate` | Check the blueprint: schema, layer rules, cycles, unique names, cross-module type references |
| `approve [id…]` | Approve the given modules, or every draft module when no ids are given (prints which). Records the date and a contract hash. Refused with open questions or validation errors |
| `reopen <id…> --reason "…"` | Approved → draft for a contract change; appends a decision entry (or requires the latest entry to name the modules) |
| `module add`, `api add`, `type add`, `error add`, `event add`, `subscribe add`, `invariant add`, `dep add`, `flow add` | Edit the blueprint from the command line. Each edit is validated before it is saved, approved modules are refused (reopen first), and the JSON formatting stays stable. See `af help` for the options |
| `module show <id>` | One module as JSON, so neither you nor Claude needs to read the whole `blueprint.json` |
| `module set <id> <field> <json\|text>`, `module set <id> --file <f>` | Change one field (`null` removes it), or write back an edited copy of `module show`. Validated like the add commands; a change to an approved module's contract needs `af reopen` first, other fields (such as `responsibility`) can change anytime |
| `scaffold [id…] [--dry-run] [--include-drafts]` | Generate or refresh contracts; create stubs, index and tests if missing |
| `status` | Per-module state, read from the code: `designed → scaffolded → in-progress → implemented → complete`, plus remaining end-to-end flow todos |
| `progress` | Progress bars and an overall percentage: contracts approved (15), skeleton generated (10), functions implemented (40), tests written (25), end-to-end flows (10), review findings closed (10, once a review has findings), human QA passed (10, once there are scenarios for a human). Rounded down; empty stages are left out. `--line` prints one line for a status line. `status` includes the bars. |
| `next` | Modules whose dependencies are done, i.e. what to implement next (these can run in parallel) |
| `context <id>` | The implementation brief for one module: its contract, the dependency signatures inlined, its files and the rules |
| `verify [--run]` | Blueprint validity + contract drift + import boundaries (+ typecheck/test commands) |
| `libs search <query…> [--language L]` | Candidates from two sources, each with a health verdict: the registry's own search (npm, crates.io) and GitHub repository search filtered by language, as a second opinion. Lists the packages both agree on |
| `libs check <pkg…>` | Evidence per package from deps.dev (npm, Cargo, PyPI, Go, Maven, NuGet, RubyGems; `--registry git` for a repository such as a Swift package): ✓/!/✗, version, stars, last release, OpenSSF score, license, reasons |
| `libs add <pkg> --purpose "…" [--modules a,b]` | Record an approved library with its evidence and allow modules to import it (refuses ✗ without `--force`) |
| `libs audit [--update]` | Re-check every declared library; `--update` refreshes the stored evidence |
| `review [--base ref] [--staged]` | Start a review round: changed files and lines, owning modules, dependents, importers, related decisions, project rules, plus static checks recorded as findings. Works without a blueprint |
| `review add <lens> <severity> <file[:line]> "<title>" [--evidence …] [--fix …]` | Record a finding (starts unverified) |
| `review verify <id…> --confirm\|--reject --reason "…"` | Record how a finding was checked; rejected = false positive |
| `review resolve <id…> [--wontfix --reason "…"]` | Fixed, or deliberately not fixed |
| `review report` | The consolidated report (open findings by severity with evidence and fix); also written to `.architect/REVIEW.md` |
| `qa` | QA handoff sources: requirements (scope, flows, constraints), flows and their end-to-end tests, behaviors and invariants still without a real test, review findings, env variables, ports, libraries |
| `qa add <type> <priority> "<scenario>" --step …… --expect … --source a,b [--automated\|--partial <file[:test]>]` | Record a scenario to test, traced to its source. An automated claim must cite a real test that isn't a todo |
| `qa result <id…> --pass\|--fail [--note …]` | Record what the person who ran it reported (human scenarios only) |
| `qa remove <id…>` | Drop scenarios |
| `qa report` | The handoff: what needs a human, by type and priority, and what automated tests cover; also written to `.architect/QA.md` |
| `scan [--src dir] [--depth n] [--language id]` | Facts about an existing codebase for a refactor, no blueprint needed: top-level parts and their imports, cycles, unused and rarely used packages, duplicated blocks, large files, hidden dependencies, generic-looking code |
| `graph [--mermaid]` | Dependency order, or a Mermaid diagram |
| `docs` | Generate `.architect/ARCHITECTURE.md` |

### Progress

`af status` ends with progress bars (see the example at the top of this README). `af progress` prints only the bars. `af progress --line` prints a single line, `architect-first █████░░░░░ 52% · 5/7 modules`, which fits in a Claude Code status line. Outside an architect-first project it prints nothing.

How the overall percentage is built:

| Stage | Counts | Weight |
|---|---|---|
| contracts approved | modules with `status: "approved"` | 15 |
| skeleton generated | modules whose contract file exists | 10 |
| functions implemented | API functions without a `NOT_IMPLEMENTED` stub | 40 |
| tests written | behaviors, subscriptions and invariants whose test is no longer a todo | 25 |
| integration (flows) | end-to-end flow tests that are written | 10 |
| review findings closed | review findings that are resolved, won't-fix or rejected (open = unverified or confirmed) | 10 |
| human QA passed | QA scenarios for a human (manual or partly automated) that the person who ran them reported as passed | 10 |

A stage with nothing to count (say, a project without flows) is left out and the other weights scale up. The percentage is rounded down, so 100% means nothing is left to fill in. It measures how much is filled in, not whether it works: `af verify --run` is what tells you the code compiles and the tests pass. `task-store` and `app` count as complete right away because a port and a composition root have nothing to implement.

### What `verify` enforces

| Check | Catches |
|---|---|
| Blueprint | layer violations, cycles, undeclared dependencies, duplicate names, malformed signatures, invalid event subscriptions and flows; approved contracts changed without `af reopen` (warning) |
| Contracts | a `contract.ts` that no longer matches the blueprint |
| Boundaries | imports of modules not in `dependsOn`; imports into another module's internals (anything other than its `index`/`contract`). Test files may also use the public surface of same- or lower-layer modules |
| Injection | runtime imports of a service instead of receiving it via `deps`; production code importing another module's fakes |
| Packages | third-party imports the module doesn't list in `packages` (once `blueprint.libraries` exists; tests exempt) |
| Libraries | library evidence older than 6 months (warning; run `af libs audit --update`) |
| Hidden dependencies | ambient side effects outside infrastructure: `Date.now()`, `process.env`, `fetch(`… (warning) |
| Subscriptions | an implemented module whose code never mentions an event it subscribes to (warning) |
| Orphans | files under `srcRoot` that belong to no module (reported as a warning; Rust `main.rs`, `lib.rs`, `bin/*` are exempt) |
| Progress | stubs, test todos and end-to-end flow todos remaining |
| Review | confirmed critical/high review findings still open (fails verify); unverified or medium/low open findings (warning) |
| QA handoff | failed critical/high QA scenarios (fails verify); other failures and scenarios not yet run (warning) |
| Commands | typecheck/test failures (only the last 40 lines are shown, to save tokens) |

---

## Files in a project using the skill

```
.architect/
  requirements.md     goal, scope, out-of-scope, constraints, flows, open questions
  blueprint.json      architecture + contracts (source of truth)
  blueprint.schema.json  its JSON Schema, for editors and validation (copied from the skill)
  decisions.md        append-only log of contract/architecture changes
  ARCHITECTURE.md     generated human-readable view — don't edit
  review.json         review findings (af review); REVIEW.md is the generated report
  qa.json             QA handoff scenarios (af qa); QA.md is the generated handoff
src/<module>/         file names depend on the adapter
  contract.ts         generated (composition roots: generated wiring)
  testing.ts          generated fakes (services and ports)
  impl.ts             yours (not for ports/composition roots)
  index.ts            yours (created once)
  impl.test.ts        yours (created once; new tests appended on contract changes)
```

### Workspaces: large codebases

When one blueprint gets too big (dozens of modules, several teams or several languages), split the codebase into **subsystems**. Each subsystem has its own blueprint, language and owners, and every phase works in it exactly as in a single project. All architecture files stay in the root `.architect/`; the code folders hold only code.

```
.architect/
  workspace.json            subsystems, their folders, layers and owners
  languages/<id>/           project adapters, shared by every subsystem
  subsystems/
    imaging/  blueprint.json  requirements.md  decisions.md  review.json  qa.json …
    filters/  …
imaging/src/…               code only
filters/src/…
```

```sh
af workspace init image-editor                 # or: --as <id> turns an existing blueprint into the first subsystem
af workspace add imaging --path imaging --layer core --owners @imaging-team
af workspace add filters --path filters --layer features
```

Commands work on one subsystem: `--in imaging`, or whichever subsystem's folder you're in. At the repository root, `af status`, `progress`, `graph`, `validate`, `verify` and `next` cover every subsystem. `verify` runs them in parallel, one line each:

```
$ af verify
✗ imaging
    ✗ imaging/src/task/extra.ts: [task] imports [todo-list] but does not declare it in dependsOn  (../todo-list/impl)
✓ filters

1/2 subsystem(s) pass; details: af verify --in <subsystem>
```

**Using another subsystem's modules.** A subsystem lists the modules others may use in `"exports"`. A module elsewhere depends on one as `"<subsystem>:<module>"`:

```jsonc
// .architect/subsystems/imaging/blueprint.json
"exports": ["task", "todo-list"],

// .architect/subsystems/filters/blueprint.json
{ "id": "report", "dependsOn": ["imaging:todo-list", "imaging:task"], "uses": { "imaging:todo-list": ["list"] }, … }
```

- The generated contract imports `TodoListApi` and `Task` from imaging, and `af context report` shows their signatures inline, as for any dependency.
- Tests use imaging's generated fakes (`fakeTodoList`).
- References use the language's own mechanisms, so the build tools, the editor and the compiler see the same thing af does. `af scaffold` adds what's missing, and `af verify` fails while it is missing:

| Language | Generated import | Wiring, in the tool's own files |
|---|---|---|
| TypeScript | `import type { TodoListApi } from "@imaging/todo-list/contract"` | `"@imaging/*": ["../imaging/src/*"]` in `compilerOptions.paths` of the nearest `tsconfig.json` (a tsconfig with comments is left to you: af prints the line) |
| Rust (each subsystem is a crate in a Cargo workspace) | `use image_core::todo_list::TodoListApi;`, with the crate's own name from its `Cargo.toml` | the crate is a member of the root `[workspace]` (globs like `crates/*` count; without a root `Cargo.toml`, af creates a virtual workspace). The consumer depends on the provider: `image-core = { path = "../imaging" }`, or `{ workspace = true }` plus one entry in `[workspace.dependencies]` when the project uses that table. The same dependency under `[dev-dependencies]` turns on `features = ["test-util"]`, and the exporting crate declares `test-util = []`, which exposes its fakes to other crates' tests |

- A subsystem never builds another subsystem's services. Its composition root receives them instead: `composeFiltersApp(external: { todoList }, overrides)`. Whoever starts the program wires the subsystems together, in a few lines in an entry point: `const imaging = composeApp(); const filters = composeFiltersApp({ todoList: imaging.todoList });`.
- Only exported modules can be used, only from the same or a lower workspace layer, and cycles between subsystems are errors.

**When a contract another subsystem uses changes.** `af approve` records the contract of every module a subsystem uses from elsewhere (`"imports"` in its blueprint, like a lockfile). If imaging later changes `todo-list`, `af verify` for filters fails until someone has looked at the change and adapted:

```
$ af verify --in filters
Imports (other subsystems' contracts):
  ✓ imaging:task (synced 2026-12-09)
  ✗ imaging:todo-list: its contract changed since filters synced it (2026-12-09); review the change, adapt, then `af sync`
```

`af sync` records the new contract. Before changing an exported module, `af impact imaging:todo-list` lists who uses it and how (`filters:report  uses list`), and `af approve` names the users of an exported module it approves.

**More.**
- `af libs add <pkg> --purpose "…"` at the root records a library every subsystem may use; `libraryPolicy` in `workspace.json` applies to every subsystem without its own.
- `af workspace split <from> <to> --modules a,b` moves modules to another subsystem. It rewrites every reference across the workspace, adds the exports that are now needed, and logs the move in both `decisions.md` files. The code stays where it is: the moved modules keep their folder as `path`.
- `.architect/workspace.schema.json` describes every field of `workspace.json`.

**Not supported yet:** references between subsystems in different languages, splitting Rust subsystems (that moves code between crates), and generating the top-level wiring of all subsystems.

---

## Dependency injection

Dependency injection is a **requirement** of the skill, not a suggestion. It's what lets each module be developed, tested, replaced and reused independently, and it's what makes one-module-at-a-time implementation possible.

| Principle | Purpose | How architect-first enforces it |
|---|---|---|
| **Dependency Injection** (technique) | Controls how dependencies enter components | Services are factories `create<X>(deps)`. `verify` fails if a module imports a service at runtime instead of receiving it via `deps`. Only types and errors may be imported from a service's `contract` |
| **Dependency Inversion** (principle) | High-level logic is independent of implementation details | Features depend on **ports** (`kind: "port"`). Implementations declare `implements` and live in the `app` layer, so the layer rule forbids features from depending on them. `validate` also rejects depending on an implementation directly |
| **Interface Segregation** | Contracts stay small and focused | `uses` narrows each dependency to the members actually called (`Pick<EventsApi, "emit">`). `validate` warns about APIs with more than `maxApiFunctions` (default 8) functions, unless the module acknowledges it with a reason |
| **Single Responsibility** | Components stay focused | A one-sentence `responsibility` per module, reviewed at the design gate |
| **Composition over Inheritance** (philosophy) | Build from interchangeable parts | Capabilities come from combining injected services. A generated **composition root** is the only place that assembles them |

### What you get

**Ports and implementations**: swap storage, mail or payment providers without touching the feature:

```jsonc
{ "id": "task-store", "layer": "domain", "kind": "port", "api": [ /* nextId, save, get, list */ ] }
{ "id": "task-store-memory", "layer": "app", "implements": "task-store", "dependsOn": ["task-store", "task"] }
```

**A generated composition root**: the only place where factories are called:

```ts
export function composeApp(overrides: Partial<AppContainer> = {}): AppContainer {
  const events = overrides.events ?? createEvents({});
  const clock = overrides.clock ?? createClock({});
  const taskStore = overrides.taskStore ?? createTaskStoreMemory({});   // port bound here
  const todoList = overrides.todoList ?? createTodoList({ events, clock, taskStore });
  return { events, clock, taskStore, todoList };
}
```

Because it's generated from the dependency graph, wiring can't go out of date. To use Postgres in production and memory in tests, declare two composition roots with different `bindings`, or pass `overrides`.

**Generated fakes** for isolated tests. Unstubbed members throw, so a test shows exactly which collaborations it relies on:

```ts
const todoList = createTodoList(fakeTodoListDeps({
  clock: fakeClock({ now: () => new Date("2026-01-01") }),
}));
// todoList.add() calling deps.taskStore.save without a stub →
//   Error: fake task-store.save was called but not stubbed
```

**No hidden dependencies.** `verify` warns when domain or feature code reaches for ambient state: `Date.now()`, `new Date()`, `process.env`, `Math.random()`, `crypto.randomUUID()`, `fetch(`, `localStorage`. These belong in infrastructure services (a clock, config, id generator, http client) that are injected and therefore fakeable.

---

## Library research

Before design, the **research** phase decides, for each *generic* capability in scope (validation, dates, HTTP, database, auth, email…), whether to build it or use a library. Core business logic is always built. Claude names the well-known candidates, and the script collects the evidence so no tokens are spent browsing:

```
$ af libs check zod yup valibot superstruct
✓ zod          4.6.7   ★44k   rel 2026-10-12  score 5.1  MIT
! yup          1.7.1   ★24k   rel 2025-09-21  score 3.1  MIT  last release 14 months ago; no commits or issue activity in 90 days
✓ valibot      1.6.0   ★9.1k  rel 2026-12-04  score ?    MIT
✗ superstruct  2.0.2   ★7.1k  rel 2024-07-06  score 3.4  MIT  last release 29 months ago; no commits or issue activity in 90 days
```

- **Verdicts.** ✗ means deprecated or no release for a long time. ! means an old release, few stars, no repository activity in 90 days, or a license outside the policy. Thresholds are set in `config.libraryPolicy` (default: at least 500 stars, a release within 12 months, permissive licenses). `score` is the repository's [OpenSSF Scorecard](https://scorecard.dev) (0–10), shown for context.
- **Evidence.** `check`, `add` and `audit` use [deps.dev](https://deps.dev), one public API with no account needed. It covers npm, Cargo, PyPI, Go, Maven, NuGet and RubyGems; `--registry crates` also works for Cargo. deps.dev has no download counts.
- **Ecosystems deps.dev doesn't index** (Swift, CocoaPods…) use `--registry git` (alias `swift`): the package *is* its repository (`apple/swift-argument-parser` or a URL), and deps.dev's repository data supplies stars, license, OpenSSF score and activity. There's no release date there, so a dead repo shows up through its activity instead.
- **Search, two layers.** deps.dev has no keyword search. `af libs search` asks the registry itself (npm or crates.io) and GitHub's repository search, filtered by the registry's languages (`--language swift` for a git search). GitHub results are repositories, so their package names can differ; it also lists the candidates both sources agree on. GitHub search results include whether a repository is archived (✗) and its last push. GitHub search uses `gh api` when you're logged in, otherwise the public API (10 searches a minute).
- **Not covered.** deps.dev doesn't flag archived repositories. In `check` an archived repo shows up as "no commits or issue activity in 90 days", usually alongside an old release; GitHub search results do show it.
- **Privacy.** Only package names and your search words are sent.
- **Monorepos.** When a package lives in a larger repo, its stars belong to that whole repo. These are labeled, so don't read them as the package's own popularity.

Choices are recorded in `.architect/research.md` (candidates, decision, reason) and approved by you. `af libs add` then stores them in `blueprint.libraries` with the evidence and the date checked.

From then on:
- **Every module lists the packages it may import** (`"packages": ["zod"]`), and `af verify` fails on any other third-party import.
- **I/O libraries go behind ports.** A library like `resend` is imported only by `mailer-resend`, the implementation of the `mailer` port. Domain and feature code never see it, and it stays fakeable and replaceable.
- **Implementers can't add dependencies on their own.** `af context` lists the allowed packages. Needing a new one is a contract change request, which goes back through research.
- **`af libs audit` re-checks your libraries later** and flags any that became deprecated or archived, or stopped being released.

---

## Languages

All language-specific behavior lives in **language adapters**, selected by `config.language`. The core (blueprint, validation, graph, gates, status, boundaries, phase instructions) works the same for every language.

| Adapter | Generates | Contract enforcement |
|---|---|---|
| `typescript` | `.ts`: `type`s, `interface`s, error classes, factory/function stubs | `tsc`: missing API members and library exports are compile errors |
| `rust` | one crate, a Rust module per blueprint module (`src/todo_list/{contract,imp,mod,testing,tests}.rs`) plus a generated `src/lib.rs`: structs, enums, error types, `Send + Sync` traits, `Arc<dyn Trait>` injection, closure-based fakes | `cargo check`: missing trait methods and library functions are compile errors |

```sh
af init my-app --language rust    # then: cargo init --lib (keep Cargo.toml; af generates src/lib.rs)
```

The blueprint is the same for every language. Only the syntax of `signature`, `definition` and `payload` changes, so it matches the target language. See [`languages/rust/example.json`](skill/languages/rust/example.json) and the Rust section of [`reference/blueprint.md`](skill/reference/blueprint.md).

What changes for Rust:
- Pending tests are `#[ignore = "todo"]`.
- Stubs are `todo!("NOT_IMPLEMENTED: …")`.
- Fakes are built with `fake_clock().on_now(|| t)`.
- Composition is `compose_app(AppOverrides { clock: Some(…), ..Default::default() })`.
- Rust has no `Pick` for traits, so `uses` is enforced in tests: the fakes in `fake_<x>_deps()` panic with "not in its uses" when an unlisted member is called.

### Where adapters live

Each adapter is a folder with an `adapter.ts` and, optionally, an `example.json` (the to-do example in that language) and a `README.md`. `af` looks in three places, most specific first:

| Scope | Folder | For |
|---|---|---|
| project | `.architect/languages/<id>/` | one project's framework or layout; committed, so the team shares it |
| user | `~/.architect-first/languages/<id>/` | your own adapters, in every project on this machine (`$ARCHITECT_FIRST_HOME` moves the folder) |
| built-in | `skill/languages/<id>/` | `typescript` and `rust` |

An adapter in a more specific place replaces one with the same id. `af languages` lists every adapter with where it comes from. Because project and user adapters sit outside the skill, plugin updates never overwrite them, and one project's framework never shows up in another.

Two example user adapters are in [`examples/languages/`](examples/languages/): **Kotlin** for Android/JVM, and **typescript-feature**, a feature-folder layout for TanStack Start or Next.js. Copy one to use it:

```sh
mkdir -p ~/.architect-first/languages && cp -R examples/languages/kotlin ~/.architect-first/languages/
```

### Adding a language or framework

Each adapter implements the `LanguageAdapter` interface. The quickest start is `/architect-first new-language <id>`: Claude asks where it should live and builds the adapter step by step (`skill/phases/new-language.md`). By hand:

1. Run `af languages new <id> --ext <ext> [--detect go.mod]`. It writes a skeleton to `.architect/languages/<id>/adapter.ts`; add `--user` for `~/.architect-first/languages/` or `--builtin` to add it to the skill. Every language-specific member throws `implement <member>` until you write it. Project and user adapters import helpers from `"architect-first"`, which `af` provides, so they don't depend on where the skill is installed.
2. Implement the members, and optionally add `example.json` next to the adapter (the to-do example in your language's syntax).
3. Try it: `af init --language <id>`, `af scaffold`, then the language's typecheck. For a built-in adapter, also add a small fixture (import syntax, a side-effect line, naming) to `test/conformance.test.ts` and run `bun test`: the full conformance suite (scaffold, verify, status, drift, boundaries, contract growth, `next`) then runs against it.

`af libs` looks packages up on deps.dev. Set the adapter's `registry` to its package system: `npm`, `cargo`, `pypi`, `go`, `maven`, `nuget` or `rubygems`, or `git` when packages are identified by their repository (Swift). For other ecosystems, leave it out: research packages by hand (evidence in `research.md`), and `af libs add` records them without evidence.

Frameworks can either be an option on an existing adapter (as `testFramework` is for TypeScript), or a derived adapter that spreads a base one and overrides a few members, e.g. `export default { ...typescript, id: "typescript-nestjs", renderImpl… }`. That's usually a project adapter of a few dozen lines.

The full guide, covering the interface, the rules every adapter must follow and a Python sketch, is in [`skill/languages/README.md`](skill/languages/README.md).

---

## How it saves tokens

- **No re-deriving decisions.** Architecture and contracts are stored in files, so Claude doesn't reconstruct them from code.
- **Small implementation context.** `af context todo-list` gives Claude everything needed to implement `todo-list`, including the signatures of its dependencies, without opening other modules.
- **Phase instructions load on demand.** `SKILL.md` is a short set of rules plus a router, and each phase's instructions sit in `skill/phases/` and load only when needed.
- **Scripts do the mechanical work**: generating files, checking imports, counting stubs, ordering modules.
- **Parallel implementation.** Modules listed together by `af next` are independent, so each can go to its own subagent with only its brief.

---

## Repository layout

```
skill/                      the skill (symlinked into ~/.claude/skills/)
  SKILL.md                  rules + phase router
  phases/                   discover, research, design, specify, scaffold, verify, implement, audit, review, qa-handoff, refactor, new-language
  reference/blueprint.md    compact field reference Claude reads during design/specify
  scripts/af.ts             CLI entry
  scripts/lib/
    blueprint.ts            blueprint types, structural validation, graph (language-independent)
    project.ts              full validation (structure + adapter), module file paths
    inspect.ts              status, contract drift, import boundaries
    libs.ts                 library research: deps.dev evidence, npm/crates + GitHub search, policy verdicts
    scan.ts                 af scan: facts about an existing codebase for a refactor
    schema.ts               checks the blueprint against templates/blueprint.schema.json (no dependencies)
    review.ts               af review: change detection, review context, static checks, findings store
    qa.ts                   af qa: handoff sources, scenario store, automation checks, the QA.md report
    languages/              adapter registry and loader (project/user/built-in), kit, types, skeleton
  languages/<id>/           built-in adapters (typescript, rust): adapter.ts + example.json; guide in README.md
  templates/                empty blueprint, JSON Schema, requirements/research/decisions templates
examples/languages/         example user adapters (kotlin, typescript-feature); the tests load them as ~/.architect-first
test/
  core.test.ts              language-independent behavior (validation, gates, context)
  conformance.test.ts       runs against every registered adapter
  typecheck.test.ts         generated TS compiles; contract gaps are compile errors
  libs.test.ts              library verdicts, package detection, third-party import enforcement (offline)
  rust.test.ts              generated crate passes cargo check/test; gaps are compile errors (skipped without cargo)
  schema.test.ts            the templates conform to the schema; typos and wrong types are reported
  local-adapters.test.ts    project and user adapters: languages new, extending a built-in, precedence, broken files
  kotlin.test.ts            example kotlin adapter: generated code compiles with kotlinc (skipped without it); Android namespace
  feature-layout.test.ts    example typescript-feature adapter: entry points, nested modules, composition imports
  iteration.test.ts         subscriptions, flows, reopen/approve, edit commands, test-import and Rust scanner rules
  review.test.ts            af review: change detection, static checks, findings lifecycle
  qa.test.ts                af qa: sources, todo detection per adapter, automation checks, results
```

Development:

```sh
bun test            # core + adapter conformance + typecheck tests
bun run typecheck   # typecheck the skill's scripts
bun run af help     # run the CLI locally
```

## Limitations

- Adapters ship for **TypeScript** and **Rust**, with Kotlin as an example user adapter. Other languages need an adapter (see [Languages](#languages)). The phases and blueprint already work for any language.
- Rust: one crate per blueprint, with flat module folders (no custom `path`). Several crates are a [workspace](#workspaces), one subsystem per crate.
- Generated TypeScript stubs have no parameters (`create: async () => {…}`). The type system accepts this, and the implementer adds the parameters when writing the body.
- Boundary checks cover relative imports and configured aliases (TypeScript) and `crate::`/`super::` paths (Rust). Package imports aren't restricted.
