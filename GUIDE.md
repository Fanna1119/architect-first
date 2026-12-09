# Guide: using architect-first

A short, step-by-step guide. You talk to Claude; Claude runs the `af` script. You mostly read, approve, and say "next".

---

## Part 1: Setup (once)

1. **Install Bun** (https://bun.sh). The script runs on Bun.
2. **Install the plugin** from inside Claude Code:
   ```
   /plugin install architect-first --marketplace Fanna1119/architect-first
   ```
   On older Claude Code versions: `/plugin marketplace add Fanna1119/architect-first`, then `/plugin install architect-first@architect-first`.
   Working on the skill itself? Clone the repo and link the folder instead: `ln -s /path/to/architect_first/skill ~/.claude/skills/architect-first`. Don't do both.
3. **Restart Claude Code** (or run `/reload-plugins`). Type `/` and check that `architect-first` appears.

---

## Part 2: Start a project

### TypeScript

1. Create the project the normal way:
   ```sh
   mkdir my-app && cd my-app
   bun init -y            # creates package.json + tsconfig.json
   ```
2. Open Claude Code in that folder.

### Rust

1. Create the crate the normal way:
   ```sh
   cargo new my-app --lib && cd my-app
   ```
2. Delete `src/lib.rs`: `rm src/lib.rs`. The skill generates this file. If you keep your own version, scaffold leaves it alone and prints the `pub mod` lines you need to add.
3. Open Claude Code in that folder.

### Other languages and frameworks

TypeScript and Rust are built in. For anything else (Kotlin, Python, a framework's own folder layout) you use an adapter that lives outside the skill:

- in the project, at `.architect/languages/<id>/`, committed so your team gets it too
- or in your own folder, `~/.architect-first/languages/<id>/`, for all your projects

Ask Claude for `/architect-first new-language <id>` and it builds one with you. Kotlin for Android is ready as an example: copy `examples/languages/kotlin` from the architect-first repo to `~/.architect-first/languages/`, create the app in Android Studio, and open Claude Code in the project folder.

> Claude picks the language from these files: `tsconfig.json`/`package.json` means TypeScript, `Cargo.toml` means Rust, and any adapter you added can name its own (Kotlin: `settings.gradle(.kts)`/`build.gradle(.kts)`). If it finds both or neither, it asks you.

---

## Part 3: The workflow

These steps are the same for both languages. Each one ends with you approving something. Nothing gets implemented until step 7.

1. **Describe what you want.**
   ```
   /architect-first
   ```
   Then explain the app in plain words. Claude asks a few questions and writes `.architect/requirements.md`: goal, scope, what's out of scope, and the main flows.
   **You:** check the scope and say "ok".

2. **Research libraries.**
   ```
   /architect-first research
   ```
   For common problems like validation, dates, HTTP and databases, Claude checks real packages: stars, last release, license, deprecated or archived. It proposes something like "validation → zod, email → resend behind a port".
   **You:** approve or change the choices.

3. **Design the modules.**
   ```
   /architect-first design
   ```
   Claude splits the app into modules (domain, features, ports, infrastructure) and shows which module depends on which.
   **You:** approve the module map.

4. **Specify the contracts.**
   ```
   /architect-first specify
   ```
   For each module Claude writes the types, function signatures, errors and expected behaviours into `.architect/blueprint.json`, in your language's syntax.
   **You:** read them and approve. This is the most important review: these signatures are frozen from here on.

5. **Generate the skeleton.**
   ```
   /architect-first scaffold
   ```
   The script generates everything from the blueprint: the contracts, empty stubs, fakes for testing, the wiring (composition root), and a pending test for every behaviour.
   - TypeScript: `src/<module>/contract.ts`, `impl.ts`, `index.ts`, `*.test.ts`
   - Rust: `src/<module>/contract.rs`, `imp.rs`, `mod.rs`, `tests.rs`, `testing.rs`, plus `src/lib.rs`
   - Kotlin (example adapter): `Contract.kt`, `Impl.kt`, `Module.kt` in `src/main`; `ContractTest.kt`, `Fakes.kt` in `src/test`

   The project compiles now, even though nothing is implemented yet.

6. **Check that it's sound.**
   ```
   /architect-first verify
   ```
   This runs typecheck and tests (`tsc`/`bun test` or `cargo check`/`cargo test`) and checks the rules: no forbidden imports, no unapproved packages, contracts unchanged.

7. **Implement, one module at a time.**
   ```
   /architect-first implement
   ```
   Claude picks the next module whose dependencies are done. It reads only that module's short brief, fills in the stubs and turns the pending tests into real ones. Repeat until `status` shows everything done.
   At the end, Claude writes a real end-to-end test for each flow (`tests/flows.test.ts` or `tests/flows.rs`). The iteration is done when those pass. Keep them: they catch regressions in later iterations.
   **You:** review each module as it lands.

8. **Check progress at any time.**
   ```
   /architect-first status
   ```
   You get a table per module and progress bars:
   ```
   overall                  ████████████░░░░░░░░  62%   3/7 modules complete
     contracts approved     ████████████████████ 100%   7/7 modules
     functions implemented  ...
   ```
   The percentage counts stubs and unwritten tests, so 100% means nothing is left to fill in. `verify` is what shows it passes.

9. **Change something later?** Just say so ("add a due date to tasks"). Claude reopens only the affected module (`af reopen task --reason "…"`, which logs the decision), updates the blueprint, re-approves just that module, regenerates, and only then changes the code. It never edits a contract by hand.
   Small iterations (no new libraries, at most 2 new modules) have fewer stops: research and design fold into the next gate.

10. **Already have a codebase?** Use refactor instead of steps 1–4:
    ```
    /architect-first refactor
    ```
    1. Claude scans the project (`af scan`): structure, cycles, duplicated code, unused or trivial packages, hidden dependencies.
    2. It writes end-to-end tests that pin what the app does **today**.
    3. It writes a refactor plan (`.architect/refactor.md`): what to shorten, what a library can replace, which libraries to drop, the target modules, and the migration steps.
    4. **You:** approve the plan.
    5. Then it migrates one module at a time. Every step keeps the tests green, so behavior never changes.

11. **Want a review of your changes?**
    ```
    /architect-first review              # uncommitted changes
    /architect-first review --base main  # a whole branch / pull request
    ```
    1. The script finds what changed and runs quick checks: secrets, debug output, hidden dependencies, duplicated code, broken module boundaries, hand-edited generated files.
    2. Claude reviews the change for correctness, security, performance, architecture, tests and maintainability.
    3. **Every finding is double-checked before you see it.** False positives are dropped and counted.
    4. You get a short report (`.architect/REVIEW.md`). Nothing is fixed until you say so.
    5. Open findings show up in `status` and `progress`. `verify` fails while a serious one is open.

12. **Before you ship: what should a person test?**
    ```
    /architect-first qa-handoff
    ```
    1. The script lists what the tests should come from: your requirements and constraints, the flows, every behavior that still has no real test, open and fixed review findings, env variables, and the real systems behind each port.
    2. Claude turns those into scenarios: steps, expected result, priority, type, and where each one comes from. No generic checklists.
    3. Each scenario says whether an automated test already covers it. That claim is checked: a test that's still a todo doesn't count.
    4. You get `.architect/QA.md`, a list to work through. **Claude doesn't test these and won't say they were tested.**
    5. Tell Claude what passed and failed (`af qa result Q-001 --pass`). A failed critical or high scenario makes `verify` fail until it's fixed and you run it again.

---

## Part 4: Running the script yourself (optional)

You don't have to, but you can:

```sh
AF="bun /path/to/architect-first/skill/scripts/af.ts"   # where the skill lives (clone or plugin cache)

$AF status                 # what's done, what's stubbed
$AF progress               # progress bars and overall percentage
$AF next                   # what can be implemented next
$AF verify --run           # full check incl. typecheck + tests
$AF libs check zod yup     # health of packages (deps.dev; the project's registry)
$AF libs search "http client"            # registry search + GitHub as a second opinion
$AF libs check apple/swift-nio --registry git   # a repository as the package (Swift)
$AF libs check serde anyhow --registry cargo    # Rust crates (also pypi, go, maven, nuget, rubygems)
$AF scan                   # facts about an existing codebase (for a refactor)
$AF review --base main     # start a code review of a branch; then: af review report
$AF qa                     # QA handoff sources; then: af qa report (writes .architect/QA.md)
$AF graph --mermaid        # dependency diagram
$AF docs                   # writes .architect/ARCHITECTURE.md
```

---

## Part 5: Good to know

1. **The blueprint is the boss.** `.architect/blueprint.json` defines everything. Generated files (`contract.ts` / `contract.rs`, `index.ts`, `lib.rs`) are overwritten by `scaffold`, so don't edit them.
2. **Your code lives in** `impl.ts` (TS) or `imp.rs` (Rust), plus tests. Scaffold never overwrites these.
3. **Dependencies are injected.** A service gets its collaborators passed in (`createX(deps)` in TS, `XDeps` with `Arc<dyn XApi>` in Rust) and never imports another service directly. That's why every module can be tested with the generated fakes.
4. **Packages are locked per module.** A module may only import the packages listed for it. Need a new one? That goes back through `research`.
5. **Rust specifics.**
   - Add the crates you approved to `Cargo.toml` yourself, e.g. `cargo add serde`.
   - If any signature is `async`, add `async-trait`: `cargo add async-trait`.
   - Pending tests are marked `#[ignore = "todo"]`; stubs are `todo!(...)`.
6. **TypeScript specifics.**
   - Install the approved packages with `bun add <pkg>`.
   - Pending tests are `test.todo(...)`; stubs throw `NOT_IMPLEMENTED`.
7. **Your language isn't supported?** Run `/architect-first new-language <id>` (e.g. `go`) in your own clone of the skill. Claude agrees the conventions with you, generates an adapter skeleton (`af languages new`), and fills it in until the built-in test suite passes. Library research (`af libs`) covers npm, Cargo, PyPI, Go, Maven, NuGet and RubyGems through deps.dev, plus any GitHub repository (`--registry git`, e.g. Swift packages).
8. **Want an example?** See `skill/languages/typescript/example.json` (TS) and `skill/languages/rust/example.json` (Rust). Both are a tiny to-do app.
