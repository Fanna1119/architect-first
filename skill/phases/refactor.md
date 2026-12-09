# Refactor — bring an existing codebase into architect-first

Goal: an existing project restructured into approved modules with contracts and injected dependencies. Along the way, duplication is removed, hand-rolled generic code is replaced by libraries, and libraries that don't earn their place are removed. Behavior stays the same: the flow tests that pin it can't tell a new feature from a regression, so features wait for a later iteration.

The rules of the skill apply unchanged. The difference: the modules adopt code that already exists instead of getting new code.

## 1. Scan

1. If there's no `.architect/`, run `$AF init`. If the code doesn't live in `src/`, set `config.srcRoot`.
2. Copy `templates/refactor.md` to `.architect/refactor.md`.
3. Run `$AF scan` (use `--depth 2` when `src/` has only a few big folders) and paste its output into the **Scan** section.
4. Run `$AF libs check <every package from the manifest>` and keep the lines for the library findings.

The scan shows where reading pays off: the largest parts, the duplicated blocks, the files with generic names, and the cycles.

## 2. Pin the current behavior first

1. Write `.architect/requirements.md` as **what the code does today**: goal, the main user flows, and the constraints you can see.
2. Record each main flow with `$AF flow add <id> --title "…" --step "…"`, then run `$AF scaffold` to create the pending flow tests.
3. Turn each flow test into a real end-to-end test against the current code, through its existing entry point, and make it pass. These are the characterization tests, and they stay green through every later step: that's what proves the refactor kept the behavior. If something can't be tested end to end, say so in the plan.

**Gate 1:** the user confirms the behavior to preserve and that the flow tests pass.

## 3. Findings and plan (in `.architect/refactor.md`)

- **Shorten.** For each duplicated block, decide which module owns the shared function. Split large files by responsibility, not by size alone. Delete dead code.
- **Replace with a library.** Look at hand-rolled generic code: the files with generic names, plus what you saw while reading. Follow the research phase rules (`phases/research.md`): evidence from `af libs check`, I/O libraries behind a port, and core business logic always stays in-house. Only propose a replacement when it removes real code and risk.
- **Remove or replace libraries.**
  - *Never imported*: remove it, unless it's a tool (CLI, type package, build plugin).
  - *Trivial*: a package imported by 1–2 files for something a few lines can do. Inline it.
  - *Deprecated or dead*: ✗ in `af libs check`. Replace it.
  - *Overlapping*: two libraries for the same job (two date or HTTP libraries). Keep one.
- **Structure.** Plan to break every import cycle. Every hidden dependency becomes an injected service (clock, config, http client, storage).
- **Target module map.** Use the design phase rules (`phases/design.md`). Start from the top-level parts in the scan: a part that is already cohesive becomes a module with `"path"` set to its current directory, so the code stays where it is. Split parts that do several things, and merge parts that only make sense together.
- **Migration steps.** List them in dependency order, lowest layer first. Each step must be small enough to leave the app working with green flow tests. Library changes are separate steps, one library per step.

**Gate 2:** the user approves the refactor plan. This covers the design gate. For a refactor of 2 modules or fewer, it also covers specify.

## 4. Specify the contracts

Follow `phases/specify.md`, describing the **current** behavior: the functions other parts actually call, the types they pass, and the errors they throw. Where the current API is wrong, record the change in the plan and in `decisions.md`, so the user sees every behavior change the refactor makes. Then run `$AF approve`.

## 5. Migrate, one step at a time

For each step, in order:

1. Run `$AF scaffold <id>`. Existing files are never overwritten: `contract`, `testing` and missing files are generated next to the existing code.
2. Move the existing logic into the impl, behind the factory and its `deps`. Moving rather than rewriting keeps the behavior the flow tests pinned. Collaborators come in through `deps`. Hidden dependencies become injected services.
3. Point callers at the module's public surface (`index` / `contract`), or at `deps` for services. Delete the old file once nothing imports it.
4. Turn the module's test todos into real tests. Existing tests of this code move into the module.
5. Run the flow tests and `$AF verify --run`. Both must pass before the next step. `af verify` lists files outside any module: that list is the legacy code still to migrate.
6. Tick the step in `refactor.md`. Show the user `$AF progress`.

Library steps: add the new library with `$AF libs add`, switch the code over, remove the old package from the manifest, and keep the flow tests green.

**Done when** every step is ticked, `af verify --run` is green with no files outside a module, the flow tests pass unchanged, and the manifest no longer contains the packages marked for removal. Report: lines before and after (`af scan`), packages removed and added, and cycles and hidden dependencies removed.
