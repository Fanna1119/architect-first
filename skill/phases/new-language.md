# New language — build a language adapter

Goal: a working adapter for a language or framework the installed adapters don't cover, so every phase works for it as it does for TypeScript and Rust.

The rules and the full interface are in `languages/README.md` and `scripts/lib/languages/types.ts`. Read both first. For a model, read `languages/rust/adapter.ts` if the language's imports aren't file paths (packages, namespaces, dotted modules). Read `languages/typescript/adapter.ts` and `common.ts` if they are.

1. **Decide where it lives**, and ask the user if it isn't clear:
   - **project** (default): `.architect/languages/<id>/`. Committed with the project, so the team gets it. Right for one project's framework or layout.
   - **user** (`--user`): `~/.architect-first/languages/<id>/`. Available in every project on this machine.
   - **built-in** (`--builtin`): ships with the skill. Only when the user is working in their own clone of the architect-first repo and wants to contribute it. The conformance tests live there (`test/`).

   Never write into the installed skill folder for one project's needs: plugin updates overwrite it, and other projects would see the adapter.
2. **A framework variant of a supported language** (another file layout, test runner, entry points) is a derived adapter: `export default { ...typescript, id: "<id>", detect: [], … }`, overriding only what differs. Skip the skeleton, write that file directly, and go to step 5.
3. **Agree on the conventions with the user** before writing code. Keep it to one short list:
   - How a contract is expressed: interface, trait, protocol or abstract class.
   - How a service receives its dependencies (constructor, struct of interfaces…).
   - File names per module, and the test framework.
   - The pending-test marker that `countTodos` will count.
   - The typecheck and test commands.

   Mirror the TypeScript and Rust adapters wherever the language allows.

   **Stay with the language and its tools.** Each convention is the one the language's community already uses, and anything af needs from the build goes in the tool's own files: tsconfig `paths`, Cargo dependencies and features, Gradle source sets. Don't invent a parallel configuration that only af understands. If af needs information the tool has no field for, use the tool's slot for extensions (`[package.metadata.architect-first]` in Cargo.toml). The reason: the compiler, the editor and other developers then see the same project af sees, and nothing breaks when af isn't there.
4. Run `$AF languages new <id> --ext <ext> --detect <marker files> [--user | --builtin]`. It creates a skeleton adapter, and every language-specific member throws until you implement it. Implement the members in the order the file header gives. Project and user adapters import helpers from `"architect-first"`.
   - Stubs must contain `NOT_IMPLEMENTED: <module>.<fn>`, and `renderContract` must be deterministic (rules 1 and 2 in the guide).
   - Optionally write `example.json` next to the adapter: the to-do example with every type, signature and payload in the new language's syntax. For a built-in adapter it's required, plus `FIXTURES["<id>"]` in `test/conformance.test.ts`; run `bun test` after each group of members.
5. **Prove it compiles for real.** In the project (or a throwaway directory for a user or built-in adapter):
   - `$AF languages` lists the adapter without a "Skipped" message.
   - Run `$AF init --language <id>` if there's no blueprint yet, then `$AF approve` and `$AF scaffold`.
   - Run the language's typecheck. The skeleton must compile with every stub in place.
   - For a built-in adapter with the toolchain installed, add a test like `test/rust.test.ts` that does the same, skipped when the toolchain is missing.
6. Fill in `config.commands` in the adapter's `defaults`, so that `af verify --run` runs the typecheck and the tests.
7. **Workspaces** (optional): implement `workspace` (`importName`, `link`) so subsystems can use each other's modules. `importName` is the name the language imports another subsystem by (a path alias, the package or crate name from its manifest). `link` checks and adds the dependency in the build tool's own files. Without it, references fall back to relative file paths.

Set the adapter's `registry` to its deps.dev package system (`npm`, `cargo`, `pypi`, `go`, `maven`, `nuget`, `rubygems`), or to `git` when packages are identified by their repository, as with Swift. If none of those fit, leave it out: library research is then done by hand, and `af libs add` records libraries without evidence. Don't add a registry client as part of this phase.

**Done when:** a scaffold passes the language's own typecheck (and, for a built-in adapter, `bun test` passes). Report where the adapter lives, what the conventions are, and anything the adapter can't enforce in this language. For example, Rust has no `Pick`, so it enforces `uses` in tests instead.
