# Phase 6 — Implement `<module>`

Goal: one module implemented against its frozen contract, working from its brief rather than the whole codebase. Without an id, take the first module from `$AF next`; its dependencies are already done.

`$AF context <id>` is the brief: responsibility, types, API with behaviors, invariants, the dependency signatures (inlined), the files to work in, and the allowed packages. Other modules are reachable only through those signatures, so their files rarely need opening.

## Done when

- `$AF status` shows the module `complete`: no `NOT_IMPLEMENTED` stubs and no test todos left.
- Every former test todo is a real test of the behavior through the public API.
- `$AF verify --run` is green: typecheck, tests, boundaries, no contract drift.
- The code matches the invariants exactly. If the code needs a different value than an invariant states (say "at most 3 in flight" vs 2), either follow the invariant or change it through a decision (`af reopen` + `decisions.md`). Tests assert the invariant's number, not a looser bound, so the blueprint stays a true description of the code.

Then show the user `$AF progress`. If they want a review before moving on, `phases/review.md` covers it.

## Boundaries, and why

- **Collaborators come through `deps`.** Don't import, construct or look up another service, and don't use module-level singletons. Each consumer must stay testable with fakes and replaceable at the composition root.
- **Time, env, randomness and network come from injected services.** Reading them directly makes tests nondeterministic and hides a dependency the blueprint doesn't show. If you need one that isn't declared, that's a contract change request.
- **Only the packages listed in the brief.** A new package is an architecture decision (it goes through `af libs check` in research), so it's a contract change request too.
- **Private helpers** may go in new files inside the module directory.

Build services in tests with the generated fakes, stubbing only what the test needs. An unstubbed member throws ("fake clock.now was called but not stubbed"), which shows which collaborations a behavior relies on:

```ts
const emitted: unknown[] = [];
const todoList = createTodoList(fakeTodoListDeps({
  clock: fakeClock({ now: () => new Date("2026-01-01") }),
  events: fakeEvents({ emit: async (e, p) => { emitted.push([e, p]); } }),
}));
```

Tests may use the public surface (index/contract/testing) of any module in the same or a lower layer, e.g. a real domain value to back a fake. Only production code is limited to `dependsOn`. For a port implementation, the tests are the port's behaviors.

## When the contract is wrong

If the module can't be implemented or tested as specified, report it to the user before changing anything:

```
CONTRACT CHANGE REQUEST — <module>
Problem:   what can't be implemented or tested as specified
Proposal:  the exact blueprint change (fields/signatures)
Impact:    modules whose contracts or implementations would change
```

A workaround (extra exports, casts, reaching into another module, importing a service you weren't given) would make the code disagree with the approved design, and the next scaffold or `af verify` would surface it anyway. Once the user approves the change: edit the blueprint, append to `.architect/decisions.md`, run `$AF scaffold`, and continue.

## Flows: the iteration's acceptance tests

Once every module a flow lists is complete, turn its pending test (in `tests/flows.*`; `$AF status` shows them) into a real end-to-end test:
- Build the app with the generated composition root.
- Replace only what must not leave the process (network, real disk) with in-memory implementations.
- Drive it through the public API or entry point the way a user would. For UI modules, render at least one frame headlessly.

The iteration is done when every flow has a real test. These tests stay in the repository as the regression suite for later iterations.

## Several modules at once

Modules that `$AF next` returns together are independent, so they can be implemented in parallel when there are several sizeable ones: one subagent per module, each given only its `af context <id>` output and the boundaries above. For one or two small modules, doing them yourself is cheaper.
