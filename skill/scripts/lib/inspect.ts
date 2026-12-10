import { dirname, join, relative, resolve, sep } from "node:path";
import { existsSync } from "node:fs";
import { type Blueprint, type Module, STUB_MARKER, apiOf, compositionPlan, kindOf, modulePath, normPkg, pascal, testGroups } from "./blueprint";
import { adapterFor } from "./languages";
import { moduleFiles } from "./project";
import { counts, loadReview } from "./review";
import { loadQa, qaCounts } from "./qa";

/** Source files of the project's language under `dir` (absolute paths) */
export async function listFiles(root: string, bp: Blueprint, dir: string): Promise<string[]> {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  const out: string[] = [];
  for await (const f of new Bun.Glob(adapterFor(bp).sourceGlob).scan({ cwd: abs, onlyFiles: true })) {
    if (f.includes("node_modules")) continue;
    out.push(join(abs, f));
  }
  return out.sort();
}

/** Glob matchers for entry points (adapter + config.entryPoints): files that belong to no module */
export function entryPointMatchers(bp: Blueprint): Bun.Glob[] {
  return [...(adapterFor(bp).entryPoints ?? []), ...(bp.config.entryPoints ?? [])].map((g) => new Bun.Glob(g));
}

export function isEntryPoint(root: string, bp: Blueprint, abs: string, matchers = entryPointMatchers(bp)): boolean {
  const inSrc = relative(resolve(root, bp.config.srcRoot), abs).split(sep).join("/");
  return matchers.some((g) => g.match(inSrc));
}

/** A module's source directory, plus its test directory when the language keeps tests apart */
export function moduleDirs(bp: Blueprint, m: Module): string[] {
  const dir = modulePath(bp, m);
  const test = adapterFor(bp).testDir?.(dir) ?? dir;
  return test === dir ? [dir] : [dir, test];
}

/** Resolves a file to the module owning it: the deepest module directory containing it */
export function ownerResolver(root: string, bp: Blueprint) {
  const dirs = [...bp.modules, ...(bp.externals ?? [])]
    .flatMap((m) => moduleDirs(bp, m).map((d) => ({ m, abs: resolve(root, d) })))
    .sort((a, b) => b.abs.length - a.abs.length);
  return (abs: string) => dirs.find((d) => abs === d.abs || abs.startsWith(d.abs + sep))?.m;
}

/** Source files owned by `m`: under its directory, not in a nested module, not an entry point */
export async function moduleOwnFiles(root: string, bp: Blueprint, m: Module): Promise<string[]> {
  const ownerOf = ownerResolver(root, bp);
  const matchers = entryPointMatchers(bp);
  const files = (await Promise.all(moduleDirs(bp, m).map((d) => listFiles(root, bp, d)))).flat();
  return files.filter(
    (file) => ownerOf(file)?.id === m.id && !isEntryPoint(root, bp, file, matchers),
  );
}

export type ModuleStats = {
  id: string;
  scaffolded: boolean;
  stubs: number;
  todos: number;
  functions: number;
  /** designed → scaffolded → in-progress → implemented (no stubs, tests still todo) → complete (no stubs, no todos) */
  state: "designed" | "scaffolded" | "in-progress" | "implemented" | "complete";
};

const count = (text: string, needle: string) => text.split(needle).length - 1;

export async function moduleStats(root: string, bp: Blueprint, m: Module): Promise<ModuleStats> {
  const lang = adapterFor(bp);
  const f = moduleFiles(bp, m);
  const contractAbs = join(root, f.contract);
  const generated = new Set([contractAbs, join(root, f.testing)]);
  const scaffolded = existsSync(contractAbs);
  let stubs = 0;
  let todos = 0;
  for (const file of await moduleOwnFiles(root, bp, m)) {
    const text = await Bun.file(file).text();
    if (!generated.has(file)) stubs += count(text, STUB_MARKER);
    if (lang.isTestFile(file)) todos += lang.countTodos(text);
  }
  const functions = kindOf(m) === "port" ? 0 : apiOf(bp, m).length;
  let state: ModuleStats["state"] = "designed";
  if (scaffolded) {
    if (stubs > 0) state = stubs >= functions ? "scaffolded" : "in-progress";
    else state = todos > 0 ? "implemented" : "complete";
  }
  return { id: m.id, scaffolded, stubs, todos, functions, state };
}

/** Generated (blueprint-owned) files of a module and whether they match a fresh render */
export async function generatedDrift(
  root: string,
  bp: Blueprint,
  m: Module,
): Promise<{ file: string; state: "missing" | "drift" | "ok" }[]> {
  const lang = adapterFor(bp);
  const f = moduleFiles(bp, m);
  const owned: [string, string | null][] = [
    [f.contract, lang.renderContract(bp, m)],
    [f.testing, lang.renderTesting(bp, m)],
  ];
  const out: { file: string; state: "missing" | "drift" | "ok" }[] = [];
  for (const [file, expected] of owned) {
    if (expected === null) continue;
    const p = join(root, file);
    if (!existsSync(p)) out.push({ file, state: "missing" });
    else out.push({ file, state: (await Bun.file(p).text()) === expected ? "ok" : "drift" });
  }
  return out;
}

export type ProjectFileState = { path: string; content: string; state: "missing" | "drift" | "ok" | "user-owned" };

/** Adapter-generated project-level files (e.g. a crate root) and their state on disk */
export async function projectFileStates(root: string, bp: Blueprint): Promise<ProjectFileState[]> {
  const out: ProjectFileState[] = [];
  for (const { path, content } of adapterFor(bp).projectFiles?.(bp) ?? []) {
    const f = Bun.file(join(root, path));
    if (!(await f.exists())) {
      out.push({ path, content, state: "missing" });
      continue;
    }
    const text = await f.text();
    const firstLine = (s: string) => s.split("\n", 1)[0];
    const state = text === content ? "ok" : firstLine(text) === firstLine(content) ? "drift" : "user-owned";
    out.push({ path, content, state });
  }
  return out;
}

/** Ambient side effects (hidden dependencies) outside the lowest layer and composition roots */
export async function sideEffectCheck(root: string, bp: Blueprint): Promise<{ file: string; module: string; hint: string; match: string }[]> {
  const lang = adapterFor(bp);
  const patterns = lang.sideEffectPatterns ?? [];
  const lowest = bp.config.layers[0];
  const found: { file: string; module: string; hint: string; match: string }[] = [];
  if (!patterns.length) return found;
  for (const m of bp.modules) {
    if (m.layer === lowest || kindOf(m) === "composition" || m.allowSideEffects) continue;
    const f = moduleFiles(bp, m);
    const generated = new Set([join(root, f.contract), join(root, f.testing)]);
    for (const file of await moduleOwnFiles(root, bp, m)) {
      if (generated.has(file) || lang.isTestFile(file)) continue;
      const text = stripComments(await Bun.file(file).text());
      for (const { pattern, hint } of patterns) {
        const hit = text.match(pattern);
        if (hit) found.push({ file: relative(root, file), module: m.id, hint, match: hit[0].trim() });
      }
    }
  }
  return found;
}

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** Subscribed event names that no implementation file of the module mentions (string literal or enum variant) */
export async function subscriptionCheck(root: string, bp: Blueprint): Promise<{ module: string; event: string; from: string }[]> {
  const lang = adapterFor(bp);
  const missing: { module: string; event: string; from: string }[] = [];
  for (const m of bp.modules) {
    if (!m.subscribes?.length) continue;
    const f = moduleFiles(bp, m);
    const generated = new Set([join(root, f.contract), join(root, f.testing)]);
    let code = "";
    for (const file of await moduleOwnFiles(root, bp, m))
      if (!generated.has(file) && !lang.isTestFile(file)) code += (await Bun.file(file).text()) + "\n";
    for (const s of m.subscribes) {
      const literal = [`"${s.event}"`, `'${s.event}'`, `\`${s.event}\``].some((q) => code.includes(q));
      const variant = new RegExp(`\\b${pascal(s.event.replace(/[^A-Za-z0-9]+/g, "-"))}\\b`).test(code);
      if (!literal && !variant) missing.push({ module: m.id, event: s.event, from: s.from });
    }
  }
  return missing;
}

export type FlowStats = { path: string; exists: boolean; flows: number; written: number; todos: number; insideModule: boolean };

/** The end-to-end flow test file: how many flows have a test, and how many are still pending */
export async function flowStats(root: string, bp: Blueprint): Promise<FlowStats | null> {
  if (!bp.flows?.length) return null;
  const lang = adapterFor(bp);
  const path = bp.config.flowTests ?? lang.flowTestFile;
  const abs = resolve(root, path);
  const insideModule = bp.modules.some((m) => abs.startsWith(resolve(root, modulePath(bp, m)) + sep));
  const f = Bun.file(abs);
  if (!(await f.exists())) return { path, exists: false, flows: bp.flows.length, written: 0, todos: 0, insideModule };
  const text = await f.text();
  return { path, exists: true, flows: bp.flows.length, written: bp.flows.filter((fl) => lang.hasFlowBlock(text, fl)).length, todos: lang.countTodos(text), insideModule };
}

export type Stage = { label: string; done: number; total: number; unit: string; weight: number };
export type Progress = { percent: number; stages: Stage[]; complete: number; modules: number; openFindings: number; openSevere: number; qaFailed: number; qaUntested: number };

/** How far the blueprint has made it into working code, counted from approvals, files, stubs and test todos */
export async function projectProgress(root: string, bp: Blueprint): Promise<Progress> {
  let approved = 0, scaffolded = 0, complete = 0, fnDone = 0, fnTotal = 0, testDone = 0, testTotal = 0;
  for (const m of bp.modules) {
    const s = await moduleStats(root, bp, m);
    if (m.status === "approved") approved++;
    if (s.scaffolded) scaffolded++;
    if (s.state === "complete") complete++;
    fnTotal += s.functions;
    if (s.scaffolded) fnDone += s.functions - Math.min(s.stubs, s.functions);
    if (kindOf(m) === "port" || kindOf(m) === "composition") continue;
    // one test per behaviour (at least one per function/subscription) and per invariant
    const tests = testGroups(bp, m).reduce((n, g) => n + Math.max(1, g.behaviors?.length ?? 0), 0) + (m.invariants?.length ?? 0);
    testTotal += tests;
    if (s.scaffolded && existsSync(join(root, moduleFiles(bp, m).test))) testDone += tests - Math.min(s.todos, tests);
  }
  const fl = await flowStats(root, bp);
  const review = counts(await loadReview(root));
  const qa = qaCounts(await loadQa(root));
  const modules = bp.modules.length;
  const stages: Stage[] = [
    { label: "contracts approved", done: approved, total: modules, unit: "modules", weight: 15 },
    { label: "skeleton generated", done: scaffolded, total: modules, unit: "modules", weight: 10 },
    { label: "functions implemented", done: fnDone, total: fnTotal, unit: "functions", weight: 40 },
    { label: "tests written", done: testDone, total: testTotal, unit: "tests", weight: 25 },
    { label: "integration (flows)", done: fl ? Math.max(0, fl.written - fl.todos) : 0, total: fl?.flows ?? 0, unit: "flows", weight: 10 },
    // review findings count once recorded: open ones (unverified or confirmed) hold progress back
    { label: "review findings closed", done: review.total - review.open, total: review.total, unit: "findings", weight: 10 },
    // only scenarios a person has to run; automated ones are covered by "tests written"
    { label: "human QA passed", done: qa.passed, total: qa.human, unit: "scenarios", weight: 10 },
  ].filter((s) => s.total > 0);
  const weight = stages.reduce((n, s) => n + s.weight, 0);
  const sum = stages.reduce((n, s) => n + (s.weight * s.done) / s.total, 0);
  // rounded down, so 100% only ever means nothing is left
  return { percent: weight ? Math.floor((100 * sum) / weight + 1e-9) : 0, stages, complete, modules, openFindings: review.open, openSevere: review.openSevere, qaFailed: qa.failed, qaUntested: qa.untested };
}

export const bar = (done: number, total: number, width = 20) => {
  const filled = total ? Math.floor((width * done) / total) : 0;
  return "█".repeat(filled) + "░".repeat(width - filled);
};

export type Violation = { file: string; spec: string; message: string };

export async function boundaryCheck(root: string, bp: Blueprint): Promise<{ violations: Violation[]; orphans: string[] }> {
  const ownerOf = ownerResolver(root, bp);
  // configured aliases, plus the import names of other subsystems (e.g. "@imaging/" → imaging's srcRoot)
  const aliases = Object.entries(bp.config.aliases ?? {});
  for (const x of bp.externals ?? []) if (x.importName && x.externalSrcRoot) aliases.push([`${x.importName}/`, x.externalSrcRoot]);
  const lang = adapterFor(bp);
  /** Default resolution: relative paths and configured alias prefixes */
  const resolveEs = (spec: string, file: string): string | null => {
    if (spec.startsWith(".")) return resolve(dirname(file), spec);
    for (const [prefix, to] of aliases) if (spec.startsWith(prefix)) return resolve(root, to, spec.slice(prefix.length));
    return null;
  };
  const violations: Violation[] = [];
  const orphans: string[] = [];
  const base = (name: string) => name.replace(/\.[^.]+$/, "");
  const projectOwned = new Set((lang.projectFiles?.(bp) ?? []).map((f) => resolve(root, f.path)));
  const contractBase = base(lang.fileNames.contract);
  const testingBase = base(lang.fileNames.testing);
  const entryPoints = entryPointMatchers(bp);
  const implBase = base(lang.fileNames.impl);
  // when the manifest is known, roots it doesn't declare are primitives/local names (or won't compile)
  // the subsystem's own libraries plus the workspace's shared ones
  const allLibs = [...(bp.libraries ?? []), ...(bp.sharedLibraries ?? [])];
  const hasLibs = !!bp.libraries || allLibs.length > 0;
  const declared = hasLibs ? ((await lang.declaredPackages?.(root)) ?? null) : null;
  const layerIdx = (m: Module) => bp.config.layers.indexOf(m.layer);

  const testRoot = lang.testDir?.(bp.config.srcRoot) ?? bp.config.srcRoot;
  const files = await listFiles(root, bp, bp.config.srcRoot);
  if (testRoot !== bp.config.srcRoot) {
    files.push(...(await listFiles(root, bp, testRoot)));
    projectOwned.add(resolve(root, bp.config.flowTests ?? lang.flowTestFile));
  }
  for (const file of files) {
    const entry = isEntryPoint(root, bp, file, entryPoints);
    const self = entry ? undefined : ownerOf(file);
    const relFile = relative(root, file);
    if (!self) {
      if (!projectOwned.has(file) && !entry) orphans.push(relFile);
      continue;
    }
    const text = await Bun.file(file).text();
    const isTest = lang.isTestFile(file);
    for (const spec of lang.extractImports(text)) {
      const target = lang.resolveImport ? lang.resolveImport(spec, file, root, bp) : resolveEs(spec, file);
      if (!target) {
        // third-party package: only modules that declare it may import it (tests are exempt)
        const pkg = hasLibs ? lang.packageOf(spec) : null;
        if (pkg && declared && !declared.has(normPkg(pkg))) continue;
        const provides = (lib: string) => (lang.providesImport ? lang.providesImport(lib, spec) : normPkg(lib) === normPkg(pkg!));
        if (pkg && !isTest && !(self.packages ?? []).some(provides))
          violations.push({
            file: relFile,
            spec,
            message: `[${self.id}] imports package "${pkg}" but does not list it in packages${
              allLibs.some((l) => provides(l.name)) ? "" : " (and it is not an approved library; research it first)"
            }`,
          });
        continue;
      }
      const other = ownerOf(target);
      if (!other || other.id === self.id) continue;
      // a composition root also receives services built by other subsystems (its external inputs)
      const receives = kindOf(self) === "composition" && other.external && compositionPlan(bp, self).slots.some((x) => x.external && x.module.id === other.id);
      if (!(self.dependsOn ?? []).includes(other.id) && !receives) {
        // Tests may use the public surface of any module in the same or a lower layer (e.g. a real
        // domain value to back a fake); production code only its declared dependencies.
        if (!isTest) {
          violations.push({ file: relFile, spec, message: `[${self.id}] imports [${other.id}] but does not declare it in dependsOn` });
          continue;
        }
        if (layerIdx(other) > layerIdx(self)) {
          violations.push({
            file: relFile,
            spec,
            message: `[${self.id}] test imports [${other.id}] from a higher layer (${other.layer}); tests may only use the same or lower layers`,
          });
          continue;
        }
      }
      const inner = relative(resolve(root, modulePath(bp, other)), target)
        .replace(/\.[A-Za-z0-9]+$/, "")
        .split(sep)
        .join("/");
      const fromTest = isTest || file === resolve(root, moduleFiles(bp, self).testing);
      if (inner === testingBase) {
        if (!fromTest)
          violations.push({ file: relFile, spec, message: `[${self.id}] imports [${other.id}]'s test doubles outside a test; fakes are for tests only` });
        continue;
      }
      const compositionFactory = kindOf(self) === "composition" && inner === implBase;
      if (!lang.publicEntrypoints.includes(inner) && !compositionFactory) {
        violations.push({ file: relFile, spec, message: `[${self.id}] reaches into [${other.id}] internals ("${inner}"); import from its index or contract` });
        continue;
      }
      // Dependency injection: services are received through deps, never imported at runtime.
      const runtime = lang.isRuntimeServiceImport ? lang.isRuntimeServiceImport(spec, other) : inner !== contractBase;
      if (kindOf(other) === "service" && kindOf(self) !== "composition" && !fromTest && runtime)
        violations.push({
          file: relFile,
          spec,
          message: `[${self.id}] imports service [${other.id}] directly; receive it via deps and import only types/errors from its contract`,
        });
    }
  }
  return { violations, orphans };
}
