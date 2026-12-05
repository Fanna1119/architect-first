# Phase 1 — Discover

Goal: a short, unambiguous `.architect/requirements.md`. No architecture or code yet.

1. If `.architect/` doesn't exist, run `$AF init <project-name>`. It detects the language from the project's marker files (`tsconfig.json`/`package.json` → typescript, `Cargo.toml` → rust).
   - If init reports no language or several, ask the user, using `$AF languages` for the options. In an empty folder, also ask what they want to build it in. Then run `$AF init <project-name> --language <id>`.
   - Record the language and runtime under *Constraints*.
   - From now on `config.language` decides the syntax of every `signature`, `definition` and `payload` you write. Use the matching example (`templates/blueprint.example.json` for TypeScript, `blueprint.example.<id>.json` otherwise). If the language changes later, rewrite the specs: `af validate` rejects signatures in the wrong syntax.
2. **Later iterations:** before rewriting `requirements.md`, move the previous iteration's *Scope* and *Out of scope* into `.architect/iterations/NN.md` (next free number, with the date and a one-line summary at the top). Keep Goal, Constraints and the flows that still apply. Never just overwrite it: the history of what each iteration promised only survives this way.
3. If code already exists, get a cheap overview only: the file tree (depth 2–3), the package manifest and the README. Don't read source files in bulk. Record what must be kept under *Constraints*.
4. Fill in `requirements.md` from what the user has said. Find the gaps and ask about them in **one** batch of questions (at most 4, each with a recommended default). Usual gaps:
   - the first usable slice (what's in *this* iteration)
   - runtime, framework and persistence constraints
   - the actors and their 3–7 key flows
5. Move everything not needed for the first slice into **Out of scope**. Be aggressive about it, because every item in scope becomes contracts to maintain.
6. Anything unresolved goes under **Open questions**.

**Gate:** show the Scope and Out-of-scope lists in a few lines and ask the user to confirm. Then continue to `research` (build-vs-library for the generic capabilities), and after that to `design`.
