# Audit — detect architectural drift

Goal: a short list of the places where the code has drifted from the approved architecture in ways `af verify` can't see, each with a proposed fix. Code isn't changed in this phase; the user decides what to fix.

1. Run `$AF verify --run` and `$AF status` for what the tool can see.
2. Compare `.architect/decisions.md` with what's changed: for any module whose contract differs from earlier approval (check git history of `blueprint.json` when available), confirm a decision entry exists.
3. Look for workarounds the tool can't see. Targeted greps find most of them quickly:
   - type escapes in impl files. TypeScript: `as any`, `as unknown as`, `@ts-ignore`, `@ts-expect-error`. Other languages: their equivalents.
   - exports from the impl file that aren't in the contract (services: anything besides `create<X>`)
   - modules that keep state duplicating another module's responsibility
   - DI smells that `af verify` can't see: module-level mutable singletons, service locators/registries, `new` on collaborators inside impl files, optional deps with silent defaults, `uses` lists that have grown to the whole API, tests that bypass the fakes by monkey-patching modules
4. **Invariants vs. constants.** For each module with numeric invariants ("at most 3 requests in flight", "retries 5 times"), grep the module's implementation for `const`/`static` items and numeric literals and compare them with the invariant's numbers. List every mismatch for review; the fix is either the code or the invariant (via a decision), never a silent gap.
5. Report a short table: finding, module, severity (blocking / should-fix / note), and a proposed fix. Propose blueprint changes as contract change requests (see `phases/implement.md`).
