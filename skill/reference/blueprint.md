# blueprint.json reference

The machine-readable version of this reference is `.architect/blueprint.schema.json`, a JSON Schema with a description on every field. `af validate` checks the blueprint against it.

```jsonc
{
  "version": 1,
  "project": { "name": "todo-app", "summary": "one line" },
  "config": {
    "language": "typescript",            // adapter id: `af languages` (built-in: typescript, rust; plus project/user adapters)
    "srcRoot": "src",
    "testFramework": "bun",              // bun | vitest | jest
    "importExtension": "",               // "" (bundler) | ".js" (Node ESM) | ".ts"
    "moduleDirCase": "kebab",            // "kebab" (src/todo-list) | "snake" (src/todo_list; rust default)
    "options": {},                       // free-form, adapter/framework-specific (rust: { "crateRoot": "src/lib.rs" | false })
    "layers": ["infrastructure", "domain", "feature", "app"],  // lowest first
    "allowSameLayerDeps": true,
    "aliases": { "@/": "src/" },         // optional, for boundary checks
    "commands": { "typecheck": "bunx tsc --noEmit", "test": "bun test", "lint": "..." },
    "maxApiFunctions": 8,                // warn above this many functions per module (default 8)
    "flowTests": "tests/flows.test.ts",  // optional; default per adapter (rust: tests/flows.rs)
    "entryPoints": ["features/*/server/index.ts"]  // optional; srcRoot-relative globs of app-edge files that belong to
                                         // no module (framework entry files, even inside a module folder): not
                                         // boundary-checked, not counted, not orphans
  },
  "modules": [{
    "id": "todo-list",                   // kebab-case; dir = srcRoot/id unless "path" set
    "layer": "feature",
    "kind": "service",                   // service: createTodoList(deps): TodoListApi (injected)
                                         // library: exported functions, imported directly
                                         // port: interface only; implemented via "implements"
                                         // composition: generated wiring (see below)
    "status": "draft",                   // draft → approved (via `af approve`)
    "responsibility": "one sentence",
    "dependsOn": ["events", "task-store", "task"],  // only downward layers; no cycles
    "uses": { "events": ["emit"] },      // ISP: deps.events is Pick<EventsApi, "emit">
    "types":  [{ "name": "ListFilter", "definition": "{ status?: TaskStatus }", "doc": "" }],
    "errors": [{ "name": "TaskNotFoundError", "doc": "" }],
    "api": [{
      "name": "complete",
      "signature": "(id: TaskId) => Promise<Task>",
      "doc": "Mark a task done",
      "behaviors": ["throws TaskNotFoundError for an unknown id"],
      "throws": ["TaskNotFoundError"]
    }],
    "events": [{ "name": "task.completed", "payload": "{ task: Task }" }],
    "subscribes": [{ "event": "user.deleted", "from": "users", "doc": "removes the user's tasks" }],
    "invariants": ["task ids are unique"],
    "openQuestions": [],                 // must be empty to approve
    "acknowledge": { "api-size": "one cohesive surface; splitting would scatter one responsibility" },
    "notes": "free text shown in af context",
    "approvedAt": "2026-12-04", "approvedHash": "…"   // written by `af approve`; don't edit
  }],
  "flows": [{                            // end-to-end flows → one pending e2e test each
    "id": "add-and-complete", "title": "User adds a task and completes it",
    "steps": ["add a task", "complete it", "the done list shows it"],
    "modules": ["todo-list", "task-store-memory", "app"]
  }]
}
```

- `subscribes`: events this module reacts to. Each becomes a test todo, appears in `af context` with its payload, and `af verify` warns when an implemented subscriber's code never mentions the event (by name string or enum variant).
- `acknowledge`: warnings the module accepts on purpose, each with a reason. Currently `api-size`.
- `flows`: written in `specify` from `requirements.md → Actors and key flows`. `af scaffold` generates one pending end-to-end test per flow; `af status` and `af verify` count the remaining ones.

The names above (todo-list, task, …) are illustrative only. Use your project's own domain.

### Ports, implementations and composition roots

```jsonc
{ "id": "task-store", "layer": "domain", "kind": "port", "dependsOn": ["task"], "api": [ /* … */ ] }
{ "id": "task-store-memory", "layer": "app", "implements": "task-store", "dependsOn": ["task-store", "task"] }   // no own api
{ "id": "app", "layer": "app", "kind": "composition",
  "dependsOn": ["events", "clock", "task-store-memory", "todo-list"],   // every module it instantiates
  "bindings": { "task-store": "task-store-memory" } }
```
`allowSideEffects: true` exempts an edge module from the hidden-dependency warning.

## Rules `af validate` enforces
- Module ids are unique kebab-case, and layers come from `config.layers`.
- `dependsOn` targets exist, aren't self-references, don't point to a higher layer, and form no cycles.
- Exported names (types, errors, `<X>Api`, `<X>Deps`, `<X>Events`) are unique across the project.
- A type name owned by another module may be used only if that module is in `dependsOn`. Imports are generated automatically.
- `signature` must parse in the adapter's syntax (TypeScript: `(x: X) => Y`; Rust: `(x: X) -> Y`).
- An approved module can't have open questions.
- Injection rules:
  - Nothing depends on an implementation except a composition root. Depend on the port instead.
  - Nothing depends on a composition root.
  - `implements` must target a port, which must also be in `dependsOn`, and the implementing module must not declare its own api.
  - `uses` members must exist in the dependency's api.
  - A composition root must bind every port it reaches and list every module it instantiates.
- `subscribes`: only services subscribe; `from` must declare the event in its `events`; `from` must be in `dependsOn`, or both modules must depend on the same injected module (the event dispatcher).
- `flows`: kebab-case unique ids, a title, and existing modules.
- `acknowledge` entries need a reason.

## Generated names
TypeScript: for `id: "task-store"` the generator produces `TaskStoreApi`, `TaskStoreDeps`, `TaskStoreEvents` and `createTaskStore`, and the dep key is `taskStore`.
Service and port dependencies are injected through `<X>Deps`. Library dependencies are imported from their `index`.
Nested modules (a module `path` inside another module's folder) own their own files; the outer module never counts or checks them.
Generated test doubles: `fake<X>(overrides)` for services and ports, and `fake<X>Deps(overrides)` for services. A composition root `app` generates `AppContainer` and `composeApp(overrides)`.

## Rust syntax (`"language": "rust"`)

Signatures, definitions and payloads are written in Rust. Use snake_case for API names and PascalCase for types. The full worked example is `languages/rust/example.json`.

| Field | Rust form | Generates |
|---|---|---|
| `signature` | `"(id: &TaskId) -> Result<Task, CompleteTaskError>"`. No `self` (the adapter adds `&self`), and no `->` means `()`. Prefix `"async "` for async methods, which needs the `async-trait` crate | a trait method, or a `pub fn` for libraries |
| type `definition` | `"struct { title: String }"`, `"struct(String)"`, `"enum { Open, Done }"`, or any type, which becomes `pub type` | `pub struct` with pub fields, a newtype, an enum, or an alias. Default derive is `Debug, Clone, PartialEq`. Override by prefixing attributes: `"#[derive(Debug, Clone, PartialEq, Eq, Hash)] struct(String)"` |
| `errors[]` | name only | a unit struct with `Display` and `std::error::Error`. Combine several in a type: `"enum { NotFound(TaskNotFoundError), AlreadyDone(TaskAlreadyDoneError) }"` |
| event `payload` | `"{ task: Task }"` (struct variant), `"Task"` (tuple variant) or `""` (unit variant) | a `<X>Events` enum with `.name()` |
| `throws` | the errors appearing in the `Result` | docs only |

Generated names for `id: "task-store"`:
- module `crate::task_store`, the trait `TaskStoreApi: Send + Sync` and the struct `TaskStoreDeps`
- the factory `create_task_store(deps) -> Arc<dyn TaskStoreApi>`, and the dep field `task_store: Arc<dyn TaskStoreApi>`
- the fakes `fake_task_store().on_get(|id| …)` and `fake_task_store_deps()`. Override deps with `TaskStoreDeps { x: …, ..fake_task_store_deps() }`
- for a composition root `app`: `compose_app(AppOverrides { clock: Some(…), ..Default::default() })`

`uses` can't narrow a Rust trait, since Rust has no `Pick`, so it is enforced in tests instead: `fake_<x>_deps()` builds each listed dependency's fake with `.restricted("<consumer>", &["member", …])`, and calling any other member panics with "<consumer> called <dep>.<member>, which is not in its uses". Keep `.restricted(…)` when you replace a fake in a test. Primitive-type paths (`usize::MAX`, `str::trim`) are never treated as crates, and when a `Cargo.toml` exists only its dependencies are. Hidden-dependency checks flag `SystemTime::now()`, `Instant::now()`, `env::var`, `rand::`, `Uuid::new_v4()`, `reqwest::` and `std::fs::` outside infrastructure.

## Third-party libraries

```jsonc
{
  "config": {
    "libraryPolicy": { "minStars": 500, "maxMonthsSinceRelease": 12, "licenses": ["MIT", "Apache-2.0", "…"] }  // optional
  },
  "libraries": [                         // approved packages; present (even empty) = imports are enforced
    { "name": "zod", "purpose": "validate input at the API boundary",
      "version": "4.6.7", "repository": "…", "stars": 45000, "lastRelease": "2026-10-12",
      "license": "MIT", "scorecard": 5.1, "checked": "2026-12-03" }   // evidence: written by `af libs add`
  ],
  "modules": [{ "id": "todo-list", "packages": ["zod"] /* … */ }]
}
```
- `af validate` checks that every `packages` entry is in `libraries`, every library has a purpose, warns when a library has no evidence or no module uses it, and compares names case-insensitively with `-` and `_` treated as equal.
- `af verify` fails when a source file imports a package its module doesn't list. Builtins (`node:*`, `bun:*`, Node core modules, Rust `std`/`core`/`alloc`) and test files are exempt.
- `af libs check` verdicts (evidence from deps.dev): ✗ deprecated, repository archived (GitHub search results), or no release for over 2× `maxMonthsSinceRelease`. ! old release, stars below `minStars`, no repository activity in 90 days, license outside `licenses`, or no known source repository. For `git` (repository-only) evidence, the last push replaces the last release.

