# QA Handoff: what a person still has to test

Goal: a practical list of scenarios for the person who tests the software by hand. Every scenario is derived from this project (its requirements, decisions, contracts, flows, review findings and the gaps in its automated tests) and says plainly whether a test already covers it.

This phase comes after implementation and review:

| Step | Answers | Done by |
|---|---|---|
| Review (`phases/review.md`) | Is the change correct, safe and maintainable? | reading the code |
| Verification (`af verify --run`) | Do the build, typecheck, tests and boundaries pass? | tools |
| **QA Handoff** | What should a person check in the running software? | a person, from this list |

**The handoff is a list of things to test. It is never a statement that anything was tested or that the software is good.** You write scenarios. You never run a manual scenario yourself, never record a result the user didn't report, and never write "tested", "verified" or "works" about a scenario that only exists on paper.

## 1. Collect the sources

```
$AF qa
```

The brief lists:
- the requirements: scope, key flows and constraints (platforms, browsers, performance, data)
- each flow and its end-to-end test: written, still a todo, or missing
- for each module, which behaviors and invariants have a real test and which are still a todo
- review findings: open ones and won't-fix ones are known risks to check by hand; resolved ones need a regression check
- the environment variables the code reads, the ports and what implements them, and the libraries
- the scenarios recorded so far

Read `decisions.md` for decisions that change behavior a user can see (limits, defaults, ordering, retries). For a module you need more detail on, `$AF context <id>` gives its contract.

## 2. Derive the scenarios

Derive each scenario from a source in the brief. Don't add generic checklist items ("test on mobile", "check performance", "try invalid input") unless a requirement, constraint, contract or finding makes them concrete. A scenario a person can't run without guessing is not finished.

Where scenarios come from:

| Source | Scenarios |
|---|---|
| a requirement in scope, a key flow | **functional**: the user's path through the running app, start to finish |
| a behavior or invariant whose test is still a todo | **functional** or **edge**: the behavior, checked by hand until a test exists |
| an error in a contract (`throws`), a limit, an empty or boundary value in a behavior | **edge**: the exact input that triggers it and what the user should see |
| a security finding, an auth or input boundary, a secret, an env variable | **security**: the concrete attempt (another user's id, a script in a title, a missing token) and the expected refusal |
| a UI module, a key flow that a person sees | **ux**: layout, wording, focus and keyboard, error messages, loading and empty states |
| a port implemented against a real system (database, HTTP API, file system, queue) | **integration**: the real system, including it being slow, down or returning errors |
| a constraint (browsers, OS, devices, locales), an env variable, a config command | **environment**: each platform the requirements name, with and without the variable set |
| a resolved review finding | a regression check: the original problem no longer happens |
| a won't-fix finding | a known risk: how to recognize it, so the tester doesn't report it as new |

Priority:
- **critical**: a key flow, data loss or corruption, or a security boundary
- **high**: a requirement in scope, or a failure users will hit
- **medium**: an edge case with a real cost, or a constraint on a secondary platform
- **low**: polish

Steps are concrete: real values, where to click or what to call, in order. The expected result is observable: what appears, what is stored, what is refused, with the message.

## 3. Mark automation honestly

Decide for each scenario whether an automated test already covers it:

- **automated** (`--automated <test file[:test name]>`): a real test (not a todo) checks exactly this, through the same path. Name the test. `af qa add` refuses the claim while every test for the cited module or function in that file is still a todo.
- **partial** (`--partial <test file[:test name]>`): a test covers part of it, for example the logic with fakes, but not the real database, browser or device. A person still runs it.
- no flag: it needs a human. This is the default whenever you aren't sure.

Things that are never fully automated here: how it looks and reads, real browsers and devices, real external systems, and anything a test replaces with a fake.

## 4. Record them

```
$AF qa add functional critical "Add a task and complete it" \
  --step "Open the app with an empty list" --step "Add a task titled 'Buy milk'" --step "Mark it done" \
  --expect "The task shows as done with today's completion time; reloading keeps it done" \
  --source flow:add-and-complete,req:"Complete a task"
$AF qa add edge high "A whitespace-only title is refused" \
  --step "Add a task titled '   '" \
  --expect "An error says the title is empty; no task is added" \
  --source task.newTask --partial src/task/impl.test.ts
```

Types: `functional`, `edge`, `security`, `ux`, `integration`, `environment`. Sources: `flow:<id>`, `<module>`, `<module>.<fn>`, `R-001` (a review finding), `D-001` (a decision), `req:<text>` (a line in requirements.md). Every scenario needs at least one source; that's what keeps the list derived rather than generic. Drop a scenario that turned out to be wrong with `$AF qa remove <id>`.

Keep the list to what a person can get through. Every key flow and critical risk gets a scenario; long tails of low-priority edge cases do not.

## 5. Hand over

Run `$AF qa report`. It writes `.architect/QA.md`. Then tell the user, in this order:

1. **Verified automatically**: only what `$AF verify --run` actually ran and passed in this session (typecheck, tests, lint), with the counts it printed. If you didn't run it, say so.
2. **Needs a human**: the number of scenarios by priority, and the path to `.architect/QA.md`.
3. **Known risks**: open and won't-fix review findings, flows without a real end-to-end test, behaviors still without a test.

Wording to use: "scenarios to test", "covered by `<test>`", "not yet run". Wording to avoid about anything a person hasn't run: "tested", "verified", "passes", "works", "QA complete".

## 6. Results

Results come from the person who ran the scenarios. When the user reports them:

```
$AF qa result Q-001 Q-004 --pass
$AF qa result Q-002 --fail --note "accepts a title of only tabs"
```

Results can't be recorded for automated scenarios: `af verify --run` reports those. A failed scenario is a bug report: reproduce it with a failing automated test where you can, fix it (with a review if the user wants one), then ask the user to run the scenario again. Record a pass only when they report it.

`$AF progress` shows "human QA passed" (passed / scenarios for a human). `$AF verify` fails while a failed critical or high scenario is open, and lists scenarios not yet run.

**Done when** the handoff is delivered: every key flow, critical risk and constraint has a scenario with a source, automation is marked honestly, and `.architect/QA.md` is written. Whether the scenarios pass is for the person running them to report.
