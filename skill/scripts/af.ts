#!/usr/bin/env bun
/**
 * architect-first CLI — deterministic work so the LLM doesn't spend tokens on it.
 * Usage: bun af.ts <command> [args] [--root <dir>]
 */
import { dirname, join, relative } from "node:path";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import {
  archDir,
  archPath,
  BLUEPRINT_FILE,
  type Blueprint,
  camel,
  type Module,
  findRoot,
  apiOf,
  compositionPlan,
  contractHash,
  getModule,
  injectedDeps,
  kindOf,
  loadBlueprint,
  modulePath,
  pascal,
  saveBlueprint,
  testGroups,
  topoOrder,
} from "./lib/blueprint";
import { ADAPTERS, type AdapterScope, adapterFor, adapterOrigin, detectAdapters, exampleBlueprint, findAdapter, languagesDir, loadAdapters } from "./lib/languages";
import { ADAPTER_TODO, isAdapterId, registerAdapter, renderAdapterSkeleton } from "./lib/languages/skeleton";
import { bar, boundaryCheck, flowStats, projectProgress, generatedDrift, moduleStats, projectFileStates, sideEffectCheck, subscriptionCheck } from "./lib/inspect";
import { moduleFiles, validate } from "./lib/project";
import { formatScan, scanProject } from "./lib/scan";
import { SCHEMA_FILE, SCHEMA_PATH } from "./lib/schema";
import {
  LENSES,
  OPEN,
  SEVERITIES,
  type Finding,
  type Lens,
  type Severity,
  counts,
  detectChanges,
  findingLine,
  formatBrief,
  formatReport,
  loadReview,
  nextId,
  recordRound,
  reviewContext,
  saveReview,
} from "./lib/review";
import {
  QA_PRIORITIES,
  QA_TYPES,
  type QaPriority,
  type QaType,
  type Scenario,
  checkCoverage,
  checkSource,
  formatQaBrief,
  formatQaReport,
  loadQa,
  nextQaId,
  qaContext,
  qaCounts,
  saveQa,
} from "./lib/qa";
import { GITHUB_LANGUAGES, REGISTRIES, SEARCHABLE, formatRow, githubSearch, judge, packageInfo, searchPackages, toRegistry } from "./lib/libs";
import { normPkg, setArchDir } from "./lib/blueprint";
import {
  type Subsystem,
  type Workspace,
  SUBSYSTEMS_DIR,
  WORKSPACE_FILE,
  attachExternals,
  splitSubsystem,
  consumersOf,
  getSubsystem,
  subsystemCycles,
  subsystemEdges,
  isWorkspace,
  loadWorkspace,
  saveWorkspace,
  subsystemArchDir,
  subsystemAt,
  subsystemOrder,
  validateWorkspace,
} from "./lib/workspace";

const HELP = `architect-first (af)

  init [name] [--language <id>]   (language auto-detected from tsconfig.json/package.json, Cargo.toml…)
                              create .architect/ with blueprint, requirements, decisions
  languages                   list available language adapters and where each comes from
                              (project: .architect/languages/<id>/, user: ~/.architect-first/languages/<id>/,
                               built-in: the skill's languages/<id>/; project wins over user over built-in)
  languages new <id> --ext <ext> [--detect file,file] [--user | --builtin]
                              start an adapter for a new language or framework: a skeleton adapter.ts
                              in .architect/languages/<id>/ (default), ~/.architect-first/languages/<id>/
                              (--user) or the skill itself (--builtin), plus the next steps
  validate                    check blueprint: schema, layers, cycles, cross-module refs
  approve [id...]             approve the given modules, or every draft module (prints which);
                              records approvedAt + a contract hash so verify can spot later changes
  reopen <id...> [--reason "…"]
                              approved → draft for a contract change; --reason appends a decision
                              entry, otherwise the latest decisions.md entry must name the modules
  scaffold [id...] [--dry-run] [--include-drafts]
                              generate contract (always), impl/index/test (if missing)
  status                      per-module progress from code (stubs, test todos), plus the progress bars
  progress [--line]           progress bars and overall percentage; --line prints one line (for a status line)
  next                        modules whose dependencies are done — implement these next
  context <id>                minimal implementation brief for one module
  verify [--run]              validate + contract drift + import boundaries (+ typecheck/tests)
  libs search <query…> [--limit n]
                              find candidates: the registry's own search (npm, crates) plus GitHub
                              repository search as a second opinion, each with health evidence
  libs search … [--language L] GitHub language filter (default: the registry's, or the project's)
  libs check <pkg…>           deprecated, last release, stars, OpenSSF scorecard, license + verdict (deps.dev)
  libs add <pkg> --purpose "…" [--modules a,b] [--force]
                              record an approved library (with evidence) and allow modules to import it
  libs audit [--update]       re-check every declared library (refresh evidence with --update)
                              (--registry npm|cargo|pypi|go|maven|nuget|rubygems|git works without a blueprint;
                               git = a repository as the package, e.g. Swift: github.com/apple/swift-argument-parser)
  Blueprint edits (validated before saving; approved modules must be reopened first):
  module add <id> --layer L --resp "…" [--kind K] [--deps a,b] [--implements port]
  module show <id>            one module as JSON (read this instead of the whole blueprint.json)
  module set <id> <field> <json|text>
                              change one field (null removes it); approved contracts need \`af reopen\` first
  module set <id> --file <f>  replace the module with an edited copy of \`af module show\`
  api add <module> <name> --sig "…" --doc "…" [--behavior "…"]… [--throws E]…
  type add <module> <Name> --def "…" [--doc "…"]
  error add <module> <Name> [--doc "…"]
  event add <module> <name> [--payload "…"] [--doc "…"]
  invariant add <module> "…"
  dep add <module> <dep…>
  subscribe add <module> <event> --from <module> [--doc "…"]
  flow add <id> --title "…" [--step "…"]… [--modules a,b]

  scan [--src dir] [--depth n] [--language id]
                              facts about an existing codebase for a refactor (no blueprint needed):
                              parts and their imports, cycles, unused/rarely used packages,
                              duplicated blocks, large files, hidden dependencies, generic code
  review [--base <ref>] [--staged]
                              start a review round of the changes (default: uncommitted; --base main:
                              everything since main): changed lines, owning modules, dependents,
                              importers, decisions, project rules + static checks recorded as findings
  review add <lens> <severity> <file[:line]> "<title>" [--evidence "…"] [--fix "…"]
                              record a finding (lens: ${["correctness", "security", "performance", "architecture", "tests", "maintainability"].join("|")};
                              severity: critical|high|medium|low); starts unverified
  review verify <id…> --confirm|--reject --reason "…"
                              record the verification verdict (rejected = false positive)
  review resolve <id…> [--wontfix --reason "…"]
                              fixed (or deliberately not fixed, with a reason)
  review report               consolidated report; also written to .architect/REVIEW.md
  qa                          QA handoff sources: requirements, flows and their e2e tests, behaviors
                              and invariants still without a real test, review findings, env variables,
                              ports and their implementations, libraries, plus the scenarios so far
  qa add <type> <priority> "<scenario>" --step "…"… --expect "…" --source a,b
         [--automated <test file[:name]> | --partial <test file[:name]>]
                              record a scenario to test (type: ${["functional", "edge", "security", "ux", "integration", "environment"].join("|")};
                              priority: critical|high|medium|low); source: flow:<id>, <module>[.<fn>],
                              R-001, D-001 or req:<text>; without --automated it needs a human
  qa result <id…> --pass|--fail [--note "…"]
                              record what the person who ran it reported (never on your own)
  qa remove <id…>             drop scenarios
  qa report                   the handoff; also written to .architect/QA.md
  graph [--mermaid]           dependency order (or mermaid diagram)
  docs                        write .architect/ARCHITECTURE.md (generated view)

  Workspaces (a large codebase split into subsystems; every architecture file stays in the root .architect/):
  workspace                   list the subsystems
  workspace init [name] [--as <id>]
                              create .architect/workspace.json; an existing blueprint becomes subsystem <id>
                              (its files move to .architect/subsystems/<id>/)
  workspace add <id> --path <dir> [--src <dir>] [--language L] [--layer L] [--owners a,b] [--summary "…"]
                              add a subsystem whose code lives in <dir>
  workspace split <from> <to> --modules a,b
                              move modules to another subsystem; references are rewritten to "<to>:<module>",
                              exports added where needed, code stays in place
  sync                        record the current contracts of other subsystems' modules this one uses
                              (after reviewing a change that af verify reported)
  impact <subsystem>:<module> the modules in other subsystems that use an exported module, and how
  A module uses another subsystem's exported module as "<subsystem>:<module>" in dependsOn/uses.
  In a workspace, commands work on one subsystem: --in <id>, or the subsystem whose folder holds the
  current directory. At the root, status, progress, graph, validate, verify and next cover every subsystem.

  --root <dir>                project root (default: nearest dir containing .architect/)
  --in <subsystem>            the workspace subsystem to work on
`;

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  if (i < 0) return false;
  argv.splice(i, 1);
  return true;
};
const option = (name: string) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};

const rootOpt = option("--root");
const registryOpt = option("--registry");
const limitOpt = option("--limit");
const purposeOpt = option("--purpose");
const modulesOpt = option("--modules");
const languageOpt = option("--language");
const reasonOpt = option("--reason");
const extOpt = option("--ext");
const detectOpt = option("--detect");
const srcOpt = option("--src");
const baseOpt = option("--base");
const evidenceOpt = option("--evidence");
const fixOpt = option("--fix");
const depthOpt = option("--depth");
const inOpt = option("--in");
const [cmd, ...args] = argv;
const out = (s = "") => console.log(s);
let exitCode = 0;
const fail = (s: string) => {
  console.error(s);
  exitCode = 1;
};

async function ctx(): Promise<{ root: string; bp: Blueprint }> {
  const root = rootOpt ?? findRoot();
  if (workspace && !subsystem) {
    console.error(needSubsystem());
    process.exit(1);
  }
  if (!root || !existsSync(archPath(root, BLUEPRINT_FILE))) {
    console.error(`No ${archDir()}/${BLUEPRINT_FILE} found. Run \`af init\` first.`);
    process.exit(1);
  }
  const bp = await loadBlueprint(root);
  if (workspace && subsystem) externalErrors = await attachExternals(root, workspace, subsystem.id, bp, importNames(root, bp));
  return { root, bp };
}

/** The language's name for another subsystem (a path alias, a crate name), if it has workspace support */
function importNames(root: string, bp: Blueprint): ((s: Subsystem) => string) | undefined {
  const support = adapterFor(bp).workspace;
  return support ? (s) => support.importName(root, s) : undefined;
}

/**
 * The build-tool wiring this subsystem's references need (tsconfig paths, Cargo dependencies and
 * features), checked in the tool's own files; with `fix`, added where that loses nothing.
 */
async function linkSubsystem(root: string, bp: Blueprint, fix: boolean): Promise<{ added: string[]; missing: string[] }> {
  const support = adapterFor(bp).workspace;
  if (!workspace || !subsystem || !support) return { added: [], missing: [] };
  const providers = (bp.externals ?? [])
    .filter((x) => x.importName && getSubsystem(workspace!, x.external!))
    .map((x) => ({ ...getSubsystem(workspace!, x.external!)!, srcRoot: x.externalSrcRoot!, importName: x.importName! }));
  return support.link(root, { id: subsystem.id, path: subsystem.path, bp }, providers, fix);
}

/** References to other subsystems that can't be used (set by ctx); validate and verify report them as errors */
let externalErrors: string[] = [];

function requireModule(bp: Blueprint, id: string | undefined): Module {
  const m = id ? getModule(bp, id) : undefined;
  if (!m) {
    console.error(id ? `Unknown module "${id}". Modules: ${bp.modules.map((x) => x.id).join(", ")}` : "Module id required");
    process.exit(1);
  }
  return m;
}

function printIssues(issues: { errors: string[]; warnings: string[] }, quietWarnings = false) {
  for (const e of issues.errors) out(`  ✗ ${e}`);
  if (!quietWarnings) for (const w of issues.warnings) out(`  ! ${w}`);
}

async function writeIfChanged(path: string, text: string, dry: boolean): Promise<"created" | "updated" | "unchanged"> {
  const f = Bun.file(path);
  const exists = await f.exists();
  if (exists && (await f.text()) === text) return "unchanged";
  if (!dry) await Bun.write(path, text);
  return exists ? "updated" : "created";
}

// ── Blueprint edits ───────────────────────────────────────────────────────

/** Remove every `--name value` pair from args and return the values (repeatable options) */
const takeAll = (name: string) => {
  const vals: string[] = [];
  let i: number;
  while ((i = args.indexOf(name)) >= 0) vals.push(...args.splice(i, 2).slice(1));
  return vals;
};
const take = (name: string) => takeAll(name).pop();
const list = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/**
 * Apply one edit and save only if it introduces no new validation errors. Formatting stays
 * canonical (2-space JSON + trailing newline), so unrelated parts of the file don't change.
 */
async function edit(usage: string, change: (bp: Blueprint, pos: string[]) => string | { error: string }, sub = "add") {
  if (args[0] !== sub) return fail(`Usage: af ${cmd} ${usage}`);
  const { root, bp } = await ctx();
  const before = validate(bp);
  const pos = args.slice(1);
  const r = change(bp, pos);
  if (typeof r !== "string") return fail(r.error);
  const after = validate(bp);
  const fresh = after.errors.filter((e) => !before.errors.includes(e));
  for (const e of fresh) out(`  ✗ ${e}`);
  if (fresh.length) return fail(`Not saved: ${r} would add the error(s) above.`);
  for (const w of after.warnings.filter((x) => !before.warnings.includes(x))) out(`  ! ${w}`);
  await saveBlueprint(root, bp);
  out(`${r}. Blueprint: ${after.errors.length} error(s), ${after.warnings.length} warning(s).`);
}

/** A module that may be edited: contract changes to approved modules go through `af reopen` */
function draft(bp: Blueprint, id: string | undefined): Module | { error: string } {
  const m = id ? getModule(bp, id) : undefined;
  if (!m) return { error: id ? `Unknown module "${id}"` : "Module id required" };
  if (m.status === "approved") return { error: `[${m.id}] is approved. Run \`af reopen ${m.id} --reason "…"\` first (contract changes need a decision).` };
  return m;
}

/** Fields `af module set` leaves to other commands: renames touch every reference, status goes through approve/reopen */
const MANAGED_FIELDS: Record<string, string> = {
  id: "renaming changes every reference to it; add a new module and move the contract instead",
  status: "use `af approve` or `af reopen`",
  approvedAt: "set by `af approve`",
  approvedHash: "set by `af approve`",
};

/** One module as JSON: what an edit needs, without reading the whole blueprint */
async function moduleShow() {
  const { bp } = await ctx();
  const m = requireModule(bp, args[1]);
  out(JSON.stringify(m, null, 2));
}

/**
 * Change one field of a module (`af module set <id> <field> <json>`), or replace the module with the
 * contents of a file (`--file`, typically an edited `af module show`). Validated like the add commands;
 * a change to an approved module's contract needs `af reopen` first.
 */
const moduleSet = () =>
  edit(
    "set <id> <field> <json|text>  |  set <id> --file <module.json>",
    (bp, [id, field, ...rest]) => {
      const file = take("--file");
      const m = getModule(bp, id ?? "");
      if (!m || m.external) return { error: id ? `Unknown module "${id}"${m?.external ? " (it belongs to another subsystem)" : ""}` : "Module id required" };
      const before = { ...m };
      let next: Module;
      if (file) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(readFileSync(file, "utf8"));
        } catch (e) {
          return { error: `${file}: ${(e as Error).message}` };
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: `${file} must hold one module object` };
        next = parsed as Module;
        for (const f of Object.keys(MANAGED_FIELDS))
          if (JSON.stringify((next as Record<string, unknown>)[f]) !== JSON.stringify((m as Record<string, unknown>)[f]))
            return { error: `"${f}" can't change here: ${MANAGED_FIELDS[f]}` };
      } else {
        if (!field || !rest.length) return { error: "Usage: af module set <id> <field> <json|text>  (null removes the field)  |  af module set <id> --file <module.json>" };
        if (MANAGED_FIELDS[field]) return { error: `"${field}" can't be set here: ${MANAGED_FIELDS[field]}` };
        const raw = rest.join(" ");
        let value: unknown;
        try {
          value = JSON.parse(raw);
        } catch {
          value = raw; // plain text, e.g. a responsibility
        }
        next = { ...m } as Module;
        if (value === null) delete (next as Record<string, unknown>)[field];
        else (next as Record<string, unknown>)[field] = value;
      }
      // an approved contract only changes through reopen (which records the reason); other fields may change
      if (m.status === "approved" && contractHash(next) !== contractHash(before))
        return { error: `[${m.id}] is approved and this changes its contract. Run \`af reopen ${m.id} --reason "…"\` first.` };
      bp.modules[bp.modules.indexOf(m)] = next;
      return file ? `Replaced module ${m.id} from ${file}` : `Set ${m.id}.${field}`;
    },
    "set",
  );

const editCommands: Record<string, () => Promise<void>> = {
  module: () =>
    args[0] === "show" ? moduleShow() : args[0] === "set" ? moduleSet() :
    edit('add <id> --layer L --resp "…" [--kind K] [--deps a,b] [--implements port]', (bp, [id]) => {
      const layer = take("--layer");
      const responsibility = take("--resp");
      const kind = take("--kind");
      const deps = list(take("--deps"));
      const impl = take("--implements");
      if (!id || !layer || !responsibility) return { error: 'Usage: af module add <id> --layer L --resp "…" [--kind K] [--deps a,b] [--implements port]' };
      if (getModule(bp, id)) return { error: `Module "${id}" already exists` };
      const m: Module = { id, layer, ...(kind ? { kind: kind as Module["kind"] } : {}), status: "draft", responsibility };
      if (impl) m.implements = impl;
      if (deps.length) m.dependsOn = deps;
      bp.modules.push(m);
      return `Added module ${id} (draft)`;
    }),
  api: () =>
    edit('add <module> <name> --sig "…" --doc "…" [--behavior "…"]… [--throws E]…', (bp, [id, name]) => {
      const m = draft(bp, id);
      if ("error" in m) return m;
      const signature = take("--sig");
      const doc = take("--doc");
      const behaviors = takeAll("--behavior");
      const throws = takeAll("--throws");
      if (!name || !signature) return { error: 'Usage: af api add <module> <name> --sig "…" --doc "…" [--behavior "…"]… [--throws E]…' };
      if ((m.api ?? []).some((a) => a.name === name)) return { error: `[${m.id}] already has api "${name}"` };
      (m.api ??= []).push({ name, signature, ...(doc ? { doc } : {}), ...(behaviors.length ? { behaviors } : {}), ...(throws.length ? { throws } : {}) });
      return `Added ${m.id}.${name}`;
    }),
  type: () =>
    edit('add <module> <Name> --def "…" [--doc "…"]', (bp, [id, name]) => {
      const m = draft(bp, id);
      if ("error" in m) return m;
      const definition = take("--def");
      const doc = take("--doc");
      if (!name || !definition) return { error: 'Usage: af type add <module> <Name> --def "…" [--doc "…"]' };
      if ((m.types ?? []).some((t) => t.name === name)) return { error: `[${m.id}] already has type "${name}"` };
      (m.types ??= []).push({ name, definition, ...(doc ? { doc } : {}) });
      return `Added type ${m.id}.${name}`;
    }),
  error: () =>
    edit('add <module> <Name> [--doc "…"]', (bp, [id, name]) => {
      const m = draft(bp, id);
      if ("error" in m) return m;
      const doc = take("--doc");
      if (!name) return { error: 'Usage: af error add <module> <Name> [--doc "…"]' };
      if ((m.errors ?? []).some((e) => e.name === name)) return { error: `[${m.id}] already has error "${name}"` };
      (m.errors ??= []).push({ name, ...(doc ? { doc } : {}) });
      return `Added error ${m.id}.${name}`;
    }),
  event: () =>
    edit('add <module> <name> [--payload "…"] [--doc "…"]', (bp, [id, name]) => {
      const m = draft(bp, id);
      if ("error" in m) return m;
      // Rust: "" is a unit variant; TypeScript needs a type
      const payload = take("--payload") ?? (bp.config.language === "rust" ? "" : "undefined");
      const doc = take("--doc");
      if (!name) return { error: 'Usage: af event add <module> <name> [--payload "…"] [--doc "…"]' };
      if ((m.events ?? []).some((e) => e.name === name)) return { error: `[${m.id}] already emits "${name}"` };
      (m.events ??= []).push({ name, payload, ...(doc ? { doc } : {}) });
      return `Added event ${name} to ${m.id}`;
    }),
  invariant: () =>
    edit('add <module> "…"', (bp, [id, text]) => {
      const m = draft(bp, id);
      if ("error" in m) return m;
      if (!text?.trim()) return { error: 'Usage: af invariant add <module> "…"' };
      (m.invariants ??= []).push(text.trim());
      return `Added invariant to ${m.id}`;
    }),
  dep: () =>
    edit("add <module> <dep…>", (bp, [id, ...deps]) => {
      const m = draft(bp, id);
      if ("error" in m) return m;
      if (!deps.length) return { error: "Usage: af dep add <module> <dep…>" };
      const fresh = deps.filter((d) => !(m.dependsOn ?? []).includes(d));
      (m.dependsOn ??= []).push(...fresh);
      return `${m.id} now depends on ${fresh.join(", ") || "(nothing new)"}`;
    }),
  subscribe: () =>
    edit('add <module> <event> --from <module> [--doc "…"]', (bp, [id, event]) => {
      const m = draft(bp, id);
      if ("error" in m) return m;
      const from = take("--from");
      const doc = take("--doc");
      if (!event || !from) return { error: 'Usage: af subscribe add <module> <event> --from <module> [--doc "…"]' };
      (m.subscribes ??= []).push({ event, from, ...(doc ? { doc } : {}) });
      return `${m.id} subscribes to ${event} from ${from}`;
    }),
  flow: () =>
    edit('add <id> --title "…" [--step "…"]… [--modules a,b]', (bp, [id]) => {
      const title = take("--title");
      const steps = takeAll("--step");
      if (!id || !title) return { error: 'Usage: af flow add <id> --title "…" [--step "…"]… [--modules a,b]' };
      if ((bp.flows ?? []).some((f) => f.id === id)) return { error: `Flow "${id}" already exists` };
      (bp.flows ??= []).push({ id, title, steps, modules: list(modulesOpt) });
      return `Added flow ${id}`;
    }),
};

async function printProgress(root: string, bp: Blueprint) {
  const p = await projectProgress(root, bp);
  out(`${"overall".padEnd(25)}${bar(p.percent, 100)} ${String(p.percent).padStart(3)}%   ${p.complete}/${p.modules} modules complete`);
  for (const s of p.stages)
    out(`  ${s.label.padEnd(23)}${bar(s.done, s.total)} ${String(Math.floor((100 * s.done) / s.total)).padStart(3)}%   ${s.done}/${s.total} ${s.unit}`);
  if (p.qaFailed) out(`Failed QA scenarios: ${p.qaFailed}; see \`af qa report\`.`);
  if (p.openFindings) out(`Open review findings: ${p.openFindings}${p.openSevere ? ` (${p.openSevere} confirmed critical/high)` : ""}; see \`af review report\`.`);
  out("Counted from stubs, test todos and review findings; `af verify --run` shows whether it passes.");
}

const ARCH_DIR_NAME = ".architect";

/**
 * Create a blueprint (with schema and templates) in the architecture folder in use.
 * `base` is the folder holding the code, relative to the root: "." for a project, the subsystem's path in a workspace.
 */
const refuse = (msg: string) => (fail(msg), false);

async function createBlueprint(root: string, opts: { name: string; base: string; src?: string }): Promise<boolean> {
  const dir = archPath(root);
  if (existsSync(join(dir, BLUEPRINT_FILE))) return refuse(`${archDir()}/${BLUEPRINT_FILE} already exists`);
  const templates = join(import.meta.dir, "..", "templates");
  const bp = (await Bun.file(join(templates, "blueprint.empty.json")).json()) as Blueprint;
  const available = ADAPTERS.map((a) => a.id).join(", ");
  let adapter = languageOpt ? findAdapter(languageOpt) : undefined;
  if (languageOpt && !adapter) return refuse(`Unknown language "${languageOpt}". Available: ${available}`);
  const codeDir = join(root, opts.base);
  if (!adapter) {
    // auto-detect from marker files (in the subsystem's folder first); never guess when it's ambiguous or empty
    let found = detectAdapters(codeDir);
    if (!found.length && opts.base !== ".") found = detectAdapters(root);
    if (found.length !== 1)
      return refuse(
        found.length
          ? `Several languages detected (${found.map((a) => a.id).join(", ")}). Pass --language <id>.`
          : `No language detected (no ${ADAPTERS.flatMap((a) => a.detect).join(", ")}). Pass --language <id>: ${available}`,
      );
    adapter = found[0]!;
  }
  mkdirSync(dir, { recursive: true });
  bp.project.name = opts.name;
  await Bun.write(join(dir, SCHEMA_FILE), Bun.file(SCHEMA_PATH));
  const own = adapter.initConfig?.(codeDir) ?? {};
  bp.config = { ...bp.config, ...adapter.defaults, ...own, language: adapter.id, layers: bp.config.layers };
  if (opts.base !== ".") {
    // every path in a blueprint is relative to the repository root
    const under = (p: string) => join(opts.base, p);
    bp.config.srcRoot = opts.src ?? under(own.srcRoot ?? adapter.defaults.srcRoot ?? "src");
    bp.config.flowTests = under(own.flowTests ?? adapter.defaults.flowTests ?? adapter.flowTestFile);
    if (bp.config.commands)
      bp.config.commands = Object.fromEntries(Object.entries(bp.config.commands).map(([k, c]) => [k, `cd ${opts.base} && ${c}`]));
  } else if (opts.src) bp.config.srcRoot = opts.src;
  await saveBlueprint(root, bp);
  for (const f of ["requirements.md", "research.md", "decisions.md"])
    if (!existsSync(join(dir, f))) await Bun.write(join(dir, f), Bun.file(join(templates, f)));
  out(`Created ${archDir()}/{blueprint.json,${SCHEMA_FILE},requirements.md,research.md,decisions.md} (language: ${adapter.id}${opts.base !== "." ? `, sources: ${bp.config.srcRoot}` : ""})`);
  return true;
}

function needSubsystem(): string {
  const ids = workspace!.subsystems.map((s) => s.id);
  return ids.length
    ? `This is a workspace: pass --in <subsystem> (${ids.join(", ")}), or run af inside a subsystem's folder.`
    : "This is a workspace without subsystems yet: add one with `af workspace add <id> --path <dir>`.";
}

/** Run `fn` once per subsystem, with the architecture folder switched to it */
async function eachSubsystem<T>(root: string, fn: (s: Subsystem, bp: Blueprint) => Promise<T>): Promise<{ s: Subsystem; result: T }[]> {
  const results: { s: Subsystem; result: T }[] = [];
  for (const s of subsystemOrder(workspace!)) {
    setArchDir(subsystemArchDir(s.id));
    if (!existsSync(archPath(root, BLUEPRINT_FILE))) continue;
    const bp = await loadBlueprint(root);
    externalErrors = await attachExternals(root, workspace!, s.id, bp, importNames(root, bp));
    results.push({ s, result: await fn(s, bp) });
  }
  setArchDir(ARCH_DIR_NAME);
  return results;
}

/** The modules whose dependencies are implemented, plus the ones not scaffolded yet */
async function readyModules(root: string, bp: Blueprint) {
  const done = new Set<string>();
  const stats = new Map<string, Awaited<ReturnType<typeof moduleStats>>>();
  for (const m of bp.modules) {
    const s = await moduleStats(root, bp, m);
    stats.set(m.id, s);
    if (s.state === "implemented" || s.state === "complete") done.add(m.id);
  }
  const ready = topoOrder(bp)
    .filter((m) => !done.has(m.id) && stats.get(m.id)!.scaffolded && (m.dependsOn ?? []).every((d) => done.has(d)))
    .map((m) => `${m.id}  (${stats.get(m.id)!.stubs} stubs, ${stats.get(m.id)!.todos} test todos)`);
  const unscaffolded = bp.modules.filter((m) => !stats.get(m.id)!.scaffolded).map((m) => m.id);
  return { ready, unscaffolded, allDone: done.size === bp.modules.length };
}

/** Commands at the root of a workspace, covering every subsystem */
const workspaceCommands: Record<string, (root: string) => Promise<void>> = {
  async status(root) {
    const rows = await eachSubsystem(root, async (s, bp) => ({ bp, p: await projectProgress(root, bp) }));
    out("subsystem".padEnd(20) + "layer".padEnd(12) + "language".padEnd(14) + "modules  progress");
    for (const { s, result: { bp, p } } of rows) {
      const extra = [p.openFindings ? `${p.openFindings} open finding(s)` : "", p.qaFailed ? `${p.qaFailed} failed QA` : ""].filter(Boolean).join(" · ");
      out(
        s.id.padEnd(20) + (s.layer ?? "").padEnd(12) + bp.config.language.padEnd(14) + `${p.complete}/${p.modules}`.padEnd(9) +
          `${bar(p.percent, 100, 10)} ${String(p.percent).padStart(3)}%${extra ? `  ${extra}` : ""}`,
      );
    }
    const missing = workspace!.subsystems.filter((s) => !rows.some((r) => r.s.id === s.id));
    if (missing.length) out(`\nwithout a blueprint: ${missing.map((s) => s.id).join(", ")}`);
    out("\nDetails: af status --in <subsystem>");
  },
  async progress(root) {
    const rows = await eachSubsystem(root, async (_s, bp) => projectProgress(root, bp));
    if (args.includes("--line")) {
      const total = rows.reduce((n, r) => n + r.result.modules, 0);
      const complete = rows.reduce((n, r) => n + r.result.complete, 0);
      const pct = rows.length ? Math.floor(rows.reduce((n, r) => n + r.result.percent * Math.max(1, r.result.modules), 0) / Math.max(1, rows.reduce((n, r) => n + Math.max(1, r.result.modules), 0))) : 0;
      return out(`architect-first ${bar(pct, 100, 10)} ${pct}% · ${complete}/${total} modules · ${rows.length} subsystem(s)`);
    }
    for (const { s, result: p } of rows) out(`${s.id.padEnd(25)}${bar(p.percent, 100)} ${String(p.percent).padStart(3)}%   ${p.complete}/${p.modules} modules complete`);
    out("Per subsystem: af progress --in <subsystem>");
  },
  async graph() {
    const ws = workspace!;
    if (args.includes("--mermaid")) {
      out("flowchart BT");
      for (const s of ws.subsystems) out(`  ${s.id.replace(/-/g, "_")}["${s.id}${s.layer ? ` (${s.layer})` : ""}"]`);
      return;
    }
    for (const s of subsystemOrder(ws)) out(`${(s.layer ?? "").padEnd(16)} ${s.id.padEnd(20)} ${s.path}${s.summary ? `  ${s.summary}` : ""}`);
  },
  async validate(root) {
    const ws = workspace!;
    const own = validateWorkspace(root, ws);
    printIssues(own);
    let errors = own.errors.length;
    let warnings = own.warnings.length;
    const cycles = subsystemCycles(await subsystemEdges(root, ws));
    for (const c of cycles) out(`  ✗ subsystem cycle: ${c.join(" → ")}`);
    errors += cycles.length;
    for (const { s, result: issues } of await eachSubsystem(root, async (_s, bp) => {
      const v = validate(bp);
      v.errors.unshift(...externalErrors);
      return v;
    })) {
      if (!issues.errors.length && !issues.warnings.length) continue;
      out(`\n${s.id}:`);
      printIssues(issues);
      errors += issues.errors.length;
      warnings += issues.warnings.length;
    }
    out(`${errors} error(s), ${warnings} warning(s), ${ws.subsystems.length} subsystem(s)`);
    if (errors) exitCode = 1;
  },
  async verify(root) {
    const ws = workspace!;
    const runs = await Promise.all(
      subsystemOrder(ws).map(async (s) => {
        const extra = argv.includes("--run") || args.includes("--run") ? ["--run"] : [];
        const p = Bun.spawn(["bun", import.meta.path, "verify", ...extra, "--root", root, "--in", s.id], { stdout: "pipe", stderr: "pipe" });
        const text = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
        return { s, code: await p.exited, text };
      }),
    );
    for (const r of runs) {
      out(`${r.code === 0 ? "✓" : "✗"} ${r.s.id}`);
      if (r.code === 0) continue;
      // only what failed; the full report is one `af verify --in <id>` away
      const lines = r.text.trimEnd().split("\n");
      const failed = lines.filter((l) => l.includes("✗")).map((l) => l.trim());
      for (const l of failed.length ? failed : lines.slice(-10)) out(`    ${l}`);
    }
    const failed = runs.filter((r) => r.code !== 0).length;
    out(`\n${runs.length - failed}/${runs.length} subsystem(s) pass${failed ? `; details: af verify --in <subsystem>` : ""}`);
    if (failed) exitCode = 1;
  },
  async next(root) {
    for (const { s, result } of await eachSubsystem(root, async (_s, bp) => readyModules(root, bp))) {
      if (!result.ready.length && !result.unscaffolded.length) continue;
      out(`${s.id}:`);
      for (const line of result.ready) out(`  ${line}`);
      if (result.unscaffolded.length) out(`  not scaffolded: ${result.unscaffolded.join(", ")}`);
    }
  },
};

const commands: Record<string, () => Promise<void>> = {
  ...editCommands,
  async init() {
    const root = rootOpt ?? process.cwd();
    if (workspace) return fail(`This is a workspace (${ARCH_DIR_NAME}/${WORKSPACE_FILE}). Add a subsystem with \`af workspace add <id> --path <dir>\`.`);
    await createBlueprint(root, { name: args[0] ?? root.split("/").pop() ?? "project", base: "." });
  },

  async sync() {
    const { root, bp } = await ctx();
    if (!workspace) return fail("af sync is for workspaces: it records the contracts of other subsystems' modules this one uses.");
    const today = new Date().toISOString().slice(0, 10);
    const before = bp.imports ?? {};
    const after: NonNullable<Blueprint["imports"]> = {};
    const lines: string[] = [];
    for (const x of bp.externals ?? []) {
      const old = before[x.id];
      after[x.id] = old && old.hash === x.approvedHash ? old : { hash: x.approvedHash!, synced: today };
      if (!old) lines.push(`+ ${x.id}`);
      else if (old.hash !== x.approvedHash) lines.push(`~ ${x.id} (changed since ${old.synced})`);
    }
    for (const id of Object.keys(before)) if (!after[id]) lines.push(`- ${id} (no longer referenced)`);
    if (!lines.length) return out("Imports already up to date.");
    if (Object.keys(after).length) bp.imports = after;
    else delete bp.imports;
    await saveBlueprint(root, bp);
    for (const l of lines) out(l);
    out(`Synced ${lines.length} import(s). Record why in ${archDir()}/decisions.md if a contract change affected this subsystem.`);
  },

  async impact() {
    const ref = args[0];
    if (!workspace) return fail("af impact is for workspaces: it lists the subsystems using an exported module.");
    if (!ref?.includes(":")) return fail("Usage: af impact <subsystem>:<module>");
    const root = wsRoot!;
    const users = await consumersOf(root, workspace, ref);
    if (!users.length) return out(`Nothing uses ${ref}.`);
    out(`${ref} is used by ${users.length} module(s) in ${new Set(users.map((u) => u.subsystem)).size} subsystem(s):`);
    for (const u of users) {
      const owners = getSubsystem(workspace, u.subsystem)?.owners;
      out(`  ${u.subsystem}:${u.module}  ${u.how.join("; ")}${owners?.length ? `  (owners: ${owners.join(", ")})` : ""}`);
    }
  },

  async workspace() {
    const root = rootOpt ?? findRoot() ?? process.cwd();
    const sub = args[0];
    // read here, not globally: --layer and --path mean something else to other commands
    const local = (name: string) => {
      const i = args.indexOf(name);
      return i > 0 ? args[i + 1] : undefined;
    };
    const asOpt = local("--as");
    const pathOpt = local("--path");
    const layerOpt = local("--layer");
    const ownersOpt = local("--owners");
    const summaryOpt = local("--summary");
    if (!sub) {
      if (!workspace) return fail("Not a workspace. Create one with `af workspace init [name]`.");
      out(`workspace ${workspace.name}: ${workspace.subsystems.length} subsystem(s)`);
      for (const s of subsystemOrder(workspace))
        out(`  ${s.id.padEnd(20)} ${(s.layer ?? "").padEnd(12)} ${s.path}${s.owners?.length ? `  owners: ${s.owners.join(", ")}` : ""}${s.summary ? `  ${s.summary}` : ""}`);
      return;
    }
    if (sub === "init") {
      if (workspace) return fail(`${ARCH_DIR_NAME}/${WORKSPACE_FILE} already exists`);
      const name = args[1] && !args[1].startsWith("--") ? args[1] : (root.split("/").pop() ?? "workspace");
      const ws: Workspace = { $schema: "./workspace.schema.json", version: 1, name, subsystems: [] };
      const arch = join(root, ARCH_DIR_NAME);
      if (existsSync(join(arch, BLUEPRINT_FILE))) {
        // the existing blueprint becomes the first subsystem; its architecture files move with it
        if (!asOpt) return fail(`${ARCH_DIR_NAME}/${BLUEPRINT_FILE} exists: pass --as <id> to make it the first subsystem`);
        const keep = new Set(["languages", SUBSYSTEMS_DIR, WORKSPACE_FILE, "workspace.schema.json"]);
        const dest = join(root, subsystemArchDir(asOpt));
        mkdirSync(dest, { recursive: true });
        const moved = readdirSync(arch).filter((f) => !keep.has(f));
        for (const f of moved) renameSync(join(arch, f), join(dest, f));
        ws.subsystems.push({ id: asOpt, path: pathOpt ?? "." });
        out(`Moved ${moved.length} file(s) from ${ARCH_DIR_NAME}/ to ${subsystemArchDir(asOpt)}/`);
      }
      mkdirSync(arch, { recursive: true });
      await Bun.write(join(arch, "workspace.schema.json"), Bun.file(join(import.meta.dir, "..", "templates", "workspace.schema.json")));
      await saveWorkspace(root, ws);
      const issues = validateWorkspace(root, ws);
      out(`Created ${ARCH_DIR_NAME}/${WORKSPACE_FILE} (${ws.subsystems.length} subsystem(s)). Add subsystems with \`af workspace add <id> --path <dir>\`.`);
      if (issues.errors.length) printIssues(issues);
      return;
    }
    if (sub === "add") {
      if (!workspace) return fail("Not a workspace. Create one with `af workspace init [name]`.");
      const id = args[1];
      if (!id || !pathOpt) return fail("Usage: af workspace add <id> --path <dir> [--src <dir>] [--language L] [--layer L] [--owners a,b] [--summary \"…\"]");
      if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id)) return fail(`"${id}" is not a valid subsystem id: lowercase letters, digits and dashes`);
      if (getSubsystem(workspace, id)) return fail(`Subsystem "${id}" already exists`);
      const path = relative(root, join(root, pathOpt)) || ".";
      if (path.startsWith("..")) return fail(`--path must be inside the workspace (${root})`);
      if (layerOpt && !workspace.layers?.includes(layerOpt))
        return fail(`Layer "${layerOpt}" is not in the workspace layers${workspace.layers ? ` (${workspace.layers.join(", ")})` : ""}; add it to "layers" in ${ARCH_DIR_NAME}/${WORKSPACE_FILE} first`);
      setArchDir(subsystemArchDir(id));
      if (!(await createBlueprint(root, { name: id, base: path, src: srcOpt }))) return;
      const entry: Subsystem = { id, path };
      if (layerOpt) entry.layer = layerOpt;
      if (ownersOpt) entry.owners = list(ownersOpt);
      if (summaryOpt) entry.summary = summaryOpt;
      workspace.subsystems.push(entry);
      await saveWorkspace(root, workspace);
      out(`Added subsystem ${id} (code in ${path}/). Work on it with --in ${id}, or from inside ${path}/.`);
      return;
    }
    if (sub === "split") {
      if (!workspace) return fail("Not a workspace. Create one with `af workspace init [name]`.");
      const [, fromId, toId] = args.filter((a) => !a.startsWith("--"));
      const ids = list(modulesOpt);
      if (!fromId || !toId || !ids.length) return fail("Usage: af workspace split <from> <to> --modules a,b   (create <to> first with af workspace add)");
      const { lines, errors } = await splitSubsystem(root, workspace, fromId, toId, ids);
      if (errors.length) return fail(errors.join("\n"));
      for (const l of lines) out(l);
      out(`Logged the move in both decisions.md files (fill in why). Next: af validate at the root, then af approve --in ${toId} (records the new imports) and af scaffold for each subsystem.`);
      return;
    }
    fail(`Unknown: af workspace ${sub}. Use init | add | split (or no subcommand to list the subsystems).`);
  },

  async scan() {
    const root = rootOpt ?? findRoot() ?? process.cwd();
    const bp = existsSync(archPath(root, BLUEPRINT_FILE)) ? await loadBlueprint(root) : null;
    let lang = languageOpt ? findAdapter(languageOpt) : bp ? adapterFor(bp) : undefined;
    if (languageOpt && !lang) return fail(`Unknown language "${languageOpt}". Available: ${ADAPTERS.map((a) => a.id).join(", ")}`);
    if (!lang) {
      const found = detectAdapters(root);
      if (found.length !== 1) return fail(`${found.length ? "Several languages" : "No language"} detected. Pass --language <id>: ${ADAPTERS.map((a) => a.id).join(", ")}`);
      lang = found[0]!;
    }
    const src = srcOpt ?? bp?.config.srcRoot ?? lang.defaults.srcRoot ?? "src";
    if (!existsSync(join(root, src))) return fail(`No ${src}/ directory in ${root}. Pass --src <dir>.`);
    out(formatScan(await scanProject(root, lang, src, { depth: Number(depthOpt ?? 1) || 1 })));
  },

  async review() {
    const root = rootOpt ?? findRoot() ?? process.cwd();
    const bp = existsSync(archPath(root, BLUEPRINT_FILE)) ? await loadBlueprint(root) : null;
    const sub = args[0] && !args[0].startsWith("--") ? args[0] : undefined;
    const ids = args.slice(1).filter((a) => !a.startsWith("--"));
    const state = await loadReview(root);
    const pick = (needState = true) => {
      if (!state) return { error: "No review yet. Run `af review` first." };
      const found = ids.map((id) => state.findings.find((f) => f.id.toLowerCase() === id.toLowerCase()));
      const missing = ids.filter((_, i) => !found[i]);
      if (!ids.length || missing.length) return { error: missing.length ? `Unknown finding(s): ${missing.join(", ")}` : "Name at least one finding id (R-001…)" };
      return { list: found as Finding[] };
    };
    const today = new Date().toISOString().slice(0, 10);

    if (!sub) {
      let lang = languageOpt ? findAdapter(languageOpt) : bp ? adapterFor(bp) : undefined;
      if (!lang && !languageOpt) {
        const found = detectAdapters(root);
        if (found.length === 1) lang = found[0];
      }
      const changes = await detectChanges(root, { base: baseOpt, staged: args.includes("--staged") });
      if ("error" in changes) return fail(changes.error);
      const ctx = await reviewContext(root, changes, lang ?? null, bp);
      const { state: next, added, autoResolved } = recordRound(state, ctx);
      if (changes.files.length || state) await saveReview(root, next);
      out(formatBrief(ctx, next, added, autoResolved));
      if (!lang) out("\n(no language adapter detected: import, duplicate and architecture checks skipped; pass --language <id>)");
      return;
    }
    if (sub === "add") {
      const [, lens, severity, where, ...titleParts] = args.filter((a) => !a.startsWith("--"));
      const title = titleParts.join(" ").trim();
      if (!lens || !severity || !where || !title)
        return fail('Usage: af review add <lens> <severity> <file[:line]> "<title>" [--evidence "…"] [--fix "…"]');
      if (!(LENSES as readonly string[]).includes(lens)) return fail(`Unknown lens "${lens}". Use one of: ${LENSES.join(", ")}`);
      if (!(SEVERITIES as readonly string[]).includes(severity)) return fail(`Unknown severity "${severity}". Use one of: ${SEVERITIES.join(", ")}`);
      const [, file, line] = /^(.*?)(?::(\d+))?$/.exec(where)!;
      const s = state ?? { round: 1, scope: null, findings: [] };
      const dup = s.findings.find((f) => OPEN.includes(f.status) && f.file === file && f.line === (line ? Number(line) : undefined) && f.title === title);
      if (dup) return fail(`Already recorded as ${dup.id}`);
      const f: Finding = {
        id: nextId(s),
        lens: lens as Lens,
        severity: severity as Severity,
        file: file!,
        ...(line ? { line: Number(line) } : {}),
        title,
        ...(evidenceOpt ? { evidence: evidenceOpt } : {}),
        ...(fixOpt ? { fix: fixOpt } : {}),
        source: "review",
        status: "unverified",
        round: s.round || 1,
        created: today,
      };
      s.findings.push(f);
      await saveReview(root, s);
      return out(`Recorded ${findingLine(f)}`);
    }
    if (sub === "verify") {
      const confirm = args.includes("--confirm");
      if (confirm === args.includes("--reject")) return fail('Usage: af review verify <id…> --confirm|--reject --reason "…"');
      if (!reasonOpt?.trim()) return fail('A verdict needs a reason: --reason "how it was checked"');
      const r = pick();
      if ("error" in r) return fail(r.error!);
      for (const f of r.list) Object.assign(f, { status: confirm ? "confirmed" : "rejected", reason: reasonOpt.trim(), updated: today });
      await saveReview(root, state!);
      return out(`${confirm ? "Confirmed" : "Rejected"}: ${r.list.map((f) => f.id).join(", ")}`);
    }
    if (sub === "resolve") {
      const wontfix = args.includes("--wontfix");
      if (wontfix && !reasonOpt?.trim()) return fail('Not fixing needs a reason: --wontfix --reason "…"');
      const r = pick();
      if ("error" in r) return fail(r.error!);
      for (const f of r.list) Object.assign(f, { status: wontfix ? "wontfix" : "resolved", ...(reasonOpt?.trim() ? { reason: reasonOpt.trim() } : {}), updated: today });
      await saveReview(root, state!);
      return out(`${wontfix ? "Won't fix" : "Resolved"}: ${r.list.map((f) => f.id).join(", ")}`);
    }
    if (sub === "report") {
      if (!state) return fail("No review yet. Run `af review` first.");
      const text = formatReport(state);
      await Bun.write(archPath(root, "REVIEW.md"), text);
      out(text.trimEnd());
      const c = counts(state);
      if (c.openSevere) exitCode = 1;
      return;
    }
    fail(`Unknown: af review ${sub}. Use add | verify | resolve | report (or no subcommand to start a round).`);
  },

  async qa() {
    const { root, bp } = await ctx();
    const sub = args[0] && !args[0].startsWith("--") ? args[0] : undefined;
    const state = (await loadQa(root)) ?? { scenarios: [] };
    const today = new Date().toISOString().slice(0, 10);
    const pick = () => {
      const ids = args.slice(1).filter((a) => !a.startsWith("--"));
      const found = ids.map((id) => state.scenarios.find((x) => x.id.toLowerCase() === id.toLowerCase()));
      const missing = ids.filter((_, i) => !found[i]);
      if (!ids.length || missing.length) return { error: missing.length ? `Unknown scenario(s): ${missing.join(", ")}` : "Name at least one scenario id (Q-001…)" };
      return { list: found as Scenario[] };
    };

    if (!sub) return out(formatQaBrief(await qaContext(root, bp), await loadQa(root)));
    if (sub === "add") {
      const usage = 'Usage: af qa add <type> <priority> "<scenario>" --step "…"… --expect "…" --source a,b [--automated <test file[:name]> | --partial <test file[:name]>]';
      const steps = takeAll("--step").map((x) => x.trim()).filter(Boolean);
      const expected = take("--expect")?.trim();
      const sources = list(take("--source"));
      const automated = take("--automated");
      const partial = take("--partial");
      const [, type, priority, ...rest] = args.filter((a) => !a.startsWith("--"));
      const scenario = rest.join(" ").trim();
      if (!type || !priority || !scenario || !expected) return fail(usage);
      if (!(QA_TYPES as readonly string[]).includes(type)) return fail(`Unknown type "${type}". Use one of: ${QA_TYPES.join(", ")}`);
      if (!(QA_PRIORITIES as readonly string[]).includes(priority)) return fail(`Unknown priority "${priority}". Use one of: ${QA_PRIORITIES.join(", ")}`);
      if (!steps.length) return fail("A scenario needs at least one concrete step: --step \"…\"");
      // derived, not generic: every scenario names what it comes from
      if (!sources.length) return fail("A scenario needs its source: --source flow:<id>, <module>[.<fn>], R-001, D-001 or req:<text>");
      const review = await loadReview(root);
      const bad = sources.map((x) => checkSource(x, bp, review)).filter(Boolean);
      if (bad.length) return fail(bad.join("\n"));
      if (automated && partial) return fail("Use either --automated or --partial, not both");
      const coveredBy = automated ?? partial;
      if (coveredBy && !existsSync(join(root, coveredBy.replace(/:[^/]*$/, ""))))
        return fail(`No test file ${coveredBy.replace(/:[^/]*$/, "")}: cite the test that actually covers it`);
      const [, coverFile, coverName] = coveredBy ? /^(.*?)(?::([^/]+))?$/.exec(coveredBy)! : [];
      const todo = coverFile ? await checkCoverage(root, bp, sources, coverFile, coverName) : null;
      if (todo) return fail(todo);
      if (state.scenarios.some((x) => x.scenario === scenario)) return fail("A scenario with this text already exists");
      const x: Scenario = {
        id: nextQaId(state),
        type: type as QaType,
        priority: priority as QaPriority,
        scenario,
        steps,
        expected,
        sources,
        automation: automated ? "automated" : partial ? "partial" : "manual",
        ...(coveredBy ? { coveredBy } : {}),
        created: today,
      };
      state.scenarios.push(x);
      await saveQa(root, state);
      return out(`Recorded ${x.id} [${x.priority}/${x.type}] ${x.scenario}  (${x.automation === "automated" ? `automated: ${coveredBy}` : x.automation === "partial" ? `needs a human; partly automated: ${coveredBy}` : "needs a human"})`);
    }
    if (sub === "result") {
      const pass = args.includes("--pass");
      if (pass === args.includes("--fail")) return fail('Usage: af qa result <id…> --pass|--fail [--note "…"]');
      const note = take("--note")?.trim();
      const r = pick();
      if ("error" in r) return fail(r.error!);
      const auto = r.list.filter((x) => x.automation === "automated");
      if (auto.length) return fail(`${auto.map((x) => x.id).join(", ")}: covered by automated tests; \`af verify --run\` reports those`);
      for (const x of r.list) x.result = { status: pass ? "pass" : "fail", date: today, ...(note ? { note } : {}) };
      await saveQa(root, state);
      return out(`${pass ? "Passed" : "Failed"}: ${r.list.map((x) => x.id).join(", ")}`);
    }
    if (sub === "remove") {
      const r = pick();
      if ("error" in r) return fail(r.error!);
      state.scenarios = state.scenarios.filter((x) => !r.list.includes(x));
      await saveQa(root, state);
      return out(`Removed: ${r.list.map((x) => x.id).join(", ")}`);
    }
    if (sub === "report") {
      if (!state.scenarios.length) return fail("No scenarios yet. Run `af qa` and derive them with `af qa add`.");
      const p = await projectProgress(root, bp);
      const text = formatQaReport(state, bp.project.name, `${p.percent}% overall per \`af progress\`; run \`af verify --run\` for the automated result`);
      await Bun.write(archPath(root, "QA.md"), text);
      out(text.trimEnd());
      if (qaCounts(state).failedSevere) exitCode = 1;
      return;
    }
    fail(`Unknown: af qa ${sub}. Use add | result | remove | report (or no subcommand for the sources).`);
  },

  async languages() {
    if (args[0] !== "new") {
      for (const a of ADAPTERS) {
        const o = adapterOrigin(a.id);
        out(`${a.id.padEnd(20)} ${(o?.scope ?? "").padEnd(9)} ${a.description}`);
        if (o && o.scope !== "built-in") out(`${"".padEnd(31)}${o.dir}`);
        out(`${"".padEnd(31)}example blueprint: ${exampleBlueprint(a.id)}`);
      }
      return;
    }
    const id = args[1];
    const ext = extOpt?.replace(/^\./, "");
    if (!id || !ext) return fail("Usage: af languages new <id> --ext <file extension> [--detect go.mod,…] [--user | --builtin]");
    if (!isAdapterId(id)) return fail(`"${id}" is not a valid adapter id: lowercase letters, digits and dashes (e.g. go, python-django)`);
    const scope: AdapterScope = args.includes("--builtin") ? "built-in" : args.includes("--user") ? "user" : "project";
    const root = rootOpt ?? findRoot() ?? process.cwd();
    const dir = join(languagesDir(scope, root), id);
    const file = join(dir, "adapter.ts");
    if (existsSync(file)) return fail(`${file} already exists`);
    const existing = adapterOrigin(id);
    if (existing && (scope === "built-in" || existing.scope === scope)) return fail(`An adapter "${id}" already exists (${existing.scope}: ${existing.dir})`);
    if (scope === "built-in") {
      const index = join(import.meta.dir, "lib", "languages", "index.ts");
      const registered = registerAdapter(await Bun.file(index).text(), id);
      if (!registered) return fail(`Could not find the BUILTIN list in ${index}; register the adapter by hand`);
      await Bun.write(file, renderAdapterSkeleton(id, ext, list(detectOpt), { builtin: true, file: `skill/languages/${id}/adapter.ts` }));
      await Bun.write(index, registered);
      const skill = join(import.meta.dir, "..");
      const rel = (p: string) => relative(skill, p);
      out(`Created ${rel(file)}: a compiling skeleton; every todo("…") member throws until you implement it.`);
      out(`Registered it in ${rel(index)}. \`af languages\` lists it, \`af init --language ${id}\` works.`);
      out("");
      out("Next:");
      out(`1. Implement the todo("…") members, in the order the file header gives. Rules: languages/README.md; models: languages/rust, languages/typescript.`);
      out(`2. Add languages/${id}/example.json: the to-do example with types and signatures in ${id} syntax.`);
      out(`3. In the architect-first repo, add FIXTURES["${id}"] to test/conformance.test.ts and run \`bun test\` until it passes.`);
      out(`4. Try it on a throwaway project: \`af init --language ${id}\`, a small blueprint, \`af scaffold\`, then \`af verify --run\` (set config.commands).`);
      out("Until then the conformance tests fail for this adapter. That's expected: they are the checklist.");
      return;
    }
    const shown = scope === "project" ? relative(root, file) : file;
    await Bun.write(file, renderAdapterSkeleton(id, ext, list(detectOpt), { file: shown }));
    out(`Created ${shown}: a skeleton adapter; every todo("…") member throws until you implement it.`);
    out(
      scope === "project"
        ? `It belongs to this project (commit it). \`af languages\` lists it, \`af init --language ${id}\` works here.`
        : `It's available in every project on this machine. \`af languages\` lists it, \`af init --language ${id}\` works.`,
    );
    out("");
    out("Next:");
    out(`1. Implement the todo("…") members, in the order the file header gives. Import helpers from "architect-first".`);
    out(`   For a framework variant, extend a built-in adapter instead: \`export default { ...typescript, id: "${id}", … }\`.`);
    out(`2. Optionally add ${join(dirname(shown), "example.json")}: a small example blueprint in ${id} syntax.`);
    out(`3. Try it: \`af init --language ${id}\`, a small blueprint, \`af scaffold\`, then \`af verify --run\` (set config.commands).`);
  },

  async validate() {
    const { bp } = await ctx();
    const issues = validate(bp);
    issues.errors.unshift(...externalErrors);
    printIssues(issues);
    out(`${issues.errors.length} error(s), ${issues.warnings.length} warning(s), ${bp.modules.length} module(s)`);
    if (issues.errors.length) exitCode = 1;
  },

  async approve() {
    const { root, bp } = await ctx();
    // no ids (or the old --all) = every draft module; approved modules are never silently re-approved
    const ids = args.filter((a) => !a.startsWith("--"));
    const requested = ids.length ? ids.map((id) => requireModule(bp, id)) : bp.modules.filter((m) => m.status !== "approved");
    const changed = requested.filter((m) => m.status === "approved" && m.approvedHash && m.approvedHash !== contractHash(m));
    if (changed.length)
      return fail(
        `Changed since approval: ${changed.map((m) => m.id).join(", ")}. Run \`af reopen <id> --reason "…"\` (logs a decision), then approve.`,
      );
    const targets = requested.filter((m) => m.status !== "approved");
    const blocked = targets.filter((m) => m.openQuestions?.length);
    if (blocked.length) return fail(`Cannot approve with open questions: ${blocked.map((m) => m.id).join(", ")}`);
    const today = new Date().toISOString().slice(0, 10);
    for (const m of targets) Object.assign(m, { status: "approved", approvedAt: today, approvedHash: contractHash(m) });
    // approved before hashes existed: record a baseline so later changes are visible
    const baselined = bp.modules.filter((m) => m.status === "approved" && !m.approvedHash);
    for (const m of baselined) m.approvedHash = contractHash(m);
    const issues = validate(bp);
    issues.errors.unshift(...externalErrors);
    if (issues.errors.length) {
      printIssues(issues, true);
      return fail("Not approved: fix blueprint errors first");
    }
    // the contracts of other subsystems' modules, as they are now; verify flags later changes
    const synced: string[] = [];
    for (const x of bp.externals ?? []) {
      if (bp.imports?.[x.id]) continue;
      bp.imports = { ...bp.imports, [x.id]: { hash: x.approvedHash!, synced: today } };
      synced.push(x.id);
    }
    if (!targets.length && !baselined.length && !synced.length) return out(ids.length ? `Already approved: ${ids.join(", ")}` : "No draft modules to approve.");
    await saveBlueprint(root, bp);
    if (targets.length) out(`Approved: ${targets.map((m) => m.id).join(", ")}`);
    const skipped = requested.filter((m) => !targets.includes(m));
    if (skipped.length) out(`Already approved: ${skipped.map((m) => m.id).join(", ")}`);
    if (baselined.length) out(`Recorded the approved contract hash of ${baselined.length} module(s) approved earlier.`);
    if (synced.length) out(`Recorded the current contract of ${synced.join(", ")} (imports).`);
    if (workspace && subsystem) {
      const owners = subsystem.owners?.length ? ` (owners: ${subsystem.owners.join(", ")})` : "";
      for (const m of targets.filter((t) => bp.exports?.includes(t.id))) {
        const users = await consumersOf(root, workspace, `${subsystem.id}:${m.id}`);
        out(`[${m.id}] is exported${owners}; ${users.length ? `used by ${users.map((u) => `${u.subsystem}:${u.module}`).join(", ")}` : "no other subsystem uses it yet"}.`);
      }
    }
  },

  async reopen() {
    const { root, bp } = await ctx();
    const ids = args.filter((a) => !a.startsWith("--"));
    if (!ids.length) return fail('Usage: af reopen <id…> --reason "why the contract must change"');
    const targets = ids.map((id) => requireModule(bp, id));
    const drafts = targets.filter((m) => m.status !== "approved");
    if (drafts.length) return fail(`Not approved, nothing to reopen: ${drafts.map((m) => m.id).join(", ")}`);
    const path = archPath(root, "decisions.md");
    const file = Bun.file(path);
    let text = (await file.exists()) ? await file.text() : "# Decision log\n";
    const names = targets.map((m) => m.id).join(", ");
    if (reasonOpt?.trim()) {
      const entries = text.replace(/<!--[\s\S]*?-->/g, ""); // the template's example entry is commented out
      const n = Math.max(0, ...[...entries.matchAll(/^## D-(\d+)\b/gm)].map((x) => Number(x[1]))) + 1;
      const today = new Date().toISOString().slice(0, 10);
      text =
        text.trimEnd() +
        `\n\n## D-${String(n).padStart(3, "0")} · ${today} · Reopen ${names}\nModules: ${names}\nContext: ${reasonOpt.trim()}\n` +
        `Decision: contract reopened for change (af reopen); details follow when it is approved again\n`;
      await Bun.write(path, text);
    } else {
      const last = text.split(/^## /m).slice(1).pop() ?? "";
      const missing = targets.filter((m) => !new RegExp(`(^|[^\\w-])${m.id}([^\\w-]|$)`, "m").test(last));
      if (missing.length)
        return fail(
          `Reopening changes an approved contract, so it needs a decision. Pass --reason "…" (appended to decisions.md), ` +
            `or first add an entry naming ${missing.map((m) => m.id).join(", ")}.`,
        );
    }
    for (const m of targets) m.status = "draft";
    await saveBlueprint(root, bp);
    out(`Reopened (draft): ${names}${reasonOpt?.trim() ? " — decision appended to decisions.md" : ""}`);
    out(`Change the contract, then \`af approve\` and \`af scaffold\`. Other modules stay approved.`);
  },

  async scaffold() {
    const { root, bp } = await ctx();
    const dry = args.includes("--dry-run");
    const drafts = args.includes("--include-drafts");
    const ids = args.filter((a) => !a.startsWith("--"));
    const issues = validate(bp);
    if (issues.errors.length) {
      printIssues(issues, true);
      return fail("Scaffold aborted: blueprint has errors");
    }
    const lang = adapterFor(bp);
    const targets = ids.length ? ids.map((id) => requireModule(bp, id)) : topoOrder(bp);
    for (const m of targets) {
      if (m.status !== "approved" && !drafts) {
        out(`- ${m.id}: skipped (status ${m.status ?? "draft"}; approve first)`);
        continue;
      }
      const f = moduleFiles(bp, m);
      const abs = (p: string) => join(root, p);
      const report: string[] = [];
      const c = await writeIfChanged(abs(f.contract), lang.renderContract(bp, m), dry);
      if (c !== "unchanged") report.push(`contract ${c}`);
      const testing = lang.renderTesting(bp, m);
      if (testing !== null) {
        const t = await writeIfChanged(abs(f.testing), testing, dry);
        if (t !== "unchanged") report.push(`fakes ${t}`);
      }
      for (const [key, render] of [
        ["impl", lang.renderImpl],
        ["index", lang.renderIndex],
        ["test", lang.renderTest],
      ] as const) {
        const path = abs(f[key]);
        const text = render.call(lang, bp, m);
        if (text === null) continue;
        if (!(await Bun.file(path).exists())) {
          if (!dry) await Bun.write(path, text);
          report.push(`${key} created`);
        }
      }
      // Reconcile existing user-owned files with contract additions
      const api = kindOf(m) === "port" || kindOf(m) === "composition" ? [] : apiOf(bp, m);
      const implFile = Bun.file(abs(f.impl));
      if (api.length && (await implFile.exists())) {
        const missing = lang.missingImplMembers(bp, await implFile.text(), m);
        if (missing.length) report.push(`impl missing: ${missing.map((a) => a.name).join(", ")} (add stubs)`);
      }
      const testFile = Bun.file(abs(f.test));
      const groups = kindOf(m) === "port" || kindOf(m) === "composition" ? [] : testGroups(bp, m);
      if (groups.length && (await testFile.exists())) {
        let t = await testFile.text();
        const add = groups.filter((a) => !lang.hasTestBlock(t, m, a));
        if (add.length) {
          t = t.trimEnd() + "\n\n" + add.map((a) => lang.renderTestBlock(bp, m, a)).join("\n");
          if (!dry) await Bun.write(abs(f.test), t);
          report.push(`tests appended: ${add.map((a) => a.name).join(", ")}`);
        }
      }
      out(`- ${m.id} (${modulePath(bp, m)}): ${report.join("; ") || "up to date"}`);
    }
    for (const pf of await projectFileStates(root, bp)) {
      if (pf.state === "ok") continue;
      if (pf.state === "user-owned") {
        out(`- ${pf.path}: not generated by architect-first; left alone. It must contain:\n` + pf.content.split("\n").map((l) => "    " + l).join("\n"));
        continue;
      }
      if (!dry) await Bun.write(join(root, pf.path), pf.content);
      out(`- ${pf.path}: ${pf.state === "missing" ? "created" : "updated"}`);
    }
    if (bp.flows?.length) {
      const path = bp.config.flowTests ?? lang.flowTestFile;
      const file = Bun.file(join(root, path));
      if (!(await file.exists())) {
        if (!dry) await Bun.write(join(root, path), lang.renderFlowFile(bp, bp.flows));
        out(`- flows (${path}): created, ${bp.flows.length} pending end-to-end test(s)`);
      } else {
        const t = await file.text();
        const add = bp.flows.filter((fl) => !lang.hasFlowBlock(t, fl));
        if (add.length) {
          if (!dry) await Bun.write(join(root, path), t.trimEnd() + "\n\n" + add.map((fl) => lang.renderFlowBlock(bp, fl)).join("\n"));
          out(`- flows (${path}): appended ${add.map((fl) => fl.id).join(", ")}`);
        }
      }
    }
    // references to other subsystems: the language's own wiring (tsconfig paths, Cargo dependencies)
    const link = await linkSubsystem(root, bp, !dry);
    for (const a of link.added) out(`- ${a}`);
    for (const m of link.missing) out(`- ! ${m}`);
    // after generation succeeded: the schema copy follows the skill's version; editors and Claude read it next to the blueprint
    const schemaState = await writeIfChanged(archPath(root, SCHEMA_FILE), await Bun.file(SCHEMA_PATH).text(), dry);
    if (schemaState !== "unchanged") out(`- ${archDir()}/${SCHEMA_FILE}: ${schemaState}`);
    if (!bp.$schema && !dry) {
      await saveBlueprint(root, { $schema: `./${SCHEMA_FILE}`, ...bp });
      out(`- ${archDir()}/${BLUEPRINT_FILE}: "$schema" added`);
    }
    if (dry) out("(dry run — nothing written)");
  },

  async status() {
    const { root, bp } = await ctx();
    out("module".padEnd(24) + "layer".padEnd(16) + "spec".padEnd(10) + "state".padEnd(13) + "stubs  todos");
    for (const m of topoOrder(bp)) {
      const s = await moduleStats(root, bp, m);
      out(
        m.id.padEnd(24) +
          m.layer.padEnd(16) +
          (m.status ?? "draft").padEnd(10) +
          s.state.padEnd(13) +
          `${s.stubs}/${s.functions}`.padEnd(7) +
          s.todos,
      );
    }
    const fl = await flowStats(root, bp);
    if (fl)
      out(
        `\nflows: ${fl.flows} in ${fl.path}, ${fl.todos} todo(s)` +
          (!fl.exists ? " (file missing: run scaffold)" : fl.written < fl.flows ? ` (${fl.flows - fl.written} without a test: run scaffold)` : ""),
      );
    const rv = await loadReview(root);
    if (rv) {
      const c = counts(rv);
      out(
        `${fl ? "" : "\n"}review: round ${rv.round}${rv.scope ? ` (${rv.scope.at.slice(0, 10)})` : ""}, ${c.open} open (${c.confirmed} confirmed, ${c.unverified} unverified), ` +
          `${c.resolved} resolved, ${c.wontfix} won't fix, ${c.rejected} rejected as false positives`,
      );
    }
    const qa = await loadQa(root);
    if (qa) {
      const c = qaCounts(qa);
      out(`${fl || rv ? "" : "\n"}qa: ${c.total} scenario(s) (${c.automated} automated, ${c.human} for a human): ${c.passed} passed, ${c.failed} failed, ${c.untested} untested`);
    }
    out();
    await printProgress(root, bp);
  },

  async progress() {
    if (!args.includes("--line")) {
      const { root, bp } = await ctx();
      return printProgress(root, bp);
    }
    // a status line runs in any directory: print nothing outside an architect-first project
    const root = rootOpt ?? findRoot();
    if (!root || !existsSync(archPath(root, BLUEPRINT_FILE))) return;
    const p = await projectProgress(root, await loadBlueprint(root));
    out(`architect-first ${bar(p.percent, 100, 10)} ${p.percent}% · ${p.complete}/${p.modules} modules${p.openFindings ? ` · ${p.openFindings} open finding(s)` : ""}`);
  },

  async next() {
    const { root, bp } = await ctx();
    const { ready, unscaffolded, allDone } = await readyModules(root, bp);
    if (ready.length) for (const line of ready) out(line);
    else out(allDone ? "All modules implemented." : "Nothing ready.");
    if (unscaffolded.length) out(`not scaffolded: ${unscaffolded.join(", ")}`);
  },

  async context() {
    const { root, bp } = await ctx();
    const lang = adapterFor(bp);
    const m = requireModule(bp, args[0]);
    const f = moduleFiles(bp, m);
    const s = await moduleStats(root, bp, m);
    const P = pascal(m.id);
    const naming = lang.naming ?? {
      factory: (id: string) => `create${pascal(id)}`,
      depField: camel,
      importOf: (b: Blueprint, d: Module) => `import from "${modulePath(b, d)}" (index)`,
    };
    out(`# Implement: ${m.id}  [${m.layer}, ${kindOf(m)}]  state=${s.state}`);
    out(m.responsibility);
    if (m.notes) out(`Notes: ${m.notes}`);
    const kind = kindOf(m);
    const api = apiOf(bp, m);
    if (m.implements) out(`Implements port [${m.implements}]: ${naming.factory(m.id)}(deps) must return a full ${pascal(m.implements)}Api.`);
    if (kind === "port") out(`This is a port (interface only). Nothing to implement here; implement it in a module with implements: "${m.id}".`);
    out(`\n## Files`);
    out(`- contract (generated, read-only): ${f.contract}`);
    if (lang.renderTesting(bp, m) !== null) out(`- test doubles (generated, read-only): ${f.testing}`);
    if (kind === "composition") out(`- wiring is fully generated from the blueprint; change dependsOn/bindings, not code`);
    else if (kind !== "port" && api.length) out(`- implement here: ${f.impl}  (${s.stubs} stubs)`);
    if (kind !== "port" && kind !== "composition") out(`- tests: ${f.test}  (${s.todos} todos)`);
    out(`- may create private helpers inside ${f.dir}/`);
    if (m.types?.length) {
      out(`\n## Types (from contract)`);
      for (const t of m.types) out(`- ${t.name} = ${t.definition}${t.doc ? `  // ${t.doc}` : ""}`);
    }
    if (m.errors?.length) out(`\n## Errors\n` + m.errors.map((e) => `- ${e.name}${e.doc ? `: ${e.doc}` : ""}`).join("\n"));
    if (api.length) {
      out(`\n## API (${P}Api${m.implements ? ` = ${pascal(m.implements)}Api` : ""})`);
      for (const a of api) {
        out(`- ${a.name}: ${a.signature}`);
        if (a.doc) out(`    ${a.doc}`);
        for (const b of a.behaviors ?? []) out(`    • ${b}`);
        if (a.throws?.length) out(`    throws: ${a.throws.join(", ")}`);
      }
    }
    if (m.events?.length) out(`\n## Events emitted\n` + m.events.map((e) => `- ${e.name}: ${e.payload}`).join("\n"));
    if (m.subscribes?.length) {
      out(`\n## Events you subscribe to (each has a test todo; reference the event name, don't hard-code a copy elsewhere)`);
      for (const sub of m.subscribes) {
        const ev = getModule(bp, sub.from)?.events?.find((e) => e.name === sub.event);
        out(`- ${sub.event} from [${sub.from}]${ev ? `: ${ev.payload || "(no payload)"}` : ""}${sub.doc ? `  → ${sub.doc}` : ""}`);
      }
    }
    if (m.invariants?.length) out(`\n## Invariants\n` + m.invariants.map((i) => `- ${i}`).join("\n"));
    if (kind === "composition") {
      out(`\n## Wiring (generated)`);
      for (const sl of compositionPlan(bp, m).slots)
        out(`- ${sl.key} = ${naming.factory(sl.module.id)}(${sl.deps.length ? `{ ${sl.deps.join(", ")} }` : "{}"})${sl.port ? `   // binds port [${sl.port.id}]` : ""}`);
    }
    const injected = new Set(injectedDeps(bp, m).map((d) => d.id));
    const deps = (m.dependsOn ?? []).map((d) => getModule(bp, d)!).filter((d) => kind !== "composition");
    if (deps.length) {
      out(`\n## Dependencies — use ONLY these (signatures inline; do not open their impl files)`);
      for (const d of deps) {
        const used = m.uses?.[d.id];
        const how = injected.has(d.id)
          ? `injected as deps.${naming.depField(d.id)}${used ? ` (only: ${used.join(", ")})` : ""}`
          : d.id === m.implements
            ? "the port you implement (types only)"
            : naming.importOf(bp, d);
        out(`### ${d.id} — ${how}`);
        for (const t of d.types ?? []) out(`  type ${t.name} = ${t.definition}`);
        for (const e of d.errors ?? []) out(`  error ${e.name}`);
        if (d.id === m.implements) continue;
        for (const a of apiOf(bp, d)) if (!used || used.includes(a.name)) out(`  ${a.name}: ${a.signature}${a.doc ? `  // ${a.doc}` : ""}`);
      }
    }
    if (bp.libraries || bp.sharedLibraries?.length) {
      const known = [...(bp.libraries ?? []), ...(bp.sharedLibraries ?? [])];
      const allowed = (m.packages ?? []).map((p) => known.find((l) => normPkg(l.name) === normPkg(p))!).filter(Boolean);
      out(`\n## Third-party packages you may import`);
      if (!allowed.length) out(`- none. Need one? STOP and ask: it's an architecture decision (research phase).`);
      for (const l of allowed) out(`- ${l.name}${l.version ? `@${l.version}` : ""}: ${l.purpose}`);
    }
    const notes = lang.contextNotes?.(bp, m) ?? [];
    if (notes.length) out(`\n## Testing\n` + notes.map((n) => `- ${n}`).join("\n"));
    out(`\n## Rules`);
    out(`- Do not edit ${f.contract} or the blueprint. If the contract is wrong, STOP and report a contract change request.`);
    out(`- Do not import modules outside the dependency list, or packages outside the list above. Do not read other modules' internals.`);
    out(`- Dependency injection: use services only through \`deps\`; never import or construct them. No hidden dependencies (clock, env, randomness, network) outside injected deps.`);
    out(`- Turn each pending (todo) test into a real test, then replace each NOT_IMPLEMENTED stub.`);
    out(`- Done when: \`af verify --run\` passes and \`af status\` shows ${m.id} complete.`);
  },

  async verify() {
    const { root, bp } = await ctx();
    const run = args.includes("--run");
    let failed = false;
    out("Blueprint:");
    const issues = validate(bp);
    issues.errors.unshift(...externalErrors);
    printIssues(issues, true);
    out(`  ${issues.errors.length ? "✗" : "✓"} ${issues.errors.length} error(s), ${issues.warnings.length} warning(s)`);
    if (issues.errors.length) failed = true;
    if (bp.externals?.length) {
      out("Imports (other subsystems' contracts):");
      for (const x of bp.externals) {
        const rec = bp.imports?.[x.id];
        if (!rec) out(`  ! ${x.id}: not recorded yet; \`af approve\` or \`af sync\` records its contract`);
        else if (rec.hash !== x.approvedHash) {
          out(`  ✗ ${x.id}: its contract changed since ${subsystem?.id ?? "this subsystem"} synced it (${rec.synced}); review the change, adapt, then \`af sync\``);
          failed = true;
        } else out(`  ✓ ${x.id} (synced ${rec.synced})`);
      }
    }
    const link = await linkSubsystem(root, bp, false);
    if (link.missing.length) {
      if (!bp.externals?.length) out("Imports (other subsystems' contracts):");
      for (const m of link.missing) out(`  ✗ ${m}  (\`af scaffold\` adds it)`);
      failed = true;
    }
    for (const m of bp.modules) {
      if (m.status === "approved" && m.approvedHash && m.approvedHash !== contractHash(m))
        out(`  ! [${m.id}] contract changed since approval${m.approvedAt ? ` (${m.approvedAt})` : ""}; \`af reopen ${m.id} --reason "…"\`, then approve`);
      else if (m.status !== "approved" && m.approvedHash) out(`  ! [${m.id}] reopened for a contract change (draft); approve it once the change is done`);
    }

    out("Contracts:");
    let driftCount = 0;
    for (const m of bp.modules) {
      for (const d of await generatedDrift(root, bp, m)) {
        if (d.state === "drift") {
          driftCount++;
          out(`  ✗ ${m.id}: ${d.file} differs from blueprint (hand-edited or blueprint changed — run scaffold, log decision)`);
        } else if (d.state === "missing" && m.status === "approved") out(`  ! ${m.id}: ${d.file} missing (approved but not scaffolded)`);
      }
    }
    for (const pf of await projectFileStates(root, bp)) {
      if (pf.state === "drift") {
        driftCount++;
        out(`  ✗ ${pf.path} differs from blueprint (run scaffold)`);
      } else if (pf.state === "missing") out(`  ! ${pf.path} missing (run scaffold)`);
    }
    if (!driftCount) out("  ✓ no drift");
    else failed = true;

    out("Boundaries:");
    if (!bp.libraries && !bp.sharedLibraries?.length) out("  (blueprint has no \"libraries\" list, so third-party imports are not checked)");
    const { violations, orphans } = await boundaryCheck(root, bp);
    for (const v of violations) out(`  ✗ ${v.file}: ${v.message}  (${v.spec})`);
    for (const o of orphans) out(`  ! ${o}: not inside any module`);
    if (!violations.length) out("  ✓ imports respect dependsOn, public surfaces and injection");
    else failed = true;

    if (bp.libraries?.length) {
      out("Libraries:");
      const stale = bp.libraries.filter((l) => !l.checked || Date.now() - new Date(l.checked).getTime() > 1000 * 60 * 60 * 24 * 180);
      for (const l of stale) out(`  ! ${l.name}: evidence ${l.checked ? `from ${l.checked}` : "missing"}; run \`af libs audit --update\``);
      if (!stale.length) out(`  ✓ ${bp.libraries.length} approved, evidence < 6 months old`);
    }

    out("Hidden dependencies:");
    const effects = await sideEffectCheck(root, bp);
    for (const e of effects) out(`  ! ${e.file}: \`${e.match}\` — ${e.hint} (or set allowSideEffects on [${e.module}])`);
    if (!effects.length) out("  ✓ no ambient side effects outside infrastructure");

    const stats = new Map<string, Awaited<ReturnType<typeof moduleStats>>>();
    for (const m of bp.modules) stats.set(m.id, await moduleStats(root, bp, m));

    if (bp.modules.some((m) => m.subscribes?.length)) {
      out("Subscriptions:");
      // only for modules with no stubs left: before that, the handler may simply not exist yet
      const missing = (await subscriptionCheck(root, bp)).filter((x) => ["implemented", "complete"].includes(stats.get(x.module)!.state));
      for (const x of missing) out(`  ! [${x.module}] subscribes to "${x.event}" from [${x.from}], but no implementation file mentions it`);
      if (!missing.length) out("  ✓ every implemented subscriber references its events");
    }

    out("Progress:");
    let stubs = 0;
    let todos = 0;
    for (const s of stats.values()) {
      stubs += s.stubs;
      todos += s.todos;
    }
    const fl = await flowStats(root, bp);
    // a flow file inside a module directory is already counted with that module
    const flowTodos = fl && !fl.insideModule ? fl.todos : 0;
    out(`  ${stubs} stub(s), ${todos + flowTodos} test todo(s) remaining${fl ? ` (${fl.todos} in end-to-end flows)` : ""}`);
    if (fl && !fl.exists) out(`  ! ${fl.path} missing: run scaffold to generate the end-to-end flow tests`);
    else if (fl && fl.written < fl.flows) out(`  ! ${fl.flows - fl.written} flow(s) without an end-to-end test: run scaffold`);

    const rv = await loadReview(root);
    if (rv) {
      out("Review:");
      const severe = rv.findings.filter((f) => f.status === "confirmed" && (f.severity === "critical" || f.severity === "high"));
      for (const f of severe) out(`  ✗ ${findingLine(f)}`);
      const c = counts(rv);
      if (severe.length) failed = true;
      if (c.unverified) out(`  ! ${c.unverified} unverified finding(s): verify them (\`af review verify\`)`);
      if (c.confirmed > severe.length) out(`  ! ${c.confirmed - severe.length} confirmed medium/low finding(s) open`);
      if (!c.open) out(`  ✓ no open findings (round ${rv.round})`);
    }

    const qa = await loadQa(root);
    if (qa) {
      out("QA handoff:");
      const c = qaCounts(qa);
      const failedQa = qa.scenarios.filter((x) => x.result?.status === "fail");
      for (const x of failedQa) out(`  ${x.priority === "critical" || x.priority === "high" ? "✗" : "!"} ${x.id} [${x.priority}/${x.type}] failed: ${x.scenario}`);
      if (c.failedSevere) failed = true;
      if (c.untested) out(`  ! ${c.untested} scenario(s) not yet run by a person (\`af qa report\`)`);
      if (!failedQa.length && !c.untested) out(`  ✓ ${c.passed} human scenario(s) passed, ${c.automated} automated`);
    }

    if (run) {
      for (const [name, command] of Object.entries(bp.config.commands ?? {})) {
        if (!command) continue;
        out(`${name}: ${command}`);
        const p = Bun.spawnSync(["sh", "-c", command], { cwd: root, stdout: "pipe", stderr: "pipe" });
        const text = (p.stdout.toString() + p.stderr.toString()).trim();
        if (p.exitCode === 0) out("  ✓ passed");
        else {
          failed = true;
          out(`  ✗ exit ${p.exitCode}`);
          // tail only: keep token cost low
          out(text.split("\n").slice(-40).map((l) => "  " + l).join("\n"));
        }
      }
    }
    out(failed ? "VERIFY FAILED" : "VERIFY OK");
    if (failed) exitCode = 1;
  },

  async libs() {
    const [sub, ...rest] = args;
    const root = rootOpt ?? findRoot();
    const bp = root && existsSync(archPath(root, BLUEPRINT_FILE)) ? await loadBlueprint(root) : null;
    const lang = bp ? adapterFor(bp) : undefined;
    const registry = toRegistry(registryOpt) ?? (registryOpt ? undefined : lang?.registry);
    if (registryOpt && !registry) return fail(`Unknown --registry "${registryOpt}". Use one of: ${REGISTRIES.join(", ")}`);
    if (!registry && !(sub === "add" && ((bp && lang) || (workspace && !subsystem))))
      return fail(
        lang
          ? `af libs can't look up ${lang.id} packages (deps.dev covers ${REGISTRIES.join(", ")}). Research them by hand, put the evidence in research.md, and record them with \`af libs add <pkg> --purpose "…"\`.`
          : `Pass --registry <${REGISTRIES.join("|")}> (or run inside a project with a blueprint)`,
      );
    const policy = bp?.config.libraryPolicy ?? workspace?.libraryPolicy ?? {};
    const show = (infos: Awaited<ReturnType<typeof packageInfo>>[]) => {
      for (const p of infos) out(formatRow(p, judge(p, policy)));
    };
    if (sub === "search") {
      if (!rest.length) return fail("Usage: af libs search <query…>");
      const query = rest.join(" ");
      const limit = Number(limitOpt ?? 8);
      // GitHub language filter: --language, else the registry's languages, else the project's language (git: e.g. swift)
      const languages = languageOpt ? [languageOpt] : GITHUB_LANGUAGES[registry!].length ? GITHUB_LANGUAGES[registry!] : lang ? [lang.id] : [];
      const [found, repos] = await Promise.all([searchPackages(registry!, query, limit), githubSearch(query, languages, limit)]);
      out(`(✓ ok, ! check the reasons, ✗ avoid)`);
      if (SEARCHABLE.includes(registry!)) {
        out(`\n${registry} results for "${query}":`);
        if (found.length) show(found);
        else out("  none");
      }
      out(`\nGitHub repositories for "${query}"${languages.length ? ` (${languages.join(", ")})` : ""}, by stars${SEARCHABLE.includes(registry!) ? ", as a second opinion" : ""}:`);
      if (repos === null) out("  GitHub search unavailable (offline or rate limited; `gh auth login` raises the limit)");
      else if (!repos.length) out("  none");
      else show(repos);
      if (found.length && repos?.length) {
        const ids = new Set(repos.map((r) => r.name.toLowerCase()));
        const both = found.filter((p) => p.project && ids.has(p.project.id.toLowerCase())).map((p) => p.name);
        out(`\nIn both lists: ${both.join(", ") || "none"}`);
      }
      if (registry !== "git" && registry !== "go")
        out(`\nGitHub results are repositories: the ${registry} package name can differ. Run \`af libs check <package>\` on the ones you consider.`);
      return;
    }
    if (sub === "check") {
      if (!rest.length) return fail("Usage: af libs check <pkg…>");
      show(await Promise.all(rest.map((n) => packageInfo(registry!, n))));
      return;
    }
    if (workspace && !subsystem && sub === "add") {
      // at the workspace root: a library every subsystem may use
      const name = rest[0];
      if (!name || !purposeOpt) return fail('Usage: af libs add <pkg> --purpose "…" --registry <registry>   (at the workspace root: shared by every subsystem)');
      const info = registry ? await packageInfo(registry, name) : null;
      if (info) {
        const verdict = judge(info, policy);
        out(formatRow(info, verdict));
        if (verdict.level === "reject" && !args.includes("--force")) return fail("Not added: the package fails the library policy (pass --force to override, and log why in decisions.md)");
      } else out(`No registry given: recording ${name} without evidence. Put the evidence in research.md.`);
      const entry = {
        name: info?.name ?? name,
        purpose: purposeOpt,
        version: info?.version,
        repository: info?.repository,
        stars: info?.project?.stars,
        scorecard: info?.project?.scorecard,
        lastRelease: info?.lastRelease?.slice(0, 10),
        license: info?.license ?? info?.project?.license,
        checked: info ? new Date().toISOString().slice(0, 10) : undefined,
      };
      const libs = (workspace.libraries ??= []);
      const i = libs.findIndex((l) => normPkg(l.name) === normPkg(name));
      if (i >= 0) libs[i] = { ...libs[i], ...entry };
      else libs.push(entry);
      await saveWorkspace(rootOpt ?? findRoot()!, workspace);
      out(`Recorded ${entry.name} in ${ARCH_DIR_NAME}/${WORKSPACE_FILE} libraries: every subsystem may list it in a module's packages.`);
      return;
    }
    if (!bp || !root) return fail(`\`af libs ${sub ?? ""}\` needs a project blueprint${workspace && !subsystem ? " (in a workspace: --in <subsystem>, or add a shared library at the root with af libs add)" : ""}`);
    if (sub === "add") {
      const name = rest[0];
      if (!name || !purposeOpt) return fail('Usage: af libs add <pkg> --purpose "…" [--modules a,b] [--force]');
      let info: Partial<Awaited<ReturnType<typeof packageInfo>>> & { name: string } = { name };
      if (registry) {
        const found = await packageInfo(registry, name);
        const verdict = judge(found, policy);
        out(formatRow(found, verdict));
        if (verdict.level === "reject" && !args.includes("--force")) return fail("Not added: the package fails the library policy (pass --force to override, and log why in decisions.md)");
        info = found;
      } else out(`No registry lookup for ${lang!.id}: recording ${name} without evidence. Put the evidence (stars, last release, license) in research.md.`);
      const modules = (modulesOpt ?? "").split(",").filter(Boolean).map((id) => requireModule(bp, id));
      bp.libraries ??= [];
      const entry = {
        name: info.name,
        purpose: purposeOpt,
        version: info.version,
        repository: info.repository,
        stars: info.project?.stars,
        scorecard: info.project?.scorecard,
        lastRelease: info.lastRelease?.slice(0, 10),
        license: info.license ?? info.project?.license,
        checked: new Date().toISOString().slice(0, 10),
      };
      const i = bp.libraries.findIndex((l) => normPkg(l.name) === normPkg(name));
      if (i >= 0) bp.libraries[i] = { ...bp.libraries[i], ...entry };
      else bp.libraries.push(entry);
      for (const m of modules) if (!(m.packages ?? []).some((p) => normPkg(p) === normPkg(info.name))) (m.packages ??= []).push(info.name);
      await saveBlueprint(root, bp);
      out(`Recorded ${info.name} in blueprint.libraries${modules.length ? `; allowed in ${modules.map((m) => m.id).join(", ")}` : ""}.`);
      out(`Log the choice (and the alternatives you rejected) in ${archDir()}/decisions.md.`);
      return;
    }
    if (sub === "audit" || sub === undefined) {
      const libs = bp.libraries ?? [];
      if (!libs.length) return out("No libraries declared.");
      const infos = await Promise.all(libs.map((l) => packageInfo(registry!, l.name)));
      show(infos);
      if (args.includes("--update")) {
        const today = new Date().toISOString().slice(0, 10);
        infos.forEach((info, i) => {
          if (!info.found) return;
          Object.assign(libs[i]!, {
            stars: info.project?.stars,
            scorecard: info.project?.scorecard,
            lastRelease: info.lastRelease?.slice(0, 10),
            license: info.license ?? info.project?.license,
            checked: today,
          });
        });
        await saveBlueprint(root, bp);
        out("Evidence updated.");
      }
      if (infos.some((p) => judge(p, policy).level === "reject")) exitCode = 1;
      return;
    }
    fail(`Unknown: af libs ${sub}. Use search | check | add | audit.`);
  },

  async graph() {
    const { bp } = await ctx();
    if (args.includes("--mermaid")) return out(mermaid(bp));
    for (const m of topoOrder(bp)) out(`${m.layer.padEnd(16)} ${m.id}${m.dependsOn?.length ? `  ← ${m.dependsOn.join(", ")}` : ""}`);
  },

  async docs() {
    const { root, bp } = await ctx();
    let md = `<!-- generated by architect-first from blueprint.json — do not edit -->\n# ${bp.project.name} architecture\n\n`;
    if (bp.project.summary) md += bp.project.summary + "\n\n";
    md += "```mermaid\n" + mermaid(bp) + "\n```\n\n| Module | Layer | Kind | Spec | Responsibility |\n|---|---|---|---|---|\n";
    for (const m of topoOrder(bp)) md += `| ${m.id} | ${m.layer} | ${kindOf(m)} | ${m.status ?? "draft"} | ${m.responsibility} |\n`;
    for (const m of topoOrder(bp)) {
      md += `\n## ${m.id}\n\n${m.responsibility}\n\n`;
      if (m.dependsOn?.length) md += `**Depends on:** ${m.dependsOn.join(", ")}\n\n`;
      if (m.implements) md += `**Implements port:** ${m.implements}\n\n`;
      if (m.uses) md += `**Uses:** ${Object.entries(m.uses).map(([d, n]) => `${d}.{${n.join(", ")}}`).join("; ")}\n\n`;
      if (m.bindings) md += `**Bindings:** ${Object.entries(m.bindings).map(([p, i]) => `${p} → ${i}`).join(", ")}\n\n`;
      if (m.api?.length) md += m.api.map((a) => `- \`${a.name}: ${a.signature}\`${a.doc ? ` — ${a.doc}` : ""}`).join("\n") + "\n\n";
      if (m.events?.length) md += `**Events:** ${m.events.map((e) => `\`${e.name}\``).join(", ")}\n\n`;
      if (m.subscribes?.length) md += `**Subscribes:** ${m.subscribes.map((x) => `\`${x.event}\` (${x.from})`).join(", ")}\n\n`;
      if (m.invariants?.length) md += `**Invariants:**\n${m.invariants.map((i) => `- ${i}`).join("\n")}\n\n`;
      if (m.openQuestions?.length) md += `**Open questions:**\n${m.openQuestions.map((q) => `- ${q}`).join("\n")}\n\n`;
    }
    if (bp.flows?.length) {
      md += `\n## Flows\n`;
      for (const f of bp.flows)
        md += `\n### ${f.id}: ${f.title}\n\n${f.steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}\n\n**Modules:** ${f.modules.join(", ")}\n`;
    }
    await Bun.write(archPath(root, "ARCHITECTURE.md"), md.trimEnd() + "\n");
    out(`Wrote ${archDir()}/ARCHITECTURE.md`);
  },
};

function mermaid(bp: Blueprint): string {
  const lines = ["graph TD"];
  for (const layer of bp.config.layers) {
    const ms = bp.modules.filter((m) => m.layer === layer);
    if (!ms.length) continue;
    lines.push(`  subgraph ${layer}`);
    for (const m of ms) lines.push(`    ${m.id.replace(/-/g, "_")}["${m.id}"]`);
    lines.push("  end");
  }
  for (const m of bp.modules)
    for (const d of m.dependsOn ?? []) lines.push(`  ${m.id.replace(/-/g, "_")} --> ${d.replace(/-/g, "_")}`);
  return lines.join("\n");
}

if (!cmd || cmd === "help" || cmd === "--help" || !commands[cmd]) {
  out(HELP);
  process.exit(cmd && cmd !== "help" && cmd !== "--help" ? 1 : 0);
}
for (const p of await loadAdapters(rootOpt ?? findRoot() ?? process.cwd()))
  console.error(`Skipped language adapter ${p.file}: ${p.error}`);

// a workspace: pick the subsystem (--in, or the one whose folder holds the current directory)
const wsRoot = rootOpt ?? findRoot();
let workspace: Workspace | null = wsRoot && isWorkspace(wsRoot) ? await loadWorkspace(wsRoot) : null;
let subsystem: Subsystem | undefined;
if (workspace) {
  subsystem = inOpt ? getSubsystem(workspace, inOpt) : subsystemAt(wsRoot!, workspace, process.cwd());
  if (inOpt && !subsystem) {
    console.error(`Unknown subsystem "${inOpt}". Subsystems: ${workspace.subsystems.map((s) => s.id).join(", ") || "none yet"}`);
    process.exit(1);
  }
  if (subsystem) setArchDir(subsystemArchDir(subsystem.id));
} else if (inOpt) {
  console.error(`--in needs a workspace (${ARCH_DIR_NAME}/${WORKSPACE_FILE}); create one with \`af workspace init\``);
  process.exit(1);
}
const NO_SUBSYSTEM_NEEDED = new Set(["workspace", "languages", "libs", "scan", "init", "impact"]);
try {
  if (workspace && !subsystem && workspaceCommands[cmd]) await workspaceCommands[cmd]!(wsRoot!);
  else if (workspace && !subsystem && !NO_SUBSYSTEM_NEEDED.has(cmd)) fail(needSubsystem());
  else await commands[cmd]!();
} catch (e) {
  // an unfinished adapter (af languages new): say which member is missing, no stack trace
  if ((e as Error).name !== ADAPTER_TODO) throw e;
  fail((e as Error).message);
}
process.exit(exitCode);
