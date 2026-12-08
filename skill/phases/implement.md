# Phase 6 — Implement `<module>`

Goal: implement **one** module against its frozen contract, with the minimum context.

## Pick the module
If no id is given, take the first entry from `$AF next`. Its dependencies are already implemented.

## Load context (and nothing more)
Run `$AF context <id>`. Its output is the whole brief: responsibility, types, API with behaviors, invariants, dependency signatures (inlined), files and rules. Read only this module's impl and test files (paths are listed in the brief). **Don't** read the blueprint, other modules' impl files, or the whole tree.

## Loop
1. **Tests first.** Turn every `test.todo` into a real test that exercises the behavior through the public API. Build services with the generated fakes, stubbing only the members the test needs:
   ```ts
   const emitted: unknown[] = [];
   const todoList = createTodoList(fakeTodoListDeps({
     clock: fakeClock({ now: () => new Date("2026-01-01") }),
     events: fakeEvents({ emit: async (e, p) => { emitted.push([e, p]); } }),
   }));
   ```
   An unstubbed member throws ("fake clock.now was called but not stubbed"), which shows exactly which collaborations a behavior relies on. For a port implementation, the tests are the port's behaviors.

   Tests may use the public surface (index/contract/testing) of any module in the **same or a lower layer**, even one the subject doesn't depend on, e.g. a real domain value to back a fake. Only production code is limited to `dependsOn`.
2. **Implement** each `NOT_IMPLEMENTED` stub, using collaborators **only through `deps`**:
   - Don't import or construct another service, and don't use module-level singletons.
   - Import only the third-party packages listed in the brief. Need another one? That's an architecture decision, so stop and raise a contract change request. The research phase checks it with `af libs check` first.
   - Don't read time, env, randomness or network directly. Use the injected service. If you need one that isn't declared, that's a contract change request.
   - Private helpers may go in new files inside the module directory.
3. Run `bun test <module dir>` (or the configured runner scoped to the module) until it's green, then run `$AF verify --run`.
4. Check that `$AF status` shows the module as `complete` (0 stubs, 0 todos), and show the user `$AF progress` in a code block.
   When the user wants a review before moving on, run the review phase (`phases/review.md`) on the module's changes.
5. **Invariants match the code.** If the implementation uses a different or stricter value than an invariant states (the invariant says "at most 3 in flight", the code allows 2), don't leave the gap: either follow the invariant, or update the invariant through a decision (`af reopen` + `decisions.md`). Tests assert the invariant's number exactly, not a looser bound.

## Flows: the iteration's acceptance tests

When every module a flow lists is complete, turn the flow's pending test (in `tests/flows.*`, see `$AF status`) into a real end-to-end test: build the app with the generated composition root, override only what must not leave the process (network, real disk) with in-memory implementations, and drive it through the public API or entry point the way a user would. For UI modules, render at least one frame headlessly.

**An iteration is not done until each of its flows has a real end-to-end test.** Keep these tests in the repository; never delete them after they pass. They are the regression suite for the next iterations.

## When the contract is wrong
**Stop. Don't work around it** (no extra exports, no casts, no reaching into other modules, no importing a service you weren't given). Report a *contract change request*:

```
CONTRACT CHANGE REQUEST — <module>
Problem:   what can't be implemented or tested as specified
Proposal:  the exact blueprint change (fields/signatures)
Impact:    modules whose contracts or implementations would change
```
Once the user approves it, edit the blueprint, append to `.architect/decisions.md`, run `$AF scaffold`, and continue.

## Scaling
To implement several ready modules, run one subagent per module from `$AF next`. Give each one only the `af context <id>` output and these rules. Modules returned together by `next` are independent of each other.
