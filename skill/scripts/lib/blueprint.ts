import { dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";

export type ApiFn = {
  name: string;
  /** Function type, e.g. "(input: AddTaskInput) => Promise<Task>" */
  signature: string;
  doc?: string;
  /** Observable behaviors; each becomes a test.todo */
  behaviors?: string[];
  throws?: string[];
};
export type TypeDef = { name: string; definition: string; doc?: string };
export type ErrorDef = { name: string; doc?: string };
export type EventDef = { name: string; payload: string; doc?: string };
/** An event this module listens to, emitted by module `from` */
export type Subscription = { event: string; from: string; doc?: string };
/** An end-to-end user flow (from requirements.md → Actors and key flows); becomes one end-to-end test */
export type Flow = { id: string; title: string; steps: string[]; modules: string[] };

/** Warnings a module may acknowledge with a reason, e.g. { "api-size": "one cohesive editor surface" } */
export const ACKNOWLEDGEABLE = ["api-size"] as const;

export type ModuleKind = "service" | "library" | "port" | "composition";
export const MODULE_KINDS: readonly ModuleKind[] = ["service", "library", "port", "composition"];

export type Module = {
  id: string;
  layer: string;
  /**
   * service      factory create<X>(deps) returning <X>Api; dependencies are injected (default)
   * library      pure exported functions/types; imported directly, never injected
   * port         interface only (<X>Api), no implementation; implemented by services via `implements`
   * composition  composition root: generated wiring that instantiates services and binds ports
   */
  kind?: ModuleKind;
  /** service only: id of the port this module implements (its API is the port's API) */
  implements?: string;
  /**
   * service only, interface segregation: the members actually used per injected dependency,
   * e.g. { "events": ["emit"] } → deps.events: Pick<EventsApi, "emit">
   */
  uses?: Record<string, string[]>;
  /** composition only: port id → id of the module implementing it */
  bindings?: Record<string, string>;
  /** Exempt from the side-effect (hidden dependency) check, e.g. an adapter wrapping fetch */
  allowSideEffects?: boolean;
  path?: string;
  status?: "draft" | "approved";
  responsibility: string;
  dependsOn?: string[];
  types?: TypeDef[];
  errors?: ErrorDef[];
  api?: ApiFn[];
  events?: EventDef[];
  /** Events from other modules this module listens to (validated; each gets a test todo) */
  subscribes?: Subscription[];
  invariants?: string[];
  openQuestions?: string[];
  notes?: string;
  /** Third-party packages this module may import (must be declared in blueprint.libraries) */
  packages?: string[];
  /** Acknowledged warnings, id → reason (see ACKNOWLEDGEABLE) */
  acknowledge?: Record<string, string>;
  /** Set by `af approve`: date and hash of the contract as approved */
  approvedAt?: string;
  approvedHash?: string;
  /** Runtime only, never saved: the workspace subsystem this module was loaded from (see Blueprint.externals) */
  external?: string;
  /** Runtime only, external modules: the provider subsystem's srcRoot (repository-relative) */
  externalSrcRoot?: string;
  /**
   * Runtime only, external modules: the name the consumer's code imports the provider by, as the
   * language's own tooling names it (a tsconfig path alias such as "@imaging", a Rust crate name)
   */
  importName?: string;
};

/** An approved third-party package, with the evidence it was chosen on (`af libs add` fills this in) */
export type Library = {
  name: string;
  /** Why it's used: the capability it provides */
  purpose: string;
  version?: string;
  repository?: string;
  stars?: number;
  /** ISO date of the latest release */
  lastRelease?: string;
  license?: string;
  /** OpenSSF Scorecard (0–10) of the source repository */
  scorecard?: number;
  /** Recorded by older versions (npm/crates download counts); no longer collected */
  downloads?: number;
  /** ISO date the evidence was collected */
  checked?: string;
  notes?: string;
};

/** Thresholds `af libs` uses to judge a package */
export type LibraryPolicy = {
  minStars?: number;
  /** Warn when the latest release is older than this */
  maxMonthsSinceRelease?: number;
  /** SPDX ids considered acceptable */
  licenses?: string[];
};

export const DEFAULT_LIBRARY_POLICY: Required<LibraryPolicy> = {
  minStars: 500,
  maxMonthsSinceRelease: 12,
  licenses: ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "MPL-2.0", "Unlicense", "Zlib", "MIT OR Apache-2.0", "Apache-2.0 OR MIT"],
};

export type Config = {
  /** Language adapter id (`af languages`; built-ins in skill/languages/, others in .architect/languages/ or ~/.architect-first/languages/). e.g. "typescript" */
  language: string;
  srcRoot: string;
  /** Test runner the adapter targets. TypeScript adapter: "bun" | "vitest" | "jest" */
  testFramework?: string;
  /** TypeScript adapter: extension on relative imports: "" (bundler) | ".js" (Node ESM) | ".ts" */
  importExtension?: string;
  /** Module directory naming: "kebab" = module id as-is (default), "snake" = todo-list → todo_list (Rust) */
  moduleDirCase?: "kebab" | "snake";
  /** Free-form adapter/framework-specific options */
  options?: Record<string, unknown>;
  layers: string[];
  allowSameLayerDeps?: boolean;
  /** Import alias prefixes, e.g. { "@/": "src/" } */
  aliases?: Record<string, string>;
  commands?: { typecheck?: string; test?: string; lint?: string };
  libraryPolicy?: LibraryPolicy;
  /** Warn when a module's API has more functions than this (default 8) */
  maxApiFunctions?: number;
  /** Project-relative file for the end-to-end flow tests (default: the adapter's, e.g. tests/flows.rs) */
  flowTests?: string;
  /** srcRoot-relative globs of app-edge files that belong to no module (merged with the adapter's entryPoints) */
  entryPoints?: string[];
};

export type Blueprint = {
  /** Path of the JSON Schema, for editors ("./blueprint.schema.json") */
  $schema?: string;
  version: 1;
  project: { name: string; summary?: string };
  config: Config;
  modules: Module[];
  /**
   * Approved third-party packages. When present (even empty), modules may import only
   * the packages they list in `packages`, and `af verify` enforces it.
   */
  libraries?: Library[];
  /** End-to-end flows; `af scaffold` generates one pending end-to-end test per flow */
  flows?: Flow[];
  /** Workspace subsystem: the modules other subsystems may depend on (as "<subsystem>:<module>") */
  exports?: string[];
  /** Workspace subsystem: the contract hash of each external module as of the last approve or `af sync` */
  imports?: Record<string, { hash: string; synced: string }>;
  /** Runtime only, never saved: modules of other subsystems this one references, loaded read-only */
  externals?: Module[];
  /** Runtime only, never saved: libraries every subsystem of the workspace may use */
  sharedLibraries?: Library[];
};

export const ARCH_DIR = ".architect";

let archRel = ARCH_DIR;
/**
 * The architecture folder in use, relative to the project root: ".architect" for a single blueprint,
 * ".architect/subsystems/<id>" for a subsystem of a workspace. Blueprint, decisions, requirements,
 * review and QA files live here; source paths stay relative to the project root.
 */
export const archDir = () => archRel;
export function setArchDir(rel: string) {
  archRel = rel;
}
/** A path inside the architecture folder in use */
export const archPath = (root: string, ...parts: string[]) => join(root, archRel, ...parts);
export const BLUEPRINT_FILE = "blueprint.json";
export const STUB_MARKER = "NOT_IMPLEMENTED:";

export function findRoot(start = process.cwd()): string | null {
  let dir = resolve(start);
  while (true) {
    // a single-blueprint project, or a workspace (its blueprints live in .architect/subsystems/<id>/)
    if (existsSync(join(dir, ARCH_DIR, BLUEPRINT_FILE)) || existsSync(join(dir, ARCH_DIR, "workspace.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export async function loadBlueprint(root: string): Promise<Blueprint> {
  const file = Bun.file(archPath(root, BLUEPRINT_FILE));
  try {
    return (await file.json()) as Blueprint;
  } catch (e) {
    throw new Error(`Cannot parse ${archRel}/${BLUEPRINT_FILE}: ${(e as Error).message}`);
  }
}

export async function saveBlueprint(root: string, bp: Blueprint): Promise<void> {
  const { externals: _e, sharedLibraries: _s, ...own } = bp;
  await Bun.write(archPath(root, BLUEPRINT_FILE), JSON.stringify(own, null, 2) + "\n");
}

/** The module name without its subsystem: "imaging:canvas" → "canvas" (generated names match the provider's) */
export const localId = (id: string) => id.replace(/^[^:]*:/, "");

export const pascal = (id: string) =>
  localId(id)
    .split(/[-_/]/)
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase() + p.slice(1))
    .join("");

export const camel = (id: string) => {
  const p = pascal(id);
  return p[0]!.toLowerCase() + p.slice(1);
};

export const snake = (id: string) => localId(id).replace(/-/g, "_");
/** camelCase / PascalCase / kebab-case → snake_case */
export const toSnake = (s: string) => s.replace(/-/g, "_").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

export const moduleDirName = (cfg: Config, id: string) => (cfg.moduleDirCase === "snake" ? snake(id) : id);
export const modulePath = (bp: Blueprint, m: Module) => m.path ?? join(bp.config.srcRoot, moduleDirName(bp.config, m.id));
export const kindOf = (m: Module): ModuleKind => m.kind ?? "service";
export const hasApi = (m: Module) => (m.api?.length ?? 0) > 0;
/** A module of this blueprint, or a module of another subsystem it references ("<subsystem>:<module>") */
export const getModule = (bp: Blueprint, id: string) => bp.modules.find((m) => m.id === id) ?? bp.externals?.find((m) => m.id === id);
/** A reference to another workspace subsystem's module: "<subsystem>:<module>" */
export const isExternalRef = (id: string) => id.includes(":");

/**
 * Hash of everything other modules and tests rely on. Changes after approval mean the
 * contract moved; status, notes, open questions and packages are not part of it.
 */
export function contractHash(m: Module): string {
  const { id, layer, kind, implements: impl, dependsOn, uses, bindings, types, errors, api, events, subscribes, invariants } = m;
  const text = JSON.stringify({ id, layer, kind, impl, dependsOn, uses, bindings, types, errors, api, events, subscribes, invariants });
  return new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 12);
}

/** Pseudo API entry for a subscription, so adapters render and reconcile it like a function's test block */
export function subscriptionTests(m: Module): ApiFn[] {
  return (m.subscribes ?? []).map((s) => ({
    name: `on_${s.event.replace(/[^A-Za-z0-9]+/g, "_")}`,
    signature: "",
    doc: `handles ${s.event} from ${s.from}`,
    behaviors: [s.doc?.trim() ? `${s.doc.trim()} (on ${s.event})` : `handles ${s.event} from ${s.from}`],
  }));
}

/** Contract test groups of a module: one per API function, then one per subscription */
export const testGroups = (bp: Blueprint, m: Module): ApiFn[] => [...apiOf(bp, m), ...subscriptionTests(m)];

/** The module's effective API: its own, or the port's when it `implements` one */
export function apiOf(bp: Blueprint, m: Module): ApiFn[] {
  if (m.implements) return getModule(bp, m.implements)?.api ?? [];
  return m.api ?? [];
}

/** Modules that are consumed through injection (an interface), never imported at runtime */
export const isInjectable = (bp: Blueprint, m: Module) =>
  (kindOf(m) === "service" || kindOf(m) === "port") && apiOf(bp, m).length > 0;

/**
 * Dependencies injected into a service's factory (its <X>Deps), in dependsOn order.
 * Libraries are imported, not injected; the implemented port only supplies the API shape.
 */
export function injectedDeps(bp: Blueprint, m: Module): Module[] {
  if (kindOf(m) !== "service") return [];
  return (m.dependsOn ?? [])
    .filter((d) => d !== m.implements)
    .map((d) => getModule(bp, d))
    .filter((d): d is Module => !!d && isInjectable(bp, d) && !d.implements);
}

export type CompositionSlot = {
  /** Built by another subsystem's composition root and passed in, not instantiated here */
  external?: boolean;
  /** container key / variable name */
  key: string;
  /** module that gets instantiated */
  module: Module;
  /** port this slot satisfies, when bound through `bindings` */
  port?: Module;
  /** dependency keys passed to the factory (same names as the target's <X>Deps) */
  deps: string[];
};

/**
 * Wiring plan for a composition root: every service reachable from its dependsOn,
 * ports resolved through `bindings`, in dependency order.
 */
export function compositionPlan(bp: Blueprint, root: Module): { slots: CompositionSlot[]; errors: string[] } {
  const slots: CompositionSlot[] = [];
  const errors: string[] = [];
  const done = new Map<string, CompositionSlot>();
  const visiting = new Set<string>();

  const resolve = (id: string, chain: string[]): CompositionSlot | undefined => {
    const dm = getModule(bp, id);
    if (!dm) return;
    if (dm.external) {
      // another subsystem builds it; this composition root receives it
      const key = camel(dm.id);
      if (!done.has(key)) {
        const slot: CompositionSlot = { key, module: dm, deps: [], external: true };
        done.set(key, slot);
        slots.push(slot);
      }
      return done.get(key);
    }
    let target = dm;
    let port: Module | undefined;
    if (kindOf(dm) === "port") {
      port = dm;
      const bound = root.bindings?.[dm.id];
      const bm = bound ? getModule(bp, bound) : undefined;
      if (!bm) {
        errors.push(`[${root.id}] port [${dm.id}] (needed by ${chain.join(" → ") || root.id}) has no binding; add bindings["${dm.id}"]`);
        return;
      }
      target = bm;
    }
    const key = camel(dm.id);
    if (done.has(key)) return done.get(key);
    if (visiting.has(key)) return;
    visiting.add(key);
    const deps: string[] = [];
    for (const d of injectedDeps(bp, target)) {
      const s = resolve(d.id, [...chain, target.id]);
      if (s) deps.push(s.key);
    }
    const slot: CompositionSlot = { key, module: target, port, deps };
    done.set(key, slot);
    slots.push(slot);
    return slot;
  };

  for (const d of root.dependsOn ?? []) {
    const dm = getModule(bp, d);
    if (!dm || kindOf(dm) === "library") continue;
    if (dm.implements) {
      // an implementation listed directly is instantiated through its port's slot when bound
      const boundPort = Object.entries(root.bindings ?? {}).find(([, impl]) => impl === dm.id)?.[0];
      if (boundPort) resolve(boundPort, []);
      else errors.push(`[${root.id}] depends on implementation [${dm.id}] but does not bind it; add bindings["${dm.implements}"] = "${dm.id}"`);
      continue;
    }
    resolve(d, []);
  }
  for (const s of slots)
    if (!s.external && !(root.dependsOn ?? []).includes(s.module.id))
      errors.push(`[${root.id}] instantiates [${s.module.id}] but does not list it in dependsOn`);
  return { slots, errors };
}

/** Exported names (types, errors, Api/Deps/Events interfaces) → owning module id */
export function nameOwners(bp: Blueprint): Map<string, string> {
  const owners = new Map<string, string>();
  for (const m of [...bp.modules, ...(bp.externals ?? [])]) for (const n of exportedNames(m)) if (!owners.has(n)) owners.set(n, m.id);
  return owners;
}

export function exportedNames(m: Module): string[] {
  const P = pascal(m.id);
  const names = [...(m.types ?? []).map((t) => t.name), ...(m.errors ?? []).map((e) => e.name)];
  if ((m.events?.length ?? 0) > 0) names.push(`${P}Events`);
  const kind = kindOf(m);
  if (kind === "composition") return [...names, `${P}Container`];
  if (hasApi(m) || m.implements) names.push(`${P}Api`);
  if (kind === "service" && (hasApi(m) || m.implements)) names.push(`${P}Deps`);
  return names;
}

/** Identifiers used in type positions across a module's definitions/signatures/payloads */
export function referencedNames(m: Module): Set<string> {
  const texts = [
    ...(m.types ?? []).map((t) => t.definition),
    ...(m.api ?? []).map((a) => a.signature),
    ...(m.events ?? []).map((e) => e.payload),
  ];
  const out = new Set<string>();
  for (const t of texts) {
    const stripped = t.replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "");
    for (const match of stripped.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) out.add(match[0]);
  }
  return out;
}

const ID_RE = /^[a-z][a-z0-9-]*$/;
const IDENT_RE = /^[A-Za-z_$][\w$]*$/;

export type Issues = { errors: string[]; warnings: string[] };

/**
 * Language-independent structural validation. Use `validate()` from ./project to
 * also run the configured language adapter's checks.
 */
export function validateStructure(bp: Blueprint): Issues {
  const errors: string[] = [];
  const warnings: string[] = [];
  const err = (s: string) => errors.push(s);
  const warn = (s: string) => warnings.push(s);

  if (bp.version !== 1) err(`version must be 1`);
  if (!bp.project?.name) err(`project.name is required`);
  const cfg = bp.config;
  if (!cfg) {
    err(`config is required`);
    return { errors, warnings };
  }
  if (!cfg.srcRoot) err(`config.srcRoot is required`);
  if (!Array.isArray(cfg.layers) || cfg.layers.length === 0) err(`config.layers must be a non-empty ordered list (lowest first)`);
  if (!Array.isArray(bp.modules)) {
    err(`modules must be an array`);
    return { errors, warnings };
  }

  const ids = new Set<string>();
  for (const m of bp.modules) {
    if (!ID_RE.test(m.id ?? "")) err(`module id "${m.id}" must be kebab-case`);
    if (ids.has(m.id)) err(`duplicate module id "${m.id}"`);
    ids.add(m.id);
  }

  const globalNames = new Map<string, string>();
  const eventNames = new Map<string, string>();
  const externalNames = new Set((bp.externals ?? []).flatMap(exportedNames));
  for (const e of bp.exports ?? []) {
    if (isExternalRef(e)) err(`exports: "${e}" belongs to another subsystem; export only this subsystem's own modules`);
    else if (!ids.has(e)) err(`exports: unknown module "${e}"`);
  }
  for (const m of bp.modules) {
    const at = `[${m.id}]`;
    if (!cfg.layers?.includes(m.layer)) err(`${at} unknown layer "${m.layer}" (layers: ${cfg.layers?.join(", ")})`);
    // kind values are checked against the JSON Schema (schema.ts)
    if (!m.responsibility?.trim()) err(`${at} responsibility is required`);

    for (const n of exportedNames(m)) {
      if (!IDENT_RE.test(n)) err(`${at} "${n}" is not a valid identifier`);
      const prev = globalNames.get(n);
      if (prev) err(`${at} exported name "${n}" already defined by [${prev}] — names must be unique project-wide`);
      else globalNames.set(n, m.id);
    }

    const apiNames = new Set<string>();
    for (const a of m.api ?? []) {
      if (!IDENT_RE.test(a.name ?? "")) err(`${at} api name "${a.name}" is not a valid identifier`);
      if (apiNames.has(a.name)) err(`${at} duplicate api "${a.name}"`);
      apiNames.add(a.name);
      if (!a.signature?.trim()) err(`${at} api "${a.name}" has no signature`);
      if (!a.doc?.trim()) warn(`${at} api "${a.name}" has no doc`);
      if (!a.behaviors?.length) warn(`${at} api "${a.name}" has no behaviors (no tests will be generated)`);
      for (const t of a.throws ?? [])
        if (!(m.errors ?? []).some((e) => e.name === t) && !globalNames.has(t) && !externalNames.has(t) && t !== "Error")
          warn(`${at} api "${a.name}" throws unknown error "${t}"`);
    }
    for (const e of m.events ?? []) {
      const prev = eventNames.get(e.name);
      if (prev) err(`${at} event "${e.name}" already emitted by [${prev}]`);
      else eventNames.set(e.name, m.id);
    }
    for (const [k, reason] of Object.entries(m.acknowledge ?? {})) {
      if (!(ACKNOWLEDGEABLE as readonly string[]).includes(k)) warn(`${at} acknowledge "${k}" is unknown (known: ${ACKNOWLEDGEABLE.join(", ")})`);
      if (!reason?.trim()) err(`${at} acknowledge "${k}" needs a reason`);
    }

    const deps = m.dependsOn ?? [];
    for (const d of deps) {
      if (d === m.id) err(`${at} depends on itself`);
      const dm = getModule(bp, d);
      if (!dm) {
        // references to other subsystems are reported by the workspace loader, with the reason
        if (!isExternalRef(d)) err(`${at} depends on unknown module "${d}"`);
        continue;
      }
      if (dm.external) continue; // layers between subsystems are the workspace's layers
      const li = cfg.layers.indexOf(m.layer);
      const di = cfg.layers.indexOf(dm.layer);
      if (li >= 0 && di >= 0) {
        if (di > li) err(`${at} (${m.layer}) must not depend on higher layer [${d}] (${dm.layer})`);
        if (di === li && cfg.allowSameLayerDeps === false) err(`${at} same-layer dependency on [${d}] is disallowed`);
      }
    }

    if (m.status === "approved" && (m.openQuestions?.length ?? 0) > 0)
      err(`${at} is approved but has ${m.openQuestions!.length} open question(s)`);
    if (kindOf(m) === "library" && m.events?.length) warn(`${at} library module declares events; libraries have no dispatcher`);
    validateInjection(bp, m, err, warn);
  }

  // event subscriptions: the event must exist, and there must be a declared path for it to arrive
  for (const m of bp.modules) {
    const at = `[${m.id}]`;
    const seen = new Set<string>();
    if (m.subscribes?.length && kindOf(m) !== "service") err(`${at} only services can subscribe to events (it is a ${kindOf(m)})`);
    for (const s of m.subscribes ?? []) {
      const key = `${s.from}:${s.event}`;
      if (seen.has(key)) warn(`${at} subscribes to "${s.event}" from [${s.from}] twice`);
      seen.add(key);
      const from = getModule(bp, s.from);
      if (!from) {
        if (!isExternalRef(s.from)) err(`${at} subscribes to "${s.event}" from unknown module "${s.from}"`);
        continue;
      }
      if (!(from.events ?? []).some((e) => e.name === s.event)) {
        const owner = eventNames.get(s.event);
        err(`${at} subscribes to "${s.event}", which [${s.from}] does not declare in events${owner ? ` (it is emitted by [${owner}])` : ""}`);
        continue;
      }
      if ((m.dependsOn ?? []).includes(from.id)) continue;
      const shared = (m.dependsOn ?? []).filter((d) => (from.dependsOn ?? []).includes(d) && isInjectable(bp, getModule(bp, d) ?? ({} as Module)));
      if (!shared.length)
        err(
          `${at} subscribes to "${s.event}" from [${s.from}] but has no way to receive it: add "${s.from}" to dependsOn, or depend on the event dispatcher [${s.from}] emits through`,
        );
    }
  }

  // end-to-end flows
  const flowIds = new Set<string>();
  for (const f of bp.flows ?? []) {
    const at = `flows[${f.id}]`;
    if (!ID_RE.test(f.id ?? "")) err(`${at}: id must be kebab-case`);
    if (flowIds.has(f.id)) err(`${at}: duplicate flow id`);
    flowIds.add(f.id);
    if (!f.title?.trim()) err(`${at}: title is required`);
    if (!f.steps?.length) warn(`${at}: has no steps`);
    for (const id of f.modules ?? []) if (!getModule(bp, id)) err(`${at}: unknown module "${id}"`);
    if (!f.modules?.length) warn(`${at}: lists no modules`);
  }

  // cross-module type references must go through declared dependencies
  for (const m of bp.modules) {
    const deps = new Set(m.dependsOn ?? []);
    for (const n of referencedNames(m)) {
      const owner = globalNames.get(n);
      if (owner && owner !== m.id && !deps.has(owner))
        err(`[${m.id}] references "${n}" from [${owner}] without declaring dependsOn "${owner}"`);
    }
  }

  // third-party packages
  const libs = new Map((bp.libraries ?? []).map((l) => [normPkg(l.name), l]));
  const seenLib = new Set<string>();
  for (const l of bp.libraries ?? []) {
    if (!l.name?.trim()) err(`libraries: every entry needs a name`);
    if (seenLib.has(normPkg(l.name))) err(`libraries: "${l.name}" is declared twice`);
    seenLib.add(normPkg(l.name));
    if (!l.purpose?.trim()) err(`libraries: "${l.name}" needs a purpose`);
    if (!l.checked) warn(`libraries: "${l.name}" has no evidence (run \`af libs add ${l.name}\` to record stars, last release, license)`);
  }
  for (const l of bp.sharedLibraries ?? []) if (!libs.has(normPkg(l.name))) libs.set(normPkg(l.name), l);
  for (const m of bp.modules)
    for (const p of m.packages ?? [])
      if (!libs.has(normPkg(p))) err(`[${m.id}] uses package "${p}", which is not in blueprint.libraries (research it, then \`af libs add ${p}\`)`);
  const used = new Set(bp.modules.flatMap((m) => (m.packages ?? []).map(normPkg)));
  for (const l of bp.libraries ?? []) if (!used.has(normPkg(l.name))) warn(`libraries: "${l.name}" is not used by any module`);

  for (const c of findCycles(bp)) err(`dependency cycle: ${c.join(" → ")}`);
  return { errors, warnings };
}

/** Dependency injection / inversion / interface segregation rules */
function validateInjection(bp: Blueprint, m: Module, err: (s: string) => void, warn: (s: string) => void) {
  const at = `[${m.id}]`;
  const kind = kindOf(m);
  const deps = m.dependsOn ?? [];
  const top = bp.config.layers[bp.config.layers.length - 1];

  if (m.implements && kind !== "service") err(`${at} only services can implement a port`);
  if (m.uses && kind !== "service") err(`${at} "uses" only applies to services`);
  if (m.bindings && kind !== "composition") err(`${at} "bindings" only applies to composition modules`);

  if (kind === "port") {
    if (!hasApi(m)) err(`${at} a port must declare an api`);
    if (m.events?.length) warn(`${at} ports have no implementation to emit events; declare events on the implementing service`);
    for (const d of deps) {
      const dm = getModule(bp, d);
      if (dm && kindOf(dm) !== "library" && kindOf(dm) !== "port")
        err(`${at} a port may only depend on libraries/ports (for types), not [${d}] (${kindOf(dm)})`);
    }
  }

  if (m.implements) {
    const port = getModule(bp, m.implements);
    if (!port) err(`${at} implements unknown module "${m.implements}"`);
    else if (kindOf(port) !== "port") err(`${at} implements [${port.id}], which is a ${kindOf(port)}, not a port`);
    if (hasApi(m)) err(`${at} implements [${m.implements}] and must not declare its own api (it inherits the port's)`);
    if (!deps.includes(m.implements)) err(`${at} implements [${m.implements}] but does not list it in dependsOn`);
  }

  if (kind === "composition") {
    if (hasApi(m) || m.types?.length || m.errors?.length) err(`${at} a composition root declares no api/types/errors; it only wires`);
    if (m.layer !== top) warn(`${at} composition roots belong in the top layer ("${top}")`);
    for (const [port, impl] of Object.entries(m.bindings ?? {})) {
      const pm = getModule(bp, port);
      const im = getModule(bp, impl);
      if (!pm || kindOf(pm) !== "port") err(`${at} bindings key "${port}" is not a port`);
      if (!im) err(`${at} bindings["${port}"] → unknown module "${impl}"`);
      else if (im.implements !== port) err(`${at} bindings["${port}"] → [${impl}], which does not implement [${port}]`);
    }
    const plan = compositionPlan(bp, m);
    plan.errors.forEach(err);
  }

  for (const d of deps) {
    const dm = getModule(bp, d);
    if (!dm) continue;
    if (kindOf(dm) === "composition") err(`${at} must not depend on composition root [${d}]; only entry points use it`);
    if (dm.implements && kind !== "composition" && d !== m.implements)
      err(`${at} depends on implementation [${d}]; depend on its port [${dm.implements}] instead (dependency inversion)`);
  }

  // interface segregation
  for (const [d, names] of Object.entries(m.uses ?? {})) {
    const dm = getModule(bp, d);
    if (!deps.includes(d) || !dm) {
      if (!dm && isExternalRef(d) && deps.includes(d)) continue; // reported by the workspace loader
      err(`${at} uses["${d}"] but [${d}] is not in dependsOn`);
      continue;
    }
    if (!isInjectable(bp, dm)) err(`${at} uses["${d}"] but [${d}] is not injected (only services/ports are)`);
    const available = new Set(apiOf(bp, dm).map((a) => a.name));
    for (const n of names) if (!available.has(n)) err(`${at} uses ${d}.${n}, which is not in [${d}]'s api`);
    if (names.length === 0) err(`${at} uses["${d}"] is empty; remove the dependency instead`);
  }
  const size = apiOf(bp, m).length;
  const max = bp.config.maxApiFunctions ?? 8;
  if (kind !== "composition" && !m.implements && size > max && !m.acknowledge?.["api-size"])
    warn(
      `${at} exposes ${size} functions (maxApiFunctions ${max}). If it has more than one responsibility, split it into modules; ` +
        `if it is one cohesive surface, keep it and add "acknowledge": { "api-size": "<reason>" }. Don't merge functions just to get under the limit.`,
    );
}

/** Package names compare case-insensitively and with - and _ equal (Cargo treats them alike) */
export const normPkg = (name: string) => name.toLowerCase().replace(/-/g, "_");

export function findCycles(bp: Blueprint): string[][] {
  const cycles: string[][] = [];
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    stack.push(id);
    for (const d of getModule(bp, id)?.dependsOn ?? []) {
      if (!getModule(bp, d)) continue;
      if (state.get(d) === 1) cycles.push([...stack.slice(stack.indexOf(d)), d]);
      else if (!state.has(d)) visit(d);
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const m of bp.modules) if (!state.has(m.id)) visit(m.id);
  return cycles;
}

/** Topological order: dependencies first, then by layer, then by id */
export function topoOrder(bp: Blueprint): Module[] {
  const out: Module[] = [];
  const seen = new Set<string>();
  const layerIdx = (m: Module) => bp.config.layers.indexOf(m.layer);
  const sorted = [...bp.modules].sort((a, b) => layerIdx(a) - layerIdx(b) || a.id.localeCompare(b.id));
  const visit = (m: Module) => {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    for (const d of m.dependsOn ?? []) {
      const dm = getModule(bp, d);
      if (dm && !dm.external) visit(dm);
    }
    out.push(m);
  };
  sorted.forEach(visit);
  return out;
}
