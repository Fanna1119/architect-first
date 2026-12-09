# Phase 1b — Research (build or use a library)

Goal: for every **generic** capability the scope needs, decide deliberately whether to build it or use an existing library. Record the evidence in `.architect/research.md` and the approved libraries in `blueprint.libraries`. **No modules yet.**

Read `.architect/requirements.md`. You can also run this phase on its own later (`research <need>`), e.g. when an implementer asks for a package.

## 1. Split the scope: core vs. generic

Go through the scope and flows and list the capabilities. Mark each one:
- **Core**: the business logic that makes this project different (the to-do rules, pricing, scheduling policy). **Build it.** A library rarely fits, and owning it is the point of the project.
- **Generic**: solved problems where a library may fit, such as:
  - validation/parsing, dates/time zones, ids
  - HTTP clients/servers, routing, database drivers/ORMs, migrations
  - auth/crypto, email, queues, caching, logging
  - Markdown/CSV/PDF, i18n
  - UI components, state/data fetching
  - for Rust: serde, error handling, async runtime, CLI parsing

  Each of these is a research candidate.

Skip trivial needs. If something is under ~30 lines on the standard library, write it. Every dependency has a cost: updates, security advisories, bundle size, and API churn.

## 2. Find and check candidates (the script does the lookups)

For each generic capability:
1. List 2–4 candidates. Use the ones you already know are established, plus a registry search:
   `$AF libs search "<capability words>"`. It shows two lists: the registry's own search (npm and Cargo) and GitHub repositories in the project's language, as a second opinion, plus the names both agree on. GitHub results are repositories, so look up the package name before checking it. Registry relevance is noisy, so always add the well-known names yourself.
   - Swift and other ecosystems deps.dev doesn't index: `--registry git`. The repository is the package (`$AF libs check apple/swift-argument-parser --registry git`).
2. Get the evidence in one call: `$AF libs check <a> <b> <c>`. It comes from deps.dev.
   - Each line shows the verdict, version, stars, last release date, OpenSSF Scorecard score, license and reasons. These numbers are the evidence; registry and GitHub pages would only repeat them.
   - **✗ reject**: deprecated, or no release for over 2× the policy window. Don't propose it.
   - **! warn**: old release, few stars, no repository activity in 90 days (this is also how archived repos show up), or a license outside the policy. It's usable only with a stated reason.
   - **"(stars are for the whole … repo)"**: a monorepo package. The stars describe the project, not this package.
   - Check TypeScript types yourself when it matters (the numbers don't cover them).
   - The thresholds are in `config.libraryPolicy`: `minStars` (default 500), `maxMonthsSinceRelease` (12) and `licenses`.
3. If web search is available, use it only for what the numbers can't show: known security issues, whether the library supports the project's runtime (Bun, edge, SSR, `no_std`), and whether a big breaking release is coming.

Choose on:
- **fit**: covers the need without a lot of glue
- **health**: active releases and maintainers
- **adoption**: stars
- **license**
- **footprint**: dependencies and size, especially in browser bundles
- **typing quality**
- **lock-in**: how hard it would be to replace

## 3. Decide how each library enters the architecture

- **Libraries that do I/O or that you might swap** (database, HTTP, email, payment, queue, storage SDKs): put them behind a **port**. The library is used only inside the implementation module in `app` (e.g. `mailer-resend` implements `mailer`). Domain and feature code never see it, so it stays fakeable and replaceable.
- **Pure utilities** (validation schemas, date math, serde): a library may use them directly. List them only in the modules that need them.
- **Frameworks** (React, TanStack, axum): these shape the app layer. Record them under *Constraints* in `requirements.md`, and keep them out of domain and feature modules.

## 4. Record it

- Write `.architect/research.md` from the template (`templates/research.md`). Add one section per capability with the candidates table (paste the `af libs check` lines), the decision, and the reason.
- **Gate:** show the user the decisions in a few lines: "validation → zod; dates → build on Temporal; email → port + resend", and wait for their approval. Libraries are hard to remove once code depends on them, so this is the user's call.
- **No new libraries?** If no generic capability in this iteration needs a new library (everything is core, trivial, or covered by an approved library), write "No new libraries: <one line why>" in `research.md` and continue to design **without a separate gate**. Mention it in the design gate summary ("research: no new libraries") so the user can still object.
- After approval, run `$AF libs add <pkg> --purpose "<capability>"` for each chosen library. This stores the evidence (stars, last release, license and the date checked) in `blueprint.libraries`. Add `--modules a,b` once the modules exist (during design or specify). It refuses ✗ packages unless you pass `--force` with a reason in `decisions.md`.
- Append a short entry to `decisions.md` for each library: what was chosen, which alternatives were rejected and why.

From then on, modules may import only the packages listed in their `packages`. `af verify` fails on any other third-party import (tests are exempt), and `af context` tells the implementer which packages are allowed. Re-check the libraries periodically with `$AF libs audit` (add `--update` to refresh the evidence). `af verify` reminds you once the evidence is more than 6 months old.

Then continue to `design`.
