# Review — an independent review of a change, with verified findings

Goal: a review of a change set that reports only findings that hold up. The script builds the context and runs the static checks. You read the change through each lens, challenge every finding, and report what survives. This works on any git repository. With a blueprint, the review also checks the change against the architecture: contracts, boundaries, decisions and generated files.

## 1. Start a round

Pick the scope the user wants:

| Command | Scope |
|---|---|
| `$AF review` | uncommitted changes (default) |
| `$AF review --staged` | what's about to be committed |
| `$AF review --base main` | everything since the branch left `main`, including uncommitted changes (a pull request) |

The brief lists:
- the changed files and lines, and the module that owns each file
- the affected modules with their dependencies and dependents
- the importers of changed files (call sites that can break)
- the decisions about these modules
- the project rules in `.architect/review-rules.md`
- the static-check findings, already recorded

If the project has conventions to enforce and no `.architect/review-rules.md`, offer to create it from `templates/review-rules.md`.

Read the changed lines and as much surrounding code as you need to judge them. For a module, `$AF context <id>` gives its contract and dependency signatures without opening other files.

## 2. Review through each lens

The lenses below are what a finding can be about; each finding is recorded under one of them. Usually you review the change yourself. When it's too large to hold in one context, split it by the code each part needs (modules or groups of files), not by lens: each subagent gets the brief for its part, looks through every lens, and returns findings as `lens · severity · file:line · title · evidence · fix`.

- **correctness**:
  - logic errors, unhandled cases (empty, null, overflow, concurrency)
  - error paths
  - behavior that contradicts the contract's documented behaviors and invariants
  - callers (the importers) that this change breaks
- **security**:
  - injection (SQL, shell, HTML, path)
  - authentication and authorization checks
  - secrets in code or logs
  - unsafe deserialization
  - untrusted input reaching a sink without validation
- **performance**:
  - work inside loops that belongs outside
  - N+1 queries or requests
  - unbounded growth (memory, lists, retries)
  - blocking I/O on hot paths
  - needless copies or allocations in tight code
- **architecture** (with a blueprint):
  - Does the change violate a decision in `decisions.md`?
  - Does it add a dependency the blueprint doesn't declare?
  - Does it cross a module boundary or reach into internals?
  - Does it duplicate something another module already does?
  - Does it contradict a contract, its behaviors or invariants?
  - Does it hide a dependency (time, env, network) instead of injecting it?

  Without a blueprint, check coupling and layering by the code's own conventions.
- **tests**:
  - Is the changed behavior tested?
  - Do the tests assert outcomes, or only that nothing throws?
  - Are failure paths covered?
  - Did a test get weaker or get deleted?
- **maintainability**:
  - names that mislead
  - functions doing several things
  - dead code
  - copy-paste
  - comments that contradict the code

  Report only what costs the next reader real time, not style preferences the formatter or linter owns.

Apply the project rules from `.architect/review-rules.md` as well.

Record each candidate finding:

```
$AF review add <lens> <severity> <file[:line]> "<title>" --evidence "<what in the code shows it>" --fix "<concrete change>"
```

Severity:
- **critical**: exploitable, or loses or corrupts data
- **high**: wrong behavior users will hit, or an architecture rule broken
- **medium**: wrong in an edge case, or a maintainability cost with a real price
- **low**: minor

Every finding needs evidence that points at code, not a general worry.

## 3. Confirm or reject each finding

The report is only worth reading if what it calls confirmed holds up, so every finding, including the static checks marked unverified, gets a verdict before the report. A finding is confirmed when you can show it, not when it seems plausible:

- Can it actually happen? Is the code path reachable with real inputs?
- Is it already handled somewhere else (a caller, a guard, the type system, the framework)?
- Was it introduced or touched by this change? Older problems are out of scope unless they're severe. Record those separately.
- Can a test show it? Where it's feasible, write a failing test. If the finding is confirmed, keep that test: it becomes the regression test for the fix.
- Do the tools agree? Run `$AF verify --run` (typecheck, tests, lint from `config.commands`) when the finding claims something they can check.

Record the verdict with how you checked it:

```
$AF review verify R-004 --confirm --reason "failing test in src/x/impl.test.ts reproduces it"
$AF review verify R-007 --reject --reason "guarded by the caller: src/api/routes.ts:31"
```

If you can't show it, reject it or leave it unverified and say why. A short report the user trusts beats a long one they have to triage. For a high-stakes finding you're unsure of, a fresh subagent that sees only the code and the claim (not your reasoning) is a useful second look; it isn't needed for every finding.

## 4. Report

Run `$AF review report`. It writes `.architect/REVIEW.md`. Show the user:
1. the confirmed findings, most severe first, with file:line, evidence and fix
2. how many were rejected as false positives
3. `$AF progress`

Don't fix anything unless the user asks. If they do:
- fix one finding at a time and keep the regression test
- mark it with `$AF review resolve <id>`, or `--wontfix --reason "…"` when the user decides not to fix it
- run `$AF review` again with the same scope

Static-check findings close by themselves once the check no longer fires. A finding that needs a contract change is a contract change request (`phases/implement.md`), so the fix goes through the blueprint rather than around it.

Posting findings to a pull request is outward-facing: do it only when the user asks, for example as `gh pr review` comments.

**Done when** no confirmed critical or high finding is open, which `af verify` enforces, and every finding is verified, resolved, or explicitly won't-fix.
