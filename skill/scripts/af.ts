#!/usr/bin/env bun
/**
 * architect-first CLI — deterministic work so the LLM doesn't spend tokens on it.
 * Usage: bun af.ts <command> [args] [--root <dir>]
 */
import { dirname, join, relative } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import {
  ARCH_DIR,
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
import { normPkg } from "./lib/blueprint";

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

  --root <dir>                project root (default: nearest dir containing .architect/)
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
const [cmd, ...args] = argv;
const out = (s = "") => console.log(s);
let exitCode = 0;
const fail = (s: string) => {
  console.error(s);
  exitCode = 1;
};

async function ctx(): Promise<{ root: string; bp: Blueprint }> {
  const root = rootOpt ?? findRoot();
  if (!root || !existsSync(join(root, ARCH_DIR, BLUEPRINT_FILE))) {
    console.error(`No ${ARCH_DIR}/${BLUEPRINT_FILE} found. Run \`af init\` first.`);
    process.exit(1);
  }
  return { root, bp: await loadBlueprint(root) };
}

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
async function edit(usage: string, change: (bp: Blueprint, pos: string[]) => string | { error: string }) {
  if (args[0] !== "add") return fail(`Usage: af ${cmd} ${usage}`);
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

const editCommands: Record<string, () => Promise<void>> = {
  module: () =>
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

const commands: Record<string, () => Promise<void>> = {
  ...editCommands,
  async init() {
    const root = rootOpt ?? process.cwd();
    const dir = join(root, ARCH_DIR);
    if (existsSync(join(dir, BLUEPRINT_FILE))) return fail(`${ARCH_DIR}/${BLUEPRINT_FILE} already exists`);
    mkdirSync(dir, { recursive: true });
    const templates = join(import.meta.dir, "..", "templates");
    const bp = (await Bun.file(join(templates, "blueprint.empty.json")).json()) as Blueprint;
    const available = ADAPTERS.map((a) => a.id).join(", ");
    let adapter = languageOpt ? findAdapter(languageOpt) : undefined;
    if (languageOpt && !adapter) return fail(`Unknown language "${languageOpt}". Available: ${available}`);
    if (!adapter) {
      // auto-detect from marker files; never guess when it's ambiguous or empty
      const found = detectAdapters(root);
      if (found.length !== 1)
        return fail(
          found.length
            ? `Several languages detected (${found.map((a) => a.id).join(", ")}). Pass --language <id>.`
            : `No language detected (no ${ADAPTERS.flatMap((a) => a.detect).join(", ")}). Pass --language <id>: ${available}`,
        );
      adapter = found[0]!;
    }
    bp.project.name = args[0] ?? root.split("/").pop() ?? "project";
    await Bun.write(join(dir, SCHEMA_FILE), Bun.file(SCHEMA_PATH));
    bp.config = { ...bp.config, ...adapter.defaults, ...adapter.initConfig?.(root), language: adapter.id, layers: bp.config.layers };
    await saveBlueprint(root, bp);
    for (const f of ["requirements.md", "research.md", "decisions.md"])
      if (!existsSync(join(dir, f))) await Bun.write(join(dir, f), Bun.file(join(templates, f)));
    out(`Created ${ARCH_DIR}/{blueprint.json,${SCHEMA_FILE},requirements.md,research.md,decisions.md} (language: ${adapter.id})`);
  },

  async scan() {
    const root = rootOpt ?? findRoot() ?? process.cwd();
    const bp = existsSync(join(root, ARCH_DIR, BLUEPRINT_FILE)) ? await loadBlueprint(root) : null;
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
    const bp = existsSync(join(root, ARCH_DIR, BLUEPRINT_FILE)) ? await loadBlueprint(root) : null;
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
      await Bun.write(join(root, ARCH_DIR, "REVIEW.md"), text);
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
      await Bun.write(join(root, ARCH_DIR, "QA.md"), text);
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
    if (issues.errors.length) {
      printIssues(issues, true);
      return fail("Not approved: fix blueprint errors first");
    }
    if (!targets.length && !baselined.length) return out(ids.length ? `Already approved: ${ids.join(", ")}` : "No draft modules to approve.");
    await saveBlueprint(root, bp);
    if (targets.length) out(`Approved: ${targets.map((m) => m.id).join(", ")}`);
    const skipped = requested.filter((m) => !targets.includes(m));
    if (skipped.length) out(`Already approved: ${skipped.map((m) => m.id).join(", ")}`);
    if (baselined.length) out(`Recorded the approved contract hash of ${baselined.length} module(s) approved earlier.`);
  },

  async reopen() {
    const { root, bp } = await ctx();
    const ids = args.filter((a) => !a.startsWith("--"));
    if (!ids.length) return fail('Usage: af reopen <id…> --reason "why the contract must change"');
    const targets = ids.map((id) => requireModule(bp, id));
    const drafts = targets.filter((m) => m.status !== "approved");
    if (drafts.length) return fail(`Not approved, nothing to reopen: ${drafts.map((m) => m.id).join(", ")}`);
    const path = join(root, ARCH_DIR, "decisions.md");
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
    // after generation succeeded: the schema copy follows the skill's version; editors and Claude read it next to the blueprint
    const schemaState = await writeIfChanged(join(root, ARCH_DIR, SCHEMA_FILE), await Bun.file(SCHEMA_PATH).text(), dry);
    if (schemaState !== "unchanged") out(`- ${ARCH_DIR}/${SCHEMA_FILE}: ${schemaState}`);
    if (!bp.$schema && !dry) {
      await saveBlueprint(root, { $schema: `./${SCHEMA_FILE}`, ...bp });
      out(`- ${ARCH_DIR}/${BLUEPRINT_FILE}: "$schema" added`);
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
    if (!root || !existsSync(join(root, ARCH_DIR, BLUEPRINT_FILE))) return;
    const p = await projectProgress(root, await loadBlueprint(root));
    out(`architect-first ${bar(p.percent, 100, 10)} ${p.percent}% · ${p.complete}/${p.modules} modules${p.openFindings ? ` · ${p.openFindings} open finding(s)` : ""}`);
  },

  async next() {
    const { root, bp } = await ctx();
    const done = new Set<string>();
    const stats = new Map<string, Awaited<ReturnType<typeof moduleStats>>>();
    for (const m of bp.modules) {
      const s = await moduleStats(root, bp, m);
      stats.set(m.id, s);
      if (s.state === "implemented" || s.state === "complete") done.add(m.id);
    }
    const ready = topoOrder(bp).filter(
      (m) => !done.has(m.id) && stats.get(m.id)!.scaffolded && (m.dependsOn ?? []).every((d) => done.has(d)),
    );
    const unscaffolded = bp.modules.filter((m) => !stats.get(m.id)!.scaffolded).map((m) => m.id);
    if (ready.length) for (const m of ready) out(`${m.id}  (${stats.get(m.id)!.stubs} stubs, ${stats.get(m.id)!.todos} test todos)`);
    else out(done.size === bp.modules.length ? "All modules implemented." : "Nothing ready.");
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
    if (bp.libraries) {
      const allowed = (m.packages ?? []).map((p) => bp.libraries!.find((l) => normPkg(l.name) === normPkg(p))!).filter(Boolean);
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
    printIssues(issues, true);
    out(`  ${issues.errors.length ? "✗" : "✓"} ${issues.errors.length} error(s), ${issues.warnings.length} warning(s)`);
    if (issues.errors.length) failed = true;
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
    if (!bp.libraries) out("  (blueprint has no \"libraries\" list, so third-party imports are not checked)");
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
    const bp = root && existsSync(join(root, ARCH_DIR, BLUEPRINT_FILE)) ? await loadBlueprint(root) : null;
    const lang = bp ? adapterFor(bp) : undefined;
    const registry = toRegistry(registryOpt) ?? (registryOpt ? undefined : lang?.registry);
    if (registryOpt && !registry) return fail(`Unknown --registry "${registryOpt}". Use one of: ${REGISTRIES.join(", ")}`);
    if (!registry && !(sub === "add" && bp && lang))
      return fail(
        lang
          ? `af libs can't look up ${lang.id} packages (deps.dev covers ${REGISTRIES.join(", ")}). Research them by hand, put the evidence in research.md, and record them with \`af libs add <pkg> --purpose "…"\`.`
          : `Pass --registry <${REGISTRIES.join("|")}> (or run inside a project with a blueprint)`,
      );
    const policy = bp?.config.libraryPolicy ?? {};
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
    if (!bp || !root) return fail(`\`af libs ${sub ?? ""}\` needs a project blueprint`);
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
      out(`Log the choice (and the alternatives you rejected) in ${ARCH_DIR}/decisions.md.`);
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
    await Bun.write(join(root, ARCH_DIR, "ARCHITECTURE.md"), md.trimEnd() + "\n");
    out(`Wrote ${ARCH_DIR}/ARCHITECTURE.md`);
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
try {
  await commands[cmd]!();
} catch (e) {
  // an unfinished adapter (af languages new): say which member is missing, no stack trace
  if ((e as Error).name !== ADAPTER_TODO) throw e;
  fail((e as Error).message);
}
process.exit(exitCode);
