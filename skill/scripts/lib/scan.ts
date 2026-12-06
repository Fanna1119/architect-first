/**
 * `af scan`: deterministic facts about an existing codebase, as input for a refactor plan.
 * Works without a blueprint. Groups files by their top-level entries under srcRoot
 * (src/api/… and src/api.ts are both "api"): those are the candidate modules.
 */
import { dirname, relative, resolve, sep } from "node:path";
import { existsSync } from "node:fs";
import { type Blueprint, normPkg } from "./blueprint";
import type { LanguageAdapter } from "./languages";

export type Duplicate = { lines: number; a: string; b: string };
export type ScanReport = {
  language: string;
  srcRoot: string;
  files: number;
  testFiles: number;
  lines: number;
  /** minimum size of a reported duplicate block, in significant lines */
  window: number;
  /** files above this many lines are listed as large */
  largeFile: number;
  groups: { name: string; files: number; lines: number; uses: string[]; usedBy: string[] }[];
  cycles: string[][];
  packages: { name: string; files: number }[];
  /** null when there is no manifest (package.json, Cargo.toml) */
  neverImported: string[] | null;
  undeclared: string[];
  largeFiles: { file: string; lines: number }[];
  duplicates: Duplicate[];
  hiddenDeps: { group: string; hint: string; count: number }[];
  genericCode: string[];
};

export type ScanOptions = { depth?: number; largeFile?: number; window?: number };

const GENERIC =
  /(^|[-_.])(utils?|helpers?|common|misc|dates?|time|format(ters?)?|valid\w*|schemas?|uuid|retry|debounce|throttle|clone|deep\w*|csv|ya?ml|parsers?|http|fetch|logger|cache|queue|emitter|slug\w*|crypto|hash\w*|env)([-_.]|$)/i;

export async function scanProject(root: string, lang: LanguageAdapter, srcRoot: string, opts: ScanOptions = {}): Promise<ScanReport> {
  const depth = opts.depth ?? 1;
  const W = opts.window ?? 8;
  const srcAbs = resolve(root, srcRoot);
  // a blueprint-shaped context for adapter hooks that read config (Rust import resolution)
  const bp = { config: { ...lang.defaults, language: lang.id, srcRoot, layers: [] }, modules: [], project: { name: "scan" } } as unknown as Blueprint;

  const files: string[] = [];
  if (existsSync(srcAbs))
    for await (const f of new Bun.Glob(lang.sourceGlob).scan({ cwd: srcAbs, onlyFiles: true }))
      if (!f.includes("node_modules") && !f.split("/").includes("target")) files.push(resolve(srcAbs, f));
  files.sort();

  const groupOf = (abs: string): string | null => {
    const segs = relative(srcAbs, abs).split(sep);
    if (segs[0] === ".." || !segs[0]) return null;
    const g = segs.slice(0, depth);
    g[g.length - 1] = g[g.length - 1]!.replace(/\.[^.]+$/, "");
    return g.join("/");
  };
  const resolveSpec = (spec: string, file: string) =>
    lang.resolveImport ? lang.resolveImport(spec, file, root, bp) : spec.startsWith(".") ? resolve(dirname(file), spec) : null;

  const groups = new Map<string, { files: number; lines: number; uses: Set<string>; usedBy: Set<string> }>();
  const group = (g: string) => groups.get(g) ?? groups.set(g, { files: 0, lines: 0, uses: new Set(), usedBy: new Set() }).get(g)!;
  const pkgFiles = new Map<string, Set<string>>();
  const texts = new Map<string, string>();
  const report: Omit<ScanReport, "groups" | "cycles" | "packages" | "neverImported" | "undeclared" | "duplicates"> = {
    language: lang.id,
    srcRoot,
    files: files.length,
    testFiles: 0,
    lines: 0,
    window: W,
    largeFile: opts.largeFile ?? 300,
    largeFiles: [],
    hiddenDeps: [],
    genericCode: [],
  };
  const hidden = new Map<string, number>();

  for (const file of files) {
    const text = await Bun.file(file).text();
    const rel = relative(root, file);
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    const isTest = lang.isTestFile(file);
    const self = groupOf(file)!;
    const g = group(self);
    g.files++;
    g.lines += lines;
    report.lines += lines;
    if (isTest) report.testFiles++;
    for (const spec of lang.extractImports(text)) {
      const target = resolveSpec(spec, file);
      if (target) {
        const other = groupOf(target);
        if (other && other !== self) {
          g.uses.add(other);
          group(other).usedBy.add(self);
        }
        continue;
      }
      const pkg = lang.packageOf(spec);
      // imports inside template strings (code generators) aren't real: skip what can't be a package name
      if (pkg && /^[@\w][\w.~\-/:]*$/.test(pkg)) (pkgFiles.get(pkg) ?? pkgFiles.set(pkg, new Set()).get(pkg)!).add(rel);
    }
    if (isTest) continue;
    texts.set(rel, text);
    if (lines > report.largeFile) report.largeFiles.push({ file: rel, lines });
    if (GENERIC.test(rel.split("/").pop()!.replace(/\.[^.]+$/, ""))) report.genericCode.push(rel);
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const { pattern, hint } of lang.sideEffectPatterns ?? []) {
      const n = code.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g"))?.length ?? 0;
      if (n) hidden.set(`${self}\0${hint}`, (hidden.get(`${self}\0${hint}`) ?? 0) + n);
    }
  }
  report.largeFiles.sort((a, b) => b.lines - a.lines);
  report.hiddenDeps = [...hidden].map(([k, count]) => ({ group: k.split("\0")[0]!, hint: k.split("\0")[1]!, count }));

  const declared = (await lang.declaredPackages?.(root)) ?? null;
  const imported = new Set([...pkgFiles.keys()].map(normPkg));
  const names = [...groups.keys()].sort();
  return {
    ...report,
    groups: names.map((name) => {
      const g = groups.get(name)!;
      return { name, files: g.files, lines: g.lines, uses: [...g.uses].sort(), usedBy: [...g.usedBy].sort() };
    }),
    cycles: cyclesOf(new Map(names.map((n) => [n, [...groups.get(n)!.uses]]))),
    packages: [...pkgFiles].map(([name, f]) => ({ name, files: f.size })).sort((a, b) => a.files - b.files || a.name.localeCompare(b.name)),
    neverImported: declared ? [...declared].filter((d) => !imported.has(d)).sort() : null,
    undeclared: declared ? [...pkgFiles.keys()].filter((p) => !declared.has(normPkg(p))).sort() : [],
    duplicates: findDuplicates(texts, W),
  };
}

/** Strongly connected components with more than one member (Tarjan) */
function cyclesOf(graph: Map<string, string[]>): string[][] {
  let i = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out: string[][] = [];
  const visit = (v: string) => {
    index.set(v, i);
    low.set(v, i++);
    stack.push(v);
    on.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        on.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) out.push(scc.sort());
    }
  };
  for (const v of graph.keys()) if (!index.has(v)) visit(v);
  return out;
}

/** Blocks of at least `W` identical significant lines (blank lines, brackets, imports and comments ignored) */
export function findDuplicates(texts: Map<string, string>, W: number): Duplicate[] {
  const insignificant = /^([\s{}()[\];,]*|(import|use|from|export \{)\b.*|\/\/.*|#.*|\*.*|\/\*.*)$/;
  const norm = new Map<string, { line: number; text: string }[]>();
  for (const [file, text] of texts)
    norm.set(file, text.split("\n").flatMap((l, n) => (insignificant.test(l.trim()) ? [] : [{ line: n + 1, text: l.trim() }])));
  const windows = new Map<string, { file: string; i: number }[]>();
  for (const [file, ls] of norm)
    for (let i = 0; i + W <= ls.length; i++) {
      const key = ls.slice(i, i + W).map((x) => x.text).join("\n");
      (windows.get(key) ?? windows.set(key, []).get(key)!).push({ file, i });
    }
  // pairs of locations, keyed by (fileA, fileB, offset), so consecutive windows merge into one block
  const runs = new Map<string, number[]>();
  for (const locs of windows.values()) {
    if (locs.length < 2 || locs.length > 20) continue;
    for (let x = 0; x < locs.length; x++)
      for (let y = x + 1; y < locs.length; y++) {
        const [a, b] = [locs[x]!, locs[y]!];
        if (a.file === b.file && Math.abs(a.i - b.i) < W) continue;
        const key = `${a.file}\0${b.file}\0${b.i - a.i}`;
        (runs.get(key) ?? runs.set(key, []).get(key)!).push(a.i);
      }
  }
  const out: Duplicate[] = [];
  for (const [key, starts] of runs) {
    const [fa, fb, off] = key.split("\0") as [string, string, string];
    const A = norm.get(fa)!;
    const B = norm.get(fb)!;
    starts.sort((p, q) => p - q);
    for (let s = 0; s < starts.length; ) {
      let e = s;
      while (e + 1 < starts.length && starts[e + 1] === starts[e]! + 1) e++;
      const i0 = starts[s]!;
      const i1 = starts[e]! + W - 1;
      const j0 = i0 + Number(off);
      const j1 = i1 + Number(off);
      out.push({ lines: i1 - i0 + 1, a: `${fa}:${A[i0]!.line}-${A[i1]!.line}`, b: `${fb}:${B[j0]!.line}-${B[j1]!.line}` });
      s = e + 1;
    }
  }
  return out.sort((p, q) => q.lines - p.lines);
}

export function formatScan(r: ScanReport, limit = 10): string {
  const L: string[] = [];
  const more = (n: number) => (n > limit ? [`  … ${n - limit} more`] : []);
  L.push(`Scan of ${r.srcRoot}/ (${r.language}): ${r.files} files (${r.testFiles} tests), ${r.lines} lines`);
  L.push("", `Top-level parts (candidate modules), by size:`);
  const w = Math.max(6, ...r.groups.map((g) => g.name.length)) + 2;
  for (const g of [...r.groups].sort((a, b) => b.lines - a.lines))
    L.push(`  ${g.name.padEnd(w)}${String(g.lines).padStart(6)} lines ${String(g.files).padStart(4)} files   uses: ${g.uses.join(", ") || "—"}   used by: ${g.usedBy.join(", ") || "—"}`);
  L.push("", "Import cycles between parts:", ...(r.cycles.length ? r.cycles.map((c) => `  ${c.join(" ↔ ")}`) : ["  none"]));
  L.push("", "Packages:");
  if (r.neverImported === null) L.push("  no manifest found (package.json / Cargo.toml): unused dependencies not checked");
  else L.push(`  declared but never imported: ${r.neverImported.join(", ") || "none"}${r.neverImported.length ? "  (some may be tools: CLIs, type packages, build plugins)" : ""}`);
  if (r.undeclared.length) L.push(`  imported but not declared: ${r.undeclared.join(", ")}  (path aliases show up here too)`);
  const few = r.packages.filter((p) => p.files <= 2);
  L.push(`  imported by 1–2 files: ${few.map((p) => `${p.name} (${p.files})`).join(", ") || "none"}`);
  L.push(`  all imported: ${r.packages.length} (${[...r.packages].sort((a, b) => b.files - a.files).map((p) => `${p.name} ${p.files}`).join(", ") || "none"})`);
  L.push("", `Duplicated blocks (≥ ${r.window} identical lines, ignoring blank lines, brackets, imports and comments):`);
  L.push(...(r.duplicates.length ? r.duplicates.slice(0, limit).map((d) => `  ${String(d.lines).padStart(3)} lines  ${d.a}  ≡  ${d.b}`) : ["  none"]), ...more(r.duplicates.length));
  L.push("", `Large files (> ${r.largeFile} lines):`);
  L.push(...(r.largeFiles.length ? r.largeFiles.slice(0, limit).map((f) => `  ${String(f.lines).padStart(5)}  ${f.file}`) : ["  none"]), ...more(r.largeFiles.length));
  L.push("", "Hidden dependencies (ambient clock, env, randomness, network, storage):");
  L.push(...(r.hiddenDeps.length ? r.hiddenDeps.map((h) => `  ${h.group}: ${h.count}× → ${h.hint}`) : ["  none"]));
  L.push("", "Names that suggest generic code (check whether a library already does it):");
  L.push(...(r.genericCode.length ? r.genericCode.slice(0, limit).map((f) => `  ${f}`) : ["  none"]), ...more(r.genericCode.length));
  return L.join("\n");
}
