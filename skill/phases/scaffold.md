# Phase 4 — Scaffold

Goal: a skeleton for every approved module that compiles. Generation is done entirely by the script. Don't write any of these files by hand.

1. Run `$AF scaffold --dry-run`, then `$AF scaffold`.
   - The contract file (`contract.ts`) is (re)generated every time and owned by the blueprint.
   - The **testing** file (`testing.ts` …) is also generated every time. It holds `fake<X>(overrides)` for every service and port others inject, and `fake<X>Deps(overrides)` for testing a service in isolation.
   - **Composition roots** are fully generated: `compose<X>(overrides)` instantiates every service in dependency order and binds ports. Never hand-wire.
   - Ports get no impl or test file. Their behaviors are tested through each implementation.
   - The impl, index and test files are created only when missing, and never overwritten.
   - When an API member is added to the blueprint later, its tests are appended and any gap in the impl file is reported. Add the stub by hand, copying the pattern of the existing stubs. It must contain `NOT_IMPLEMENTED: <module>.<name>` so progress tracking can count it.
   - **Flows**: one pending end-to-end test per `blueprint.flows` entry in `tests/flows.rs` / `tests/flows.test.ts` (or `config.flowTests`), created once and appended to for new flows.
   - **Subscriptions** get a test todo each in the module's test file.
2. Run `$AF verify --run`. The typecheck must pass. Test todos are expected at this point.
3. If the project lacks the tooling `config.commands` expects, add the smallest config that satisfies it:
   - **typescript**: a strict `tsconfig.json` (`bun init` style).
   - **rust**: a `Cargo.toml` (`cargo init --lib`). `af scaffold` generates `src/lib.rs` with one `pub mod` per approved module. If `lib.rs` already holds user code, it's left alone and the needed lines are printed. If an API is `async`, add `async-trait` to `[dependencies]`.
4. If typecheck fails, the cause is almost always the blueprint (a type typo, a missing dependency), not the generated code. Fix it in the blueprint, log a decision if the module was already approved, and scaffold again.

Report: the number of modules, stubs and test todos, plus the first entries from `$AF next`.
