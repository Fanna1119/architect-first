/**
 * Language adapter registry.
 *
 * Adapters come from three places, most specific first:
 *   project   <project>/.architect/languages/<id>/adapter.ts   (committed with the project)
 *   user      ~/.architect-first/languages/<id>/adapter.ts      ($ARCHITECT_FIRST_HOME overrides ~/.architect-first)
 *   built-in  <skill>/languages/<id>/adapter.ts                 (registered in BUILTIN below)
 * A project or user adapter with the id of a built-in one replaces it.
 *
 * Project and user adapters import helpers from the virtual module "architect-first" (./kit.ts:
 * blueprint helpers, adapter types, the built-in adapters to extend), so they never depend on
 * where the skill is installed.
 */
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { plugin } from "bun";
import type { Blueprint } from "../blueprint";
import type { LanguageAdapter } from "./types";
import * as kit from "./kit";
import { rust } from "../../../languages/rust/adapter";
import { typescript } from "../../../languages/typescript/adapter";

const BUILTIN: readonly LanguageAdapter[] = [typescript, rust];

/** The skill's own languages folder: <skill>/languages */
export const BUILTIN_DIR = join(import.meta.dir, "..", "..", "..", "languages");

export type AdapterScope = "project" | "user" | "built-in";

/** Every available adapter. Built-ins are always here; `loadAdapters` adds project and user ones. */
export const ADAPTERS: LanguageAdapter[] = [...BUILTIN];
const origin = new Map<string, { scope: AdapterScope; dir: string }>(BUILTIN.map((a) => [a.id, { scope: "built-in", dir: join(BUILTIN_DIR, a.id) }]));

/** ~/.architect-first (or $ARCHITECT_FIRST_HOME) */
export const userHome = () => process.env.ARCHITECT_FIRST_HOME || join(homedir(), ".architect-first");

/** Where adapters of a scope live */
export function languagesDir(scope: AdapterScope, root?: string): string {
  if (scope === "project") return join(root ?? process.cwd(), ".architect", "languages");
  if (scope === "user") return join(userHome(), "languages");
  return BUILTIN_DIR;
}

export const findAdapter = (id: string | undefined) => ADAPTERS.find((a) => a.id === id);

/** Where an adapter came from and the folder holding it (adapter.ts, example.json) */
export const adapterOrigin = (id: string) => origin.get(id);

/** The adapter's example blueprint (<dir>/example.json), or the TypeScript one when it has none */
export function exampleBlueprint(id: string): string {
  const own = origin.get(id) && join(origin.get(id)!.dir, "example.json");
  return own && existsSync(own) ? own : join(BUILTIN_DIR, "typescript", "example.json");
}

/** Adapters whose marker files (tsconfig.json, Cargo.toml…) exist in `root` */
export const detectAdapters = (root: string) => ADAPTERS.filter((a) => a.detect.some((f) => existsSync(join(root, f))));

export function adapterFor(bp: Blueprint): LanguageAdapter {
  const a = findAdapter(bp.config?.language);
  if (!a)
    throw new Error(
      `Unknown config.language "${bp.config?.language}". Available: ${ADAPTERS.map((x) => x.id).join(", ")}` +
        ` (project adapters: ${languagesDir("project")}/<id>/adapter.ts, user adapters: ${languagesDir("user")}/<id>/adapter.ts)`,
    );
  return a;
}

let kitInstalled = false;
/** Make `import … from "architect-first"` resolve inside project and user adapters (see ./kit.ts) */
function installKit() {
  if (kitInstalled) return;
  kitInstalled = true;
  plugin({
    name: "architect-first",
    setup(build) {
      build.module("architect-first", () => ({ exports: { ...kit }, loader: "object" }));
    },
  });
}

export type LoadProblem = { file: string; error: string };

/**
 * Load project and user adapters (project wins over user, both win over built-in).
 * Returns the files that failed to load; they are skipped.
 */
export async function loadAdapters(root?: string): Promise<LoadProblem[]> {
  const problems: LoadProblem[] = [];
  const found: { scope: AdapterScope; dir: string; id: string }[] = [];
  for (const scope of ["user", "project"] as const) {
    if (scope === "project" && !root) continue;
    const base = languagesDir(scope, root);
    if (!existsSync(base)) continue;
    for (const id of readdirSync(base).sort())
      if (existsSync(join(base, id, "adapter.ts"))) found.push({ scope, dir: join(base, id), id });
  }
  if (!found.length) return problems;
  installKit();
  for (const { scope, dir, id } of found) {
    const file = join(dir, "adapter.ts");
    try {
      const mod = await import(file);
      const adapter = (mod.default ?? Object.values(mod).find((v) => v && typeof v === "object" && "id" in (v as object))) as LanguageAdapter | undefined;
      if (!adapter || typeof adapter !== "object") throw new Error("no adapter exported (use `export default { … }`)");
      if (adapter.id !== id) throw new Error(`exports id "${adapter.id}" but lives in a folder named "${id}"`);
      const i = ADAPTERS.findIndex((a) => a.id === id);
      if (i >= 0) ADAPTERS[i] = adapter;
      else ADAPTERS.push(adapter);
      origin.set(id, { scope, dir });
    } catch (e) {
      problems.push({ file, error: (e as Error).message.split("\n")[0]! });
    }
  }
  return problems;
}

export type { LanguageAdapter, ModuleFileNames } from "./types";
