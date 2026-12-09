# Phase 1 — Discover

Goal: a short, unambiguous `.architect/requirements.md` that the user has confirmed. Architecture and code come later, because every later phase is derived from this scope.

1. If `.architect/` doesn't exist, run `$AF init <project-name>`. It detects the language from the project's marker files (`tsconfig.json`/`package.json` → typescript, `Cargo.toml` → rust).
   - If init reports no language or several, ask the user, using `$AF languages` for the options. In an empty folder, also ask what they want to build it in. Then run `$AF init <project-name> --language <id>`.
   - Record the language and runtime under *Constraints*.
   - From now on `config.language` decides the syntax of every `signature`, `definition` and `payload` you write. Use the adapter's example blueprint (`$AF languages` shows its path). If the language changes later, rewrite the specs: `af validate` rejects signatures in the wrong syntax.
2. **Later iterations:** before rewriting `requirements.md`, move the previous iteration's *Scope* and *Out of scope* into `.architect/iterations/NN.md` (next free number, with the date and a one-line summary at the top). Keep Goal, Constraints and the flows that still apply. The history of what each iteration promised only survives this way.
3. If code already exists, an overview is enough at this stage: the file tree (depth 2–3), the package manifest and the README. Record what must be kept under *Constraints*.
4. Fill in `requirements.md` from what the user has said. Ask about the gaps in one batch (a few questions, each with a recommended default), so the user answers once instead of in a long back-and-forth. Usual gaps:
   - the first usable slice (what's in *this* iteration)
   - runtime, framework and persistence constraints
   - the actors and their 3–7 key flows
5. Move everything not needed for the first slice into **Out of scope**. Every item in scope becomes contracts to specify and maintain, so a small first slice is cheaper and gets to working software sooner.
6. Anything unresolved goes under **Open questions**.

**Gate:** show the Scope and Out-of-scope lists in a few lines and ask the user to confirm. Then continue to `research` (build-vs-library for the generic capabilities), and after that to `design`.
