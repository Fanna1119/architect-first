/**
 * `af review`: the deterministic half of a code review.
 *   1. change detection   git: uncommitted (default), staged, or everything since a base ref
 *   2. context            owning modules, their dependencies and dependents, importers of changed
 *                         files, decisions that mention them, project review rules
 *   3. static checks      on the changed lines only; recorded as findings with source "check"
 *   4. findings store     .architect/review.json: every finding gets an id, a lens, a severity
 *                         and a status (unverified → confirmed/rejected → resolved/wontfix)
 * The reviewing itself (reading the code through each lens) and the verification of each
 * finding are done by the model, guided by phases/review.md. Works without a blueprint.
 */
import { dirname, join, relative, resolve, sep } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { ARCH_DIR, BLUEPRINT_FILE, type Blueprint, type Module, STUB_MARKER, contractHash, kindOf, modulePath } from "./blueprint";
import type { LanguageAdapter } from "./languages";
import { boundaryCheck, entryPointMatchers, generatedDrift, isEntryPoint, ownerResolver } from "./inspect";
import { moduleFiles } from "./project";
import { findDuplicates } from "./scan";

export const LENSES = ["correctness", "security", "performance", "architecture", "tests", "maintainability"] as const;
export type Lens = (typeof LENSES)[number];
export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];
export type Status = "unverified" | "confirmed" | "rejected" | "resolved" | "wontfix";

export type Finding = {
  id: string;
  lens: Lens;
  severity: Severity;
  file: string;
  line?: number;
  title: string;
  evidence?: string;
  fix?: string;
  /** "check": found by af's static checks; "review": by a reviewing pass */
  source: "check" | "review";
  status: Status;
  /** why it was confirmed, rejected or won't be fixed */
  reason?: string;
  round: number;
  created: string;
  updated?: string;
};

export type ReviewState = {
  round: number;
  /** what the latest round looked at; `head` is the commit it was based on */
  scope: { label: string; files: string[]; at: string; head?: string } | null;
  findings: Finding[];
};

export const REVIEW_FILE = "review.json";
export const OPEN: Status[] = ["unverified", "confirmed"];
const today = () => new Date().toISOString().slice(0, 10);

export async function loadReview(root: string): Promise<ReviewState | null> {
  const f = Bun.file(join(root, ARCH_DIR, REVIEW_FILE));
  return (await f.exists()) ? ((await f.json()) as ReviewState) : null;
}

export async function saveReview(root: string, state: ReviewState): Promise<void> {
  mkdirSync(join(root, ARCH_DIR), { recursive: true });
  await Bun.write(join(root, ARCH_DIR, REVIEW_FILE), JSON.stringify(state, null, 2) + "\n");
}

export function nextId(state: ReviewState): string {
  const n = Math.max(0, ...state.findings.map((f) => Number(f.id.slice(2)) || 0)) + 1;
  return `R-${String(n).padStart(3, "0")}`;
}

export type ReviewCounts = { total: number; open: number; unverified: number; confirmed: number; openSevere: number; resolved: number; rejected: number; wontfix: number };
export function counts(state: ReviewState | null): ReviewCounts {
  const fs = state?.findings ?? [];
  const n = (s: Status) => fs.filter((f) => f.status === s).length;
  return {
    total: fs.length,
    open: fs.filter((f) => OPEN.includes(f.status)).length,
    unverified: n("unverified"),
    confirmed: n("confirmed"),
    openSevere: fs.filter((f) => f.status === "confirmed" && (f.severity === "critical" || f.severity === "high")).length,
    resolved: n("resolved"),
    rejected: n("rejected"),
    wontfix: n("wontfix"),
  };
}

// ── 1. Change detection ─────────────────────────────────────────────────────

export type ChangedFile = {
  path: string;
  status: "A" | "M" | "D" | "R";
  added: number;
  removed: number;
  /** added lines (new-side numbering) and their text */
  lines: { n: number; text: string }[];
};
export type ChangeSet = { label: string; files: ChangedFile[]; head?: string };

const IGNORED = /(^|\/)(node_modules|target|dist|\.git)\/|(^|\/)(bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock)$|^\.architect\/(review\.json|REVIEW\.md)$/;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

function git(root: string, ...args: string[]): { ok: boolean; out: string } {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString() };
}

export function isGitRepo(root: string) {
  return git(root, "rev-parse", "--is-inside-work-tree").ok;
}

/** What to review: uncommitted changes (default), the index (`staged`), or everything since `base` */
export async function detectChanges(root: string, opts: { base?: string; staged?: boolean }): Promise<ChangeSet | { error: string }> {
  if (!isGitRepo(root)) return { error: "Not a git repository: af review needs git to find the changes." };
  const hasHead = git(root, "rev-parse", "--verify", "-q", "HEAD").ok;
  let diffArgs: string[];
  let label: string;
  if (opts.staged) {
    diffArgs = ["--cached"];
    label = "staged changes";
  } else if (opts.base) {
    const mb = git(root, "merge-base", opts.base, "HEAD");
    if (!mb.ok) return { error: `Can't find a common ancestor of ${opts.base} and HEAD.` };
    diffArgs = [mb.out.trim()];
    label = `changes since ${opts.base} (merge base ${mb.out.trim().slice(0, 8)}), including uncommitted`;
  } else {
    diffArgs = [hasHead ? "HEAD" : EMPTY_TREE];
    label = hasHead ? "uncommitted changes (vs HEAD)" : "all files (no commits yet)";
  }
  const files = new Map<string, ChangedFile>();
  for (const l of git(root, "diff", "--name-status", "-M", "--relative", ...diffArgs).out.split("\n").filter(Boolean)) {
    const [st, a, b] = l.split("\t");
    const path = (st!.startsWith("R") ? b : a)!;
    files.set(path, { path, status: (st![0] as ChangedFile["status"]) ?? "M", added: 0, removed: 0, lines: [] });
  }
  // added lines per file, from a zero-context diff
  let cur: ChangedFile | undefined;
  let n = 0;
  for (const l of git(root, "diff", "-U0", "--no-color", "--relative", "-M", ...diffArgs).out.split("\n")) {
    if (l.startsWith("+++ ")) cur = files.get(l.slice(4).replace(/^b\//, ""));
    else if (l.startsWith("@@")) n = Number(/\+(\d+)/.exec(l)?.[1] ?? 0);
    else if (cur && l.startsWith("+")) {
      cur.lines.push({ n: n++, text: l.slice(1) });
      cur.added++;
    } else if (cur && l.startsWith("-") && !l.startsWith("---")) cur.removed++;
  }
  if (!opts.staged)
    for (const path of git(root, "ls-files", "--others", "--exclude-standard").out.split("\n").filter(Boolean)) {
      const f = Bun.file(join(root, path));
      const text = (await f.exists()) ? await f.text().catch(() => "") : "";
      const lines = text.split("\n");
      if (text.endsWith("\n")) lines.pop();
      files.set(path, { path, status: "A", added: lines.length, removed: 0, lines: lines.map((t, i) => ({ n: i + 1, text: t })) });
    }
  const head = hasHead ? git(root, "rev-parse", "HEAD").out.trim() : undefined;
  return { label, head, files: [...files.values()].filter((f) => !IGNORED.test(f.path)).sort((a, b) => a.path.localeCompare(b.path)) };
}

// ── 2 + 3. Context and static checks ────────────────────────────────────────

export type CheckFinding = Omit<Finding, "id" | "status" | "round" | "created" | "source"> & { certain: boolean };

export type ReviewContext = {
  changes: ChangeSet;
  /** per changed file: owning module and role */
  files: { file: ChangedFile; module?: Module; role: string; generated: boolean; test: boolean }[];
  modules: { m: Module; dependsOn: string[]; usedBy: string[]; contractChanged: boolean }[];
  importers: { file: string; importedBy: string[] }[];
  decisions: string[];
  rules: string | null;
  untested: string[];
  checks: CheckFinding[];
};

const SECRET = [
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\b(api[_-]?key|secret|password|passwd|token|auth)\b\s*[:=]\s*["'][^"'\s]{8,}["']/i,
];
const DEBUG = /\bconsole\.(log|debug|trace)\(|^\s*debugger\s*;?\s*$|\bdbg!\(|\bprint(ln)?!\(\s*"(DEBUG|debug)/;
const MARKER = /\b(TODO|FIXME|XXX|HACK)\b/;

/** Build the review context and run the static checks on the changed lines */
export async function reviewContext(root: string, changes: ChangeSet, lang: LanguageAdapter | null, bp: Blueprint | null): Promise<ReviewContext> {
  const abs = (p: string) => resolve(root, p);
  const ownerOf = bp ? ownerResolver(root, bp) : () => undefined;
  const entry = bp ? entryPointMatchers(bp) : [];
  const generatedFiles = new Map<string, Module>();
  if (bp && lang)
    for (const m of bp.modules) {
      const f = moduleFiles(bp, m);
      generatedFiles.set(abs(f.contract), m);
      if (lang.renderTesting(bp, m) !== null) generatedFiles.set(abs(f.testing), m);
    }
  const projectOwned = new Set(bp && lang ? (lang.projectFiles?.(bp) ?? []).map((f) => abs(f.path)) : []);
  const checks: CheckFinding[] = [];
  const push = (c: CheckFinding) => checks.push(c);

  const files = changes.files.map((file) => {
    const a = abs(file.path);
    const m = bp && !isEntryPoint(root, bp, a, entry) ? ownerOf(a) : undefined;
    const test = !!lang?.isTestFile(a);
    const generated = generatedFiles.has(a) || projectOwned.has(a);
    let role = test ? "test" : generated ? "generated" : "source";
    if (bp && m) {
      const f = moduleFiles(bp, m);
      if (a === abs(f.impl)) role = "impl";
      else if (a === abs(f.index)) role = "public surface";
    }
    if (file.path === `${ARCH_DIR}/${BLUEPRINT_FILE}`) role = "blueprint";
    return { file, module: m, role, generated, test };
  });

  // per-line checks on added lines
  const sideEffects = lang?.sideEffectPatterns ?? [];
  const lowest = bp?.config.layers[0];
  for (const { file, module: m, test, generated } of files) {
    if (generated || file.status === "D") continue;
    const sideEffectsAllowed = !bp || !m || m.layer === lowest || kindOf(m) === "composition" || !!m.allowSideEffects;
    for (const { n, text } of file.lines) {
      if (SECRET.some((r) => r.test(text)))
        push({ lens: "security", severity: "critical", file: file.path, line: n, title: "possible hard-coded secret", evidence: text.trim().slice(0, 120), certain: false });
      if (test) continue;
      if (DEBUG.test(text)) push({ lens: "maintainability", severity: "low", file: file.path, line: n, title: "debug output left in", evidence: text.trim().slice(0, 120), certain: true });
      if (MARKER.test(text) && !text.includes(STUB_MARKER))
        push({ lens: "maintainability", severity: "low", file: file.path, line: n, title: `unresolved ${MARKER.exec(text)![1]} added`, evidence: text.trim().slice(0, 120), certain: true });
      if (bp && !sideEffectsAllowed && lang)
        for (const { pattern, hint } of sideEffects)
          if (pattern.test(text.replace(/\/\/.*$/, "")))
            push({ lens: "architecture", severity: "medium", file: file.path, line: n, title: `hidden dependency: ${hint}`, evidence: text.trim().slice(0, 120), certain: true });
    }
  }

  // duplicated blocks that involve added lines
  if (lang) {
    const srcRoot = bp?.config.srcRoot ?? lang.defaults.srcRoot ?? "src";
    const texts = new Map<string, string>();
    if (existsSync(abs(srcRoot)))
      for await (const f of new Bun.Glob(lang.sourceGlob).scan({ cwd: abs(srcRoot), onlyFiles: true })) {
        const p = join(srcRoot, f);
        if (f.includes("node_modules") || lang.isTestFile(abs(p)) || generatedFiles.has(abs(p))) continue;
        texts.set(p, await Bun.file(abs(p)).text());
      }
    const added = new Map(files.map(({ file }) => [file.path, new Set(file.lines.map((l) => l.n))]));
    const touches = (loc: string) => {
      const [, path, from, to] = /^(.*):(\d+)-(\d+)$/.exec(loc) ?? [];
      const set = path ? added.get(path) : undefined;
      if (!set) return null;
      for (let i = Number(from); i <= Number(to); i++) if (set.has(i)) return { path: path!, line: Number(from) };
      return null;
    };
    for (const d of findDuplicates(texts, 8)) {
      const hit = touches(d.a) ?? touches(d.b);
      if (hit)
        push({ lens: "maintainability", severity: "medium", file: hit.path, line: hit.line, title: `duplicates ${hit.path === d.a.split(":")[0] && touches(d.a) ? d.b : d.a} (${d.lines} lines)`, evidence: `${d.a} ≡ ${d.b}`, certain: true });
    }
  }

  // architecture: generated files edited by hand, boundary violations, contracts changed after approval
  const modules: ReviewContext["modules"] = [];
  let untested: string[] = [];
  if (bp && lang) {
    const touched = [...new Set(files.map((f) => f.module).filter((m): m is Module => !!m))];
    for (const m of touched) {
      for (const d of await generatedDrift(root, bp, m))
        if (d.state === "drift" && files.some((f) => f.file.path === d.file))
          push({ lens: "architecture", severity: "high", file: d.file, title: "generated file edited by hand (it is rendered from the blueprint)", evidence: "differs from a fresh render; change the blueprint and run af scaffold", certain: true });
    }
    const changedAbs = new Set(files.map((f) => abs(f.file.path)));
    for (const v of (await boundaryCheck(root, bp)).violations)
      if (changedAbs.has(abs(v.file))) push({ lens: "architecture", severity: "high", file: v.file, title: v.message, evidence: `import ${v.spec}`, certain: true });
    const affected = new Set(touched.map((m) => m.id));
    const blueprintChanged = files.some((f) => f.role === "blueprint");
    for (const m of bp.modules) {
      const contractChanged = !!(m.status === "approved" && m.approvedHash && m.approvedHash !== contractHash(m));
      if (contractChanged && blueprintChanged)
        push({ lens: "architecture", severity: "high", file: `${ARCH_DIR}/${BLUEPRINT_FILE}`, title: `[${m.id}] approved contract changed without reopening it`, evidence: "contract hash differs from the approved one; af reopen with a decision first", certain: true });
      if (affected.has(m.id) || contractChanged)
        modules.push({ m, dependsOn: m.dependsOn ?? [], usedBy: bp.modules.filter((o) => o.dependsOn?.includes(m.id)).map((o) => o.id), contractChanged });
    }
    // behaviour changed, tests didn't
    untested = touched
      .filter((m) => files.some((f) => f.module === m && (f.role === "impl" || f.role === "source") && f.file.added > 0))
      .filter((m) => !files.some((f) => f.module === m && f.test))
      .map((m) => m.id);
    for (const id of untested) {
      const f = files.find((x) => x.module?.id === id && (x.role === "impl" || x.role === "source"))!;
      push({ lens: "tests", severity: "medium", file: f.file.path, title: `[${id}] code changed but none of its tests did`, evidence: `changed: ${files.filter((x) => x.module?.id === id).map((x) => x.file.path).join(", ")}`, certain: false });
    }
  } else
    untested = files.some((f) => f.test) ? [] : files.filter((f) => f.role === "source" && f.file.added > 0 && !!lang).map((f) => f.file.path);

  return {
    changes,
    files,
    modules,
    importers: lang ? await importersOf(root, lang, bp, files.filter((f) => !f.test && f.file.status !== "A").map((f) => f.file.path)) : [],
    decisions: await decisionsAbout(root, modules.map((x) => x.m.id)),
    rules: await readRules(root),
    untested,
    checks,
  };
}

/** Files that import each changed file: the call sites a change can break */
async function importersOf(root: string, lang: LanguageAdapter, bp: Blueprint | null, changed: string[]): Promise<ReviewContext["importers"]> {
  if (!changed.length) return [];
  const srcRoot = bp?.config.srcRoot ?? lang.defaults.srcRoot ?? "src";
  const srcAbs = resolve(root, srcRoot);
  if (!existsSync(srcAbs)) return [];
  const ctxBp = bp ?? ({ config: { ...lang.defaults, language: lang.id, srcRoot, layers: [] }, modules: [], project: { name: "review" } } as unknown as Blueprint);
  const aliases = Object.entries(ctxBp.config.aliases ?? {});
  // a module is imported through its directory, index or mod file
  const key = (p: string) => p.replace(/\.[^./]+$/, "").replace(/[/\\](index|mod)$/, "");
  const wanted = new Map(changed.map((c) => [key(resolve(root, c)), c]));
  const out = new Map<string, Set<string>>();
  for await (const f of new Bun.Glob(lang.sourceGlob).scan({ cwd: srcAbs, onlyFiles: true })) {
    if (f.includes("node_modules")) continue;
    const file = join(srcAbs, f);
    for (const spec of lang.extractImports(await Bun.file(file).text())) {
      let target = lang.resolveImport?.(spec, file, root, ctxBp) ?? null;
      if (!lang.resolveImport) {
        if (spec.startsWith(".")) target = resolve(dirname(file), spec);
        else for (const [prefix, to] of aliases) if (spec.startsWith(prefix)) target = resolve(root, to, spec.slice(prefix.length));
      }
      const hit = target && wanted.get(key(target));
      if (hit && resolve(root, hit) !== file) (out.get(hit) ?? out.set(hit, new Set()).get(hit)!).add(relative(root, file).split(sep).join("/"));
    }
  }
  return [...out].map(([file, s]) => ({ file, importedBy: [...s].sort() }));
}

async function decisionsAbout(root: string, ids: string[]): Promise<string[]> {
  const f = Bun.file(join(root, ARCH_DIR, "decisions.md"));
  if (!ids.length || !(await f.exists())) return [];
  const text = (await f.text()).replace(/<!--[\s\S]*?-->/g, "");
  return text
    .split(/^## /m)
    .slice(1)
    .filter((e) => ids.some((id) => new RegExp(`(^|[^\\w-])${id}([^\\w-]|$)`).test(e)))
    .map((e) => e.split("\n")[0]!.trim());
}

async function readRules(root: string): Promise<string | null> {
  const f = Bun.file(join(root, ARCH_DIR, "review-rules.md"));
  if (!(await f.exists())) return null;
  const text = (await f.text()).replace(/<!--[\s\S]*?-->/g, "").trim();
  return text || null;
}

// ── 4. Recording a round ────────────────────────────────────────────────────

const checkKey = (f: { lens: string; file: string; title: string; evidence?: string }) => `${f.lens}\0${f.file}\0${f.title}\0${f.evidence ?? ""}`;

/**
 * Start a new round: record new check findings, close check findings in the reviewed files that
 * no longer fire, keep everything else (review findings stay until verified and resolved).
 */
export function recordRound(state: ReviewState | null, ctx: ReviewContext): { state: ReviewState; added: Finding[]; autoResolved: Finding[] } {
  const s: ReviewState = state ?? { round: 0, scope: null, findings: [] };
  const prev = s.scope;
  s.round++;
  s.scope = { label: ctx.changes.label, files: ctx.changes.files.map((f) => f.path), at: new Date().toISOString(), ...(ctx.changes.head ? { head: ctx.changes.head } : {}) };
  const inScope = new Set(s.scope.files);
  // same commit as last round, same kind of scope: a file that left the diff was reverted, so re-checking found nothing.
  // After a commit, a dropped file may have been committed with the problem: leave it open.
  if (prev && prev.head === ctx.changes.head && prev.label === s.scope.label) for (const f of prev.files) inScope.add(f);
  const current = new Set(ctx.checks.map(checkKey));
  const autoResolved: Finding[] = [];
  for (const f of s.findings)
    if (f.source === "check" && OPEN.includes(f.status) && inScope.has(f.file) && !current.has(checkKey(f))) {
      f.status = "resolved";
      f.reason = `no longer detected (round ${s.round})`;
      f.updated = today();
      autoResolved.push(f);
    }
  const known = new Set(s.findings.filter((f) => f.source === "check" && f.status !== "resolved").map(checkKey));
  const added: Finding[] = [];
  for (const c of ctx.checks) {
    if (known.has(checkKey(c))) continue;
    known.add(checkKey(c));
    const { certain, ...rest } = c;
    const f: Finding = { id: nextId(s), ...rest, source: "check", status: certain ? "confirmed" : "unverified", ...(certain ? { reason: "deterministic check" } : {}), round: s.round, created: today() };
    s.findings.push(f);
    added.push(f);
  }
  return { state: s, added, autoResolved };
}

// ── Output ──────────────────────────────────────────────────────────────────

const SEV_ORDER = (s: Severity) => SEVERITIES.indexOf(s);
export const loc = (f: Finding) => `${f.file}${f.line ? `:${f.line}` : ""}`;
export const findingLine = (f: Finding) => `${f.id} [${f.severity}/${f.lens}] ${loc(f)}: ${f.title}${f.status === "unverified" ? "  (unverified)" : ""}`;

export function formatBrief(ctx: ReviewContext, state: ReviewState, added: Finding[], autoResolved: Finding[], cap = 15): string {
  const L: string[] = [];
  const plus = ctx.changes.files.reduce((n, f) => n + f.added, 0);
  const minus = ctx.changes.files.reduce((n, f) => n + f.removed, 0);
  L.push(`Review round ${state.round} · ${ctx.changes.label} · ${ctx.changes.files.length} file(s), +${plus} −${minus}`);
  if (!ctx.changes.files.length) {
    L.push("Nothing to review.");
    if (autoResolved.length) L.push(`Resolved (reverted, no longer detected): ${autoResolved.map((f) => f.id).join(", ")}`);
    const open = state.findings.filter((f) => OPEN.includes(f.status)).length;
    if (open) L.push(`Still open: ${open} (af review report)`);
    return L.join("\n");
  }

  L.push("", "Changed files:");
  const w = Math.min(48, Math.max(...ctx.files.map((f) => f.file.path.length)));
  for (const { file, module: m, role, generated } of ctx.files) {
    const ranges = rangesOf(file.lines.map((l) => l.n));
    L.push(
      `  ${file.status} ${file.path.padEnd(w)}  +${file.added} −${file.removed}`.padEnd(w + 18) +
        `${m ? `[${m.id}] ` : ""}${generated ? "GENERATED (never edit by hand)" : role}${ranges && file.status !== "A" ? `  lines ${ranges}` : ""}`,
    );
  }

  if (ctx.modules.length) {
    L.push("", "Modules affected (review against their contracts: `af context <id>`):");
    for (const { m, dependsOn, usedBy, contractChanged } of ctx.modules)
      L.push(`  ${m.id} (${m.layer}, ${kindOf(m)}, ${m.status ?? "draft"})  depends on: ${dependsOn.join(", ") || "—"}  used by: ${usedBy.join(", ") || "—"}${contractChanged ? "  ! contract changed since approval" : ""}`);
  }
  if (ctx.importers.length) {
    L.push("", "Importers of changed files (call sites a change can break):");
    for (const i of ctx.importers.slice(0, cap)) L.push(`  ${i.file} ← ${i.importedBy.slice(0, 6).join(", ")}${i.importedBy.length > 6 ? ` … +${i.importedBy.length - 6}` : ""}`);
  }
  if (ctx.decisions.length) L.push("", "Decisions about these modules (decisions.md):", ...ctx.decisions.map((d) => `  ${d}`));
  L.push("", ctx.rules ? `Project review rules (.architect/review-rules.md):\n${ctx.rules.split("\n").map((l) => "  " + l).join("\n")}` : "Project review rules: none (.architect/review-rules.md)");

  L.push("", `Static checks: ${added.length} new finding(s)${autoResolved.length ? `, ${autoResolved.length} resolved (no longer detected)` : ""}`);
  for (const f of added.slice(0, cap)) L.push(`  ${findingLine(f)}`);
  if (added.length > cap) L.push(`  … ${added.length - cap} more (af review report)`);

  const open = state.findings.filter((f) => OPEN.includes(f.status) && !added.includes(f)).sort((a, b) => SEV_ORDER(a.severity) - SEV_ORDER(b.severity));
  if (open.length) {
    L.push("", `Still open from earlier rounds: ${open.length}`);
    for (const f of open.slice(0, cap)) L.push(`  ${findingLine(f)}`);
  }
  L.push("", "Next: review the diff through each lens, record findings with `af review add`, verify each one, then `af review report`.");
  return L.join("\n");
}

function rangesOf(ns: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < ns.length; ) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j]! + 1) j++;
    out.push(i === j ? `${ns[i]}` : `${ns[i]}-${ns[j]}`);
    i = j + 1;
  }
  return out.length > 6 ? `${out.slice(0, 6).join(", ")}, …` : out.join(", ");
}

/** The consolidated report: open findings by severity with evidence and fix; closed ones summarized */
export function formatReport(state: ReviewState): string {
  const c = counts(state);
  const L: string[] = [`# Review report`, ""];
  L.push(`Round ${state.round}${state.scope ? ` · ${state.scope.label} · ${state.scope.files.length} file(s) · ${state.scope.at.slice(0, 10)}` : ""}`);
  L.push(`Open: ${c.open} (${c.confirmed} confirmed, ${c.unverified} unverified) · resolved ${c.resolved} · won't fix ${c.wontfix} · rejected as false positives ${c.rejected}`);
  const section = (title: string, fs: Finding[], detail: boolean) => {
    if (!fs.length) return;
    L.push("", `## ${title}`);
    for (const f of fs.sort((a, b) => SEV_ORDER(a.severity) - SEV_ORDER(b.severity) || a.id.localeCompare(b.id))) {
      L.push("", `- **${f.id} · ${f.severity} · ${f.lens}** \`${loc(f)}\` ${f.title}${f.source === "check" ? " _(static check)_" : ""}`);
      if (detail) {
        if (f.evidence) L.push(`  - Evidence: ${f.evidence}`);
        if (f.fix) L.push(`  - Fix: ${f.fix}`);
      }
      if (f.reason) L.push(`  - ${f.status === "rejected" ? "Rejected" : f.status === "wontfix" ? "Won't fix" : f.status === "resolved" ? "Resolved" : "Verified"}: ${f.reason}`);
    }
  };
  section("Confirmed", state.findings.filter((f) => f.status === "confirmed"), true);
  section("Unverified (verify before acting)", state.findings.filter((f) => f.status === "unverified"), true);
  section("Won't fix", state.findings.filter((f) => f.status === "wontfix"), false);
  section("Resolved", state.findings.filter((f) => f.status === "resolved"), false);
  section("Rejected (false positives)", state.findings.filter((f) => f.status === "rejected"), false);
  return L.join("\n") + "\n";
}
