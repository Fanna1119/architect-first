# Language adapters

The architect-first core knows nothing about language syntax. The blueprint, validation, dependency graph, approval gates, status, `next`, `context`, boundary rules and phase instructions are the same for every language.

Everything that depends on syntax or file layout goes through a **language adapter**: one file in this directory that implements the `LanguageAdapter` interface from [`types.ts`](./types.ts).

| Adapter | File | Notes |
|---|---|---|
| `typescript` | [`typescript.ts`](./typescript.ts) | Types + interfaces; completeness enforced by `tsc` |
| `typescript-feature` | [`typescript-feature.ts`](./typescript-feature.ts) | Derived from `typescript` for feature-app layouts: `service.ts` impl, `__tests__/service.test.ts`, `index.ts` left to the framework (declare framework entry files in `config.entryPoints`) |
| `rust` | [`rust.ts`](./rust.ts) | Structs, enums and `Send + Sync` traits; `Arc<dyn Trait>` injection; non-path imports (`resolveImport`), a generated crate root (`projectFiles`); completeness enforced by `cargo check` |

Shared helpers (signature parsing, test generation, import scanning) live in [`es-common.ts`](./es-common.ts).

## Adding a language or framework

The easiest route is to let Claude do it: `/architect-first new-language <id>` follows [`phases/new-language.md`](../../../phases/new-language.md) and works through the steps below until the conformance suite passes.

### 1. Create `languages/<id>.ts`

Start with the generator:

```sh
bun skill/scripts/af.ts languages new python --ext py --detect pyproject.toml,requirements.txt
```

It writes `languages/python.ts`, a skeleton that compiles and is already registered (step 2). The data fields (file names, glob, detection) are filled in. Every member that needs knowledge of the language is a `todo("…")` that throws `The python adapter is a skeleton: implement renderContract …`, so `af` and the tests tell you what's still missing.

A finished adapter looks roughly like this:

```ts
import { apiOf } from "../blueprint";
import type { LanguageAdapter } from "./types";

export const python: LanguageAdapter = {
  id: "python",
  description: "Python 3.12, Protocol-based contracts, pytest",
  detect: ["pyproject.toml", "requirements.txt"],
  registry: "pypi", // deps.dev package system for af libs, or "git" for repository-identified packages (see "Package registries")
  // top-level module of an import, or null for relative imports and the standard library (STDLIB: a Set you define)
  packageOf: (spec) => (spec.startsWith(".") || STDLIB.has(spec.split(".")[0]!) ? null : spec.split(".")[0]!),
  defaults: { srcRoot: "src", testFramework: "pytest", commands: { typecheck: "mypy src", test: "pytest" } },
  fileNames: { contract: "contract.py", impl: "impl.py", index: "__init__.py", test: "test_impl.py", testing: "testing.py" },
  sourceGlob: "**/*.py",
  isTestFile: (p) => /(^|\/)test_[^/]+\.py$/.test(p),
  publicEntrypoints: ["", "__init__", "contract"],
  renderContract(bp, m) { /* … */ },
  renderImpl(bp, m) { /* … */ },
  renderIndex(bp, m) { /* … */ },
  renderTest(bp, m) { /* … */ },
  renderTesting(bp, m) { /* fake_<x>(**overrides), fake_<x>_deps(**overrides) */ },
  renderTestBlock(bp, m, fn) { /* … */ },
  hasTestBlock: (text, m, fn) => text.includes(`def test_${fn.name}_`),
  missingImplMembers: (bp, text, m) => apiOf(bp, m).filter((a) => !text.includes(`def ${a.name}(`)),
  countTodos: (text) => (text.match(/pytest\.skip\("todo/g) ?? []).length,
  extractImports(text) { /* … */ },
  resolveImport(spec, fromFile, root, bp) { /* dotted module → path */ },
  sideEffectPatterns: [{ pattern: /\bdatetime\.now\(|\bos\.environ\b/, hint: "inject a clock / config" }],
  flowTestFile: "tests/test_flows.py",
  renderFlowFile(bp, flows) { /* header + renderFlowBlock per flow */ },
  renderFlowBlock(bp, flow) { /* one pending end-to-end test, named after flow.id */ },
  hasFlowBlock: (text, flow) => text.includes(`def test_flow_${flow.id.replace(/-/g, "_")}`),
};
```

### 2. Register it in [`index.ts`](./index.ts)

`af languages new` already did this. By hand:

```ts
export const ADAPTERS = [typescript, python];
```

### 3. Add a conformance fixture and run the tests

[`test/conformance.test.ts`](../../../../test/conformance.test.ts) runs the full scaffold, verify, status, boundaries, drift and next checks against **every registered adapter**. It needs a few facts about your language (see the `rust` fixture for a non-ES example):

```ts
python: {
  importLine: (dir, sub, name) => `from ..${dir}${sub ? `.${sub}` : ""} import ${name}\n`,
  externalImport: "import os\n",
  implementedLine: "return None",
  sideEffectFile: "import datetime\nt = datetime.datetime.now()\n",
  extraTestFile: "test_extra.py",
  name: toSnake,                       // naming for createEvents, fakeClock, … in this language
  removeSig: "(self, id: TaskId) -> None",
  reopenSig: "(task: Task) -> Task",
},
```

Add `skill/templates/blueprint.example.<id>.json` (the to-do example in your language's syntax); the tests pick it up automatically.

`bun test` fails with a pointer to this map if the fixture is missing. For compiler-level guarantees (e.g. "a missing API member is a type error"), add your language to `test/typecheck.test.ts` or a sibling test.

### Package registries

`af libs` looks packages up on [deps.dev](https://deps.dev). Set `registry` to the language's package system: `npm`, `cargo`, `pypi`, `go`, `maven`, `nuget` or `rubygems`. When packages are identified by their repository (Swift Package Manager, CocoaPods on GitHub), use `git`: the repository's data on deps.dev is the evidence. `af libs search` combines the registry's own search (npm, cargo) with a GitHub repository search filtered by language. For `git`, that language is the adapter `id`, so name a Swift adapter `swift`. For any other ecosystem, leave `registry` out of the adapter. `af libs search` and `check` then say they can't look the package up, and `af libs add <pkg> --purpose "…"` records the library without evidence. Put the evidence (stars, last release, license) in `research.md` by hand. Everything else works as usual: `packages` per module and the import checks in `af verify` don't depend on a registry.

## Rules every adapter must follow

These are what make the core work. The conformance suite checks them.

1. **Stubs contain the marker.** Every generated stub includes `NOT_IMPLEMENTED: <module>.<function>` (`STUB_MARKER` from `../blueprint`). `status` and `next` count these.
2. **`renderContract` is deterministic.** The same blueprint must always give byte-identical output, because drift detection compares the file with a fresh render.
3. **The contract is complete.** It must hold every type, error, event and API member, plus the `Deps` shape for services. Libraries should also get a completeness check if the language allows one (see the TS `__AssertImpl` trick).
4. **One test case per behavior and per invariant**, marked as pending so `countTodos` finds them. Group the cases per function so `hasTestBlock` can tell whether a function already has tests.
5. **User-owned files are created once.** The core never overwrites impl, index or test files. It only appends test blocks (`renderTestBlock`) and reports gaps (`missingImplMembers`).
6. **Generate every module kind.** Use the core helpers `apiOf`, `injectedDeps` and `compositionPlan` from `../blueprint`, so injection is decided by the core, not re-derived per language.
   - `kind: "service"` → a factory that takes its injected dependencies (`<X>Deps`, using `Pick` or the language's equivalent for `uses`) and returns `<X>Api`. With `implements`, `<X>Api` aliases the port's API.
   - `kind: "library"` → plain exported functions, imported directly.
   - `kind: "port"` → interface only, no impl or test file.
   - `kind: "composition"` → the contract file *is* the generated wiring: `compose<X>(overrides)` instantiates `compositionPlan(...).slots` in order.
7. **Import scanning covers every way a file can reference another module**, including type-only references (`import type`, `import("…")` types). If imports aren't file paths (Rust `crate::` paths, Python dotted modules, PHP namespaces, Go packages), implement `resolveImport`.
   Optional hooks:
   - `isRuntimeServiceImport`: when named imports let you tell a type import from a factory import (Rust).
   - `projectFiles`: for generated project-level files such as a crate root.
   - `naming`: for the `af context` brief.
   - `config.moduleDirCase` (via `defaults`): for snake_case module folders.
   - `declaredPackages(root)`: the dependencies the project manifest declares (Rust: `Cargo.toml`). Import roots outside this set are left to the compiler, which removes false "undeclared package" reports for primitives and local names.
   - `entryPoints`: srcRoot-relative globs of files that belong to no module (Rust: `main.rs`, `lib.rs`, `bin/**`), so they aren't reported as orphans.
8. **Generate fakes.** `renderTesting` produces `fake<X>(overrides)` for services and ports that others inject (every member throws "not stubbed" unless overridden) and `fake<X>Deps(overrides)` for services. The file is blueprint-owned and drift-checked.
9. **Render subscriptions and flows.** Contract test files iterate `testGroups(bp, m)` (API functions plus one group per `subscribes` entry), not just the API, so subscriptions get test todos and are appended later like functions. Flow tests (`renderFlowFile` / `renderFlowBlock` / `hasFlowBlock`) are pending tests that `countTodos` recognizes.
10. **Declare side-effect patterns** (`sideEffectPatterns`) for the language's ambient time, env, randomness, network and storage APIs, so `verify` can flag hidden dependencies.

## Signatures and types in other languages

Blueprint `signature` and `definition` strings are copied verbatim into generated code, so they're written in **the target language's type syntax**. The TypeScript adapter uses TypeScript type syntax. A Python adapter would expect e.g. `"(self, input: AddTaskInput) -> Task"`, and should check it in `validateModule` (TypeScript uses `validateSignatures`). Cross-module type references are found by matching identifiers against names other modules export, which works for any language with named types.

## Frameworks

A framework is usually a variation of an existing language, so there are two options:

- **Option on an existing adapter.** Small differences (test runner, import style) are handled by reading `config.testFramework`, `config.importExtension` or `config.options`. The TypeScript adapter handles `bun | vitest | jest` this way.
- **Derived adapter.** For bigger differences (e.g. React components as modules, NestJS providers, WordPress plugins), spread the base adapter and override what differs:

  ```ts
  import { typescript } from "./typescript";
  export const typescriptNest: LanguageAdapter = {
    ...typescript,
    id: "typescript-nestjs",
    description: "TypeScript + NestJS: services as @Injectable providers",
    renderImpl(bp, m) { /* @Injectable() class implementing <X>Api */ },
  };
  ```

Register the derived adapter like any other. It gets the full conformance suite for free.
