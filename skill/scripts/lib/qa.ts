/**
 * `af qa`: the QA handoff. The deterministic half collects what the scenarios must be derived from:
 * requirements, flows (and whether their end-to-end test exists), every behavior and invariant
 * (and whether its test is written or still a todo), review findings, and the environment surface
 * (env variables, ports and their implementations, libraries). Scenarios are stored in
 * .architect/qa.json, each traced to its sources, with an honest automation status.
 *
 * A scenario is a thing to test, never a claim that it was tested: results are recorded only
 * when the person who ran it reports them.
 */
import { join, relative } from "node:path";
import { mkdirSync } from "node:fs";
import { ARCH_DIR, type Blueprint, type Flow, kindOf, testGroups } from "./blueprint";
import { adapterFor } from "./languages";
import { flowStats, listFiles } from "./inspect";
import { moduleFiles } from "./project";
import { type ReviewState, loadReview } from "./review";

export const QA_TYPES = ["functional", "edge", "security", "ux", "integration", "environment"] as const;
export type QaType = (typeof QA_TYPES)[number];
export const QA_PRIORITIES = ["critical", "high", "medium", "low"] as const;
export type QaPriority = (typeof QA_PRIORITIES)[number];

export type Scenario = {
  id: string;
  type: QaType;
  priority: QaPriority;
  scenario: string;
  steps: string[];
  expected: string;
  /** what it was derived from: flow:<id>, <module>, <module>.<fn>, R-001, D-001, req:<text> */
  sources: string[];
  /** automated = an existing test covers it fully; partial = some of it; manual = needs a human */
  automation: "automated" | "partial" | "manual";
  /** the test that covers it (file or file:name), for automated/partial */
  coveredBy?: string;
  /** recorded only when the person who ran it reports the outcome */
  result?: { status: "pass" | "fail"; date: string; note?: string };
  created: string;
};
export type QaState = { scenarios: Scenario[] };

const QA_FILE = "qa.json";

export async function loadQa(root: string): Promise<QaState | null> {
  const f = Bun.file(join(root, ARCH_DIR, QA_FILE));
  return (await f.exists()) ? ((await f.json()) as QaState) : null;
}

export async function saveQa(root: string, s: QaState): Promise<void> {
  mkdirSync(join(root, ARCH_DIR), { recursive: true });
  await Bun.write(join(root, ARCH_DIR, QA_FILE), JSON.stringify(s, null, 2) + "\n");
}

export const nextQaId = (s: QaState) => `Q-${String(Math.max(0, ...s.scenarios.map((x) => Number(x.id.slice(2)) || 0)) + 1).padStart(3, "0")}`;

export type QaCounts = { total: number; automated: number; human: number; passed: number; failed: number; untested: number; failedSevere: number };
export function qaCounts(s: QaState | null): QaCounts {
  const all = s?.scenarios ?? [];
  const human = all.filter((x) => x.automation !== "automated");
  return {
    total: all.length,
    automated: all.length - human.length,
    human: human.length,
    passed: human.filter((x) => x.result?.status === "pass").length,
    failed: human.filter((x) => x.result?.status === "fail").length,
    untested: human.filter((x) => !x.result).length,
    failedSevere: human.filter((x) => x.result?.status === "fail" && (x.priority === "critical" || x.priority === "high")).length,
  };
}

/** Checks a source reference against the blueprint and review; returns an error message or null */
export function checkSource(src: string, bp: Blueprint, review: ReviewState | null): string | null {
  if (/^req:.+/.test(src)) return null;
  if (/^D-\d+$/.test(src)) return null;
  if (/^R-\d+$/.test(src)) return review?.findings.some((f) => f.id === src) ? null : `no review finding ${src}`;
  if (src.startsWith("flow:")) return (bp.flows ?? []).some((f) => f.id === src.slice(5)) ? null : `no flow "${src.slice(5)}"`;
  const [mid, fn] = src.split(".");
  const m = bp.modules.find((x) => x.id === mid);
  if (!m) return `unknown source "${src}" (use flow:<id>, <module>, <module>.<fn>, R-001, D-001 or req:<text>)`;
  if (fn && !testGroups(bp, m).some((g) => g.name === fn)) return `[${mid}] has no function or subscription "${fn}"`;
  return null;
}

/**
 * An "automated" claim must point at a real test: when the cited file is a source module's test file
 * and every case for that source is still a todo, the claim is false. Returns an error message or null.
 */
export async function checkCoverage(root: string, bp: Blueprint, sources: string[], file: string, name?: string): Promise<string | null> {
  const lang = adapterFor(bp);
  const text = await Bun.file(join(root, file)).text();
  if (name) {
    // a named test must exist in the file and must not be a todo
    if (!text.includes(name)) return `${file} has no test named "${name}"`;
    for (const m of bp.modules.filter((x) => moduleFiles(bp, x).test === file))
      for (const g of [...testGroups(bp, m), null])
        if (lang.pendingCases?.(text, m, g, [name]).length) return `${file}: "${name}" is still a todo, so nothing is automated yet. Record it as needing a human, or write the test first.`;
    return null;
  }
  if (!lang.pendingCases) return null;
  for (const src of sources) {
    const [mid, fn] = src.split(".");
    const m = bp.modules.find((x) => x.id === mid);
    if (!m || moduleFiles(bp, m).test !== file) continue;
    const groups = testGroups(bp, m).filter((g) => !fn || g.name === fn);
    const cases = groups.flatMap((g) => (g.behaviors?.length ? g.behaviors : [g.doc?.trim() || "behaves as specified in the contract"]));
    const pending = groups.flatMap((g) => lang.pendingCases!(text, m, g, g.behaviors?.length ? g.behaviors : [g.doc?.trim() || "behaves as specified in the contract"]));
    if (cases.length && pending.length === cases.length) return `${file}: every test for ${src} is still a todo, so nothing is automated yet. Record it as needing a human, or write the test first.`;
  }
  return null;
}

// ── The brief: what scenarios must be derived from ────────────────────────

const ENV_VARS = [
  /\bprocess\.env\.([A-Z][A-Z0-9_]*)/g,
  /\bprocess\.env\[["']([A-Z][A-Z0-9_]*)["']\]/g,
  /\bimport\.meta\.env\.([A-Z][A-Z0-9_]*)/g,
  /\bBun\.env\.([A-Z][A-Z0-9_]*)/g,
  /\benv::var(?:_os)?\(\s*"([A-Z][A-Z0-9_]*)"/g,
  /\bos\.(?:environ\[|getenv\()\s*["']([A-Z][A-Z0-9_]*)["']/g,
];

type ModuleCoverage = { id: string; layer: string; behaviors: number; pending: { fn: string; case: string }[]; invariants: { text: string; pending: boolean }[]; known: boolean };
type FlowCoverage = { flow: Flow; test: "written" | "pending" | "missing" };

export async function qaContext(root: string, bp: Blueprint) {
  const lang = adapterFor(bp);
  // requirements: scope and key flows, as written
  const req = Bun.file(join(root, ARCH_DIR, "requirements.md"));
  const reqText = (await req.exists()) ? (await req.text()).replace(/<!--[\s\S]*?-->/g, "") : "";
  const section = (name: RegExp) => {
    const parts = reqText.split(/^## /m);
    const hit = parts.find((p) => name.test(p.split("\n")[0]!));
    return hit ? hit.split("\n").slice(1).map((l) => l.trim()).filter((l) => /^([-*]|\d+\.)\s+/.test(l)) : [];
  };

  // flows and their end-to-end test
  const flows: FlowCoverage[] = [];
  const fl = await flowStats(root, bp);
  if (fl) {
    const f = Bun.file(join(root, fl.path));
    const text = (await f.exists()) ? await f.text() : "";
    for (const flow of bp.flows ?? [])
      flows.push({ flow, test: !lang.hasFlowBlock(text, flow) ? "missing" : text.includes(lang.renderFlowBlock(bp, flow).trim()) ? "pending" : "written" });
  }

  // behaviors and invariants: written test or still a todo
  const modules: ModuleCoverage[] = [];
  for (const m of bp.modules) {
    if (kindOf(m) === "port" || kindOf(m) === "composition") continue;
    const tf = Bun.file(join(root, moduleFiles(bp, m).test));
    const text = (await tf.exists()) ? await tf.text() : "";
    const known = !!lang.pendingCases && !!text;
    const cov: ModuleCoverage = { id: m.id, layer: m.layer, behaviors: 0, pending: [], invariants: [], known };
    for (const g of testGroups(bp, m)) {
      const cases = g.behaviors?.length ? g.behaviors : [g.doc?.trim() || "behaves as specified in the contract"];
      cov.behaviors += cases.length;
      const pending = !text ? cases : (lang.pendingCases?.(text, m, g, cases) ?? []);
      for (const c of pending) cov.pending.push({ fn: g.name, case: c });
    }
    const invPending = new Set(m.invariants?.length ? (!text ? m.invariants : (lang.pendingCases?.(text, m, null, m.invariants) ?? [])) : []);
    cov.invariants = (m.invariants ?? []).map((i) => ({ text: i, pending: invPending.has(i) }));
    modules.push(cov);
  }

  // environment surface: env variables in code, ports and what implements them, libraries
  const env = new Map<string, Set<string>>();
  for (const file of await listFiles(root, bp, bp.config.srcRoot)) {
    if (lang.isTestFile(file)) continue;
    const text = await Bun.file(file).text();
    for (const r of ENV_VARS) for (const x of text.matchAll(r)) (env.get(x[1]!) ?? env.set(x[1]!, new Set()).get(x[1]!)!).add(relative(root, file));
  }
  const ports = bp.modules
    .filter((m) => kindOf(m) === "port")
    .map((p) => ({ id: p.id, implementedBy: bp.modules.filter((m) => m.implements === p.id).map((m) => m.id) }));

  const review = await loadReview(root);
  return {
    project: bp.project.name,
    scope: section(/^scope/i),
    keyFlows: section(/flows/i),
    constraints: section(/^constraints/i),
    flows,
    modules,
    env: [...env].map(([name, files]) => ({ name, files: [...files].sort() })).sort((a, b) => a.name.localeCompare(b.name)),
    ports,
    libraries: (bp.libraries ?? []).map((l) => `${l.name}: ${l.purpose}`),
    findings: (review?.findings ?? []).filter((f) => f.status !== "rejected"),
    hasPendingCases: !!lang.pendingCases,
  };
}

export function formatQaBrief(c: Awaited<ReturnType<typeof qaContext>>, state: QaState | null): string {
  const L: string[] = [`QA handoff sources for ${c.project}`];
  const list = (title: string, items: string[], empty = "none") => L.push("", title, ...(items.length ? items.map((i) => `  ${i}`) : [`  ${empty}`]));
  list("Requirements, scope (.architect/requirements.md):", c.scope, "none written");
  list("Requirements, key flows:", c.keyFlows, "none written");
  list("Requirements, constraints (platforms, browsers, performance, data):", c.constraints, "none written");
  list(
    "Flows and their end-to-end test:",
    c.flows.map((f) => `flow:${f.flow.id}  ${f.flow.title}  [${f.test === "written" ? "automated: e2e test written" : f.test === "pending" ? "e2e test still a todo" : "no e2e test"}]`),
  );
  L.push("", `Behaviors and invariants (automated = a real test replaced the todo${c.hasPendingCases ? "" : "; this adapter can't tell per case"}):`);
  for (const m of c.modules) {
    const done = m.behaviors - m.pending.length;
    L.push(`  ${m.id} (${m.layer}): ${done}/${m.behaviors} behaviors automated${m.invariants.length ? `, ${m.invariants.filter((i) => !i.pending).length}/${m.invariants.length} invariants` : ""}`);
    for (const p of m.pending.slice(0, 8)) L.push(`    pending ${m.id}.${p.fn}: ${p.case}`);
    if (m.pending.length > 8) L.push(`    … ${m.pending.length - 8} more pending`);
    for (const i of m.invariants.filter((x) => x.pending)) L.push(`    pending invariant: ${i.text}`);
  }
  list(
    "Review findings (confirmed, unverified, won't fix: known risks to check; resolved: regression checks):",
    c.findings.map((f) => `${f.id} [${f.status}/${f.severity}/${f.lens}] ${f.file}${f.line ? `:${f.line}` : ""}: ${f.title}`),
  );
  list("Environment variables read by the code:", c.env.map((e) => `${e.name}  (${e.files.slice(0, 3).join(", ")}${e.files.length > 3 ? ", …" : ""})`));
  list("Ports and their implementations (real systems need real-environment checks):", c.ports.map((p) => `${p.id} ← ${p.implementedBy.join(", ") || "no implementation"}`));
  list("Libraries:", c.libraries);
  const n = qaCounts(state);
  L.push("", state ? `Scenarios so far: ${n.total} (${n.automated} automated, ${n.human} for a human: ${n.passed} passed, ${n.failed} failed, ${n.untested} untested)` : "Scenarios so far: none");
  L.push("", "Next: derive scenarios from these sources with `af qa add` (every scenario cites its source), then `af qa report`.");
  return L.join("\n");
}

// ── The handoff report ─────────────────────────────────────────────────────

const TYPE_TITLE: Record<QaType, string> = {
  functional: "Core functionality",
  edge: "Edge cases",
  security: "Security",
  ux: "Visual and usability",
  integration: "Integration",
  environment: "Environment-specific",
};
const prio = (p: QaPriority) => QA_PRIORITIES.indexOf(p);

export function formatQaReport(s: QaState, project: string, verifyNote: string): string {
  const c = qaCounts(s);
  const L: string[] = [`# QA handoff: ${project}`, ""];
  L.push(`Generated ${new Date().toISOString().slice(0, 10)}. **These are scenarios to test, not results.** Nothing below has been tested by a person unless it shows a recorded result.`);
  L.push("", `${c.human} scenario(s) need a human (${c.passed} passed, ${c.failed} failed, ${c.untested} untested) · ${c.automated} covered by automated tests · ${verifyNote}`);
  const human = s.scenarios.filter((x) => x.automation !== "automated");
  let n = 0;
  if (human.length) L.push("", "## Needs a human");
  for (const t of QA_TYPES) {
    const xs = human.filter((x) => x.type === t).sort((a, b) => prio(a.priority) - prio(b.priority) || a.id.localeCompare(b.id));
    if (!xs.length) continue;
    L.push("", `### ${++n}. ${TYPE_TITLE[t]}`);
    for (const x of xs) {
      const box = x.result?.status === "pass" ? "[x]" : "[ ]";
      L.push("", `- ${box} **${x.id} · ${x.priority}** ${x.scenario}`);
      x.steps.forEach((st, i) => L.push(`  ${i + 1}. ${st}`));
      L.push(`  - Expected: ${x.expected}`);
      L.push(`  - Source: ${x.sources.join(", ")}`);
      if (x.automation === "partial") L.push(`  - Automated in part: ${x.coveredBy}`);
      if (x.result) L.push(`  - Result (${x.result.date}): ${x.result.status === "pass" ? "passed" : "**FAILED**"}${x.result.note ? `, ${x.result.note}` : ""}`);
    }
  }
  const auto = s.scenarios.filter((x) => x.automation === "automated");
  if (auto.length) {
    L.push("", "## Covered by automated tests", "", "Run by `af verify --run`; spot-check if you like.", "");
    for (const x of auto.sort((a, b) => prio(a.priority) - prio(b.priority))) L.push(`- ${x.id} · ${x.priority} · ${x.scenario}: ${x.coveredBy}`);
  }
  return L.join("\n") + "\n";
}
