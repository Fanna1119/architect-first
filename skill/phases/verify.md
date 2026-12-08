# Phase 5 — Verify

Run `$AF verify --run`. It checks:

| Check | Failure means | Fix |
|---|---|---|
| Blueprint | schema, layer, cycle or reference error | edit the blueprint |
| Contracts | the contract file ≠ blueprint | someone hand-edited it: move the change into the blueprint (with a decision entry) and scaffold, or revert it |
| Blueprint (approval) | `contract changed since approval`: an approved module's contract was edited without `af reopen` | `af reopen <id> --reason "…"`, then `af approve <id>` |
| Boundaries | an import of an undeclared module, or of another module's internals. Test files may also import the public surface of same- or lower-layer modules | import from its `index`, or add `dependsOn` (a design change, so log it) |
| Injection | a module imports a **service** at runtime instead of receiving it via `deps`, or production code imports another module's fakes | receive it through `deps` and import only types/errors from its `contract`; only composition roots import factories |
| Contracts (fakes) | a generated testing file ≠ blueprint | revert it; fakes are generated |
| Hidden dependencies (warning) | `Date.now()`, `process.env`, `fetch(`, `Math.random()` and similar outside infrastructure | inject a clock/config/http/id service. If the module really is an edge adapter, set `allowSideEffects: true` on it |
| Subscriptions (warning) | an implemented module never mentions an event it `subscribes` to | handle it, or remove the subscription (with a decision) |
| Orphans (warning) | a file under `srcRoot` belongs to no module (entry points such as Rust `main.rs`, `lib.rs`, `bin/*` are exempt) | move it into a module, or declare a new one |
| Progress | stubs, test todos and end-to-end flow todos remaining | implement; flows last |
| Commands | typecheck, test or lint failed | fix the code; only the last 40 lines are shown |

A clean verify means the skeleton or implementation is consistent with the architecture. Run it at the end of every phase from scaffold onward, and after every module is implemented.

**Iteration done** = `af verify --run` is green, `af status` shows every module in scope complete, **and** the flows line shows 0 todos: every flow of the iteration has a real end-to-end test, kept in the repository. If the iteration was reviewed (`af review`), no confirmed critical or high finding may be open; `af verify` fails on those. Then hand over to the person who will test it: the QA handoff phase (`phases/qa-handoff.md`) lists what still needs a human. A failed critical or high scenario also fails `af verify`.
