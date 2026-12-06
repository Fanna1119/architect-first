# New language — build a language adapter

Goal: a working adapter for a language the skill doesn't support yet, so every phase works for it as it does for TypeScript and Rust. This changes **the skill itself**, not the user's project. Tell the user that, and make sure they're working in their own copy or clone of the architect-first repo. The conformance tests live there (`test/`), not in the installed skill folder alone.

The rules and the full interface are in `scripts/lib/languages/README.md` and `scripts/lib/languages/types.ts`. Read both first. For a model, read `rust.ts` if the language's imports aren't file paths (packages, namespaces, dotted modules). Read `typescript.ts` and `es-common.ts` if they are.

1. **Agree on the conventions with the user** before writing code. Keep it to one short list:
   - How a contract is expressed: interface, trait, protocol or abstract class.
   - How a service receives its dependencies (constructor, struct of interfaces…).
   - File names per module, and the test framework.
   - The pending-test marker that `countTodos` will count.
   - The typecheck and test commands.

   Mirror the TypeScript and Rust adapters wherever the language allows.
2. Run `$AF languages new <id> --ext <ext> --detect <marker files>`. It creates a compiling skeleton and registers it, and every language-specific member throws until you implement it.
3. Implement the members in the order the file header gives. Run `bun test` in the repo after each group: the conformance suite runs against every registered adapter, and its failures are your checklist.
   - Write `templates/blueprint.example.<id>.json`: the to-do example with every type, signature and payload in the new language's syntax.
   - Add `FIXTURES["<id>"]` to `test/conformance.test.ts` (see the `rust` entry).
   - Stubs must contain `NOT_IMPLEMENTED: <module>.<fn>`, and `renderContract` must be deterministic (rules 1 and 2 in the guide).
4. **Prove it compiles for real.** In a throwaway directory:
   - Set up the language's own project.
   - Run `$AF init --language <id>` and copy in the example blueprint.
   - Run `$AF approve` and `$AF scaffold`.
   - Run the language's typecheck. The skeleton must compile with every stub in place.

   If the toolchain is installed, add a test like `test/rust.test.ts` that does the same thing, skipped when the toolchain is missing.
5. Fill in `config.commands` in the adapter's `defaults`, so that `af verify --run` runs the typecheck and the tests.

Set the adapter's `registry` to its deps.dev package system (`npm`, `cargo`, `pypi`, `go`, `maven`, `nuget`, `rubygems`), or to `git` when packages are identified by their repository, as with Swift. If none of those fit, leave it out: library research is then done by hand, and `af libs add` records libraries without evidence. Don't add a registry client as part of this phase.

**Done when:** `bun test` passes with the new adapter registered, and a scaffold of the example blueprint passes the language's own typecheck. Report what the conventions are, and list anything the adapter can't enforce in this language. For example, Rust has no `Pick`, so it enforces `uses` in tests instead.
