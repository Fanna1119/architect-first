/**
 * Workspaces: a large codebase split into subsystems. Every architecture file stays under the root
 * `.architect/`: `workspace.json` lists the subsystems, and each subsystem keeps a normal blueprint
 * (plus its requirements, decisions, review and QA files) in `.architect/subsystems/<id>/`.
 * Source paths in those blueprints are relative to the repository root, like everywhere else.
 */
import { existsSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { ARCH_DIR, BLUEPRINT_FILE, type Blueprint, type Issues, type Library, type LibraryPolicy, type Module, apiOf, contractHash, isExternalRef, kindOf, localId, modulePath } from "./blueprint";

export const WORKSPACE_FILE = "workspace.json";
export const SUBSYSTEMS_DIR = "subsystems";

export type Subsystem = {
  id: string;
  /** Repository-relative folder holding the subsystem's code (its srcRoot, tests and tooling live under it) */
  path: string;
  /** Workspace layer: dependencies between subsystems point down the workspace's `layers` */
  layer?: string;
  /** Teams or people who approve this subsystem's contracts (informational; enforce with CODEOWNERS) */
  owners?: string[];
  summary?: string;
};

export type Workspace = {
  $schema?: string;
  version: 1;
  name: string;
  /** Order between subsystems, lowest first */
  layers?: string[];
  subsystems: Subsystem[];
  libraryPolicy?: LibraryPolicy;
  libraries?: Library[];
};

export const workspacePath = (root: string) => join(root, ARCH_DIR, WORKSPACE_FILE);
export const isWorkspace = (root: string) => existsSync(workspacePath(root));
/** The architecture folder of a subsystem, relative to the root */
export const subsystemArchDir = (id: string) => join(ARCH_DIR, SUBSYSTEMS_DIR, id);

export async function loadWorkspace(root: string): Promise<Workspace> {
  try {
    return (await Bun.file(workspacePath(root)).json()) as Workspace;
  } catch (e) {
    throw new Error(`Cannot parse ${ARCH_DIR}/${WORKSPACE_FILE}: ${(e as Error).message}`);
  }
}

export async function saveWorkspace(root: string, ws: Workspace): Promise<void> {
  await Bun.write(workspacePath(root), JSON.stringify(ws, null, 2) + "\n");
}

export const getSubsystem = (ws: Workspace, id: string) => ws.subsystems.find((s) => s.id === id);

/** The subsystem whose folder contains `dir` (the deepest one when folders nest), if any */
export function subsystemAt(root: string, ws: Workspace, dir: string): Subsystem | undefined {
  const rel = relative(root, resolve(dir));
  if (rel.startsWith("..")) return undefined;
  const inside = (p: string) => rel === p || rel.startsWith(p + sep);
  return ws.subsystems
    .filter((s) => s.path && s.path !== "." && inside(s.path.replace(/\/+$/, "")))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

/** Subsystems in workspace-layer order (the order of `layers`, then the listed order) */
export function subsystemOrder(ws: Workspace): Subsystem[] {
  const rank = (s: Subsystem) => (s.layer && ws.layers ? ws.layers.indexOf(s.layer) : -1);
  return ws.subsystems.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((x) => x.s);
}

export function validateWorkspace(root: string, ws: Workspace): Issues {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (ws.version !== 1) errors.push(`workspace: version must be 1`);
  if (!ws.name) errors.push(`workspace: name is required`);
  if (!Array.isArray(ws.subsystems)) return { errors: [...errors, "workspace: subsystems must be a list"], warnings };
  const seen = new Set<string>();
  for (const s of ws.subsystems) {
    const at = `subsystem [${s.id}]`;
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(s.id ?? "")) errors.push(`${at}: id must be kebab-case (lowercase letters, digits, dashes)`);
    if (seen.has(s.id)) errors.push(`${at}: duplicate id`);
    seen.add(s.id);
    if (!s.path) errors.push(`${at}: path is required (the folder holding its code)`);
    else if (!existsSync(join(root, s.path))) warnings.push(`${at}: folder ${s.path}/ does not exist yet`);
    if (s.layer && ws.layers && !ws.layers.includes(s.layer)) errors.push(`${at}: layer "${s.layer}" is not in the workspace layers (${ws.layers.join(", ")})`);
    if (s.layer && !ws.layers) errors.push(`${at}: has a layer, but the workspace defines no layers`);
    if (!existsSync(join(root, subsystemArchDir(s.id), BLUEPRINT_FILE)))
      errors.push(`${at}: no ${subsystemArchDir(s.id)}/${BLUEPRINT_FILE}; run \`af workspace add ${s.id} --path ${s.path || "<dir>"}\``);
  }
  if (existsSync(join(root, ARCH_DIR, BLUEPRINT_FILE)))
    warnings.push(`${ARCH_DIR}/${BLUEPRINT_FILE} is ignored in a workspace; move its modules into a subsystem`);
  const paths = ws.subsystems.filter((s) => s.path).map((s) => s.path.replace(/\/+$/, ""));
  for (const p of paths) if (paths.filter((q) => q === p).length > 1) errors.push(`workspace: several subsystems share the folder ${p}/`);
  return { errors: [...new Set(errors)], warnings };
}

// ── References between subsystems ──

/** Every "<subsystem>:<module>" a blueprint mentions: dependsOn, uses, subscriptions, bindings */
export function externalRefs(bp: Blueprint): string[] {
  const refs = new Set<string>();
  for (const m of bp.modules) {
    for (const d of m.dependsOn ?? []) if (isExternalRef(d)) refs.add(d);
    for (const d of Object.keys(m.uses ?? {})) if (isExternalRef(d)) refs.add(d);
    for (const s of m.subscribes ?? []) if (isExternalRef(s.from)) refs.add(s.from);
    for (const [port, impl] of Object.entries(m.bindings ?? {})) for (const r of [port, impl]) if (isExternalRef(r)) refs.add(r);
  }
  return [...refs].sort();
}

const providerCache = new Map<string, Blueprint | null>();
/** A subsystem's blueprint, read directly (it doesn't change the architecture folder in use) */
export async function subsystemBlueprint(root: string, id: string): Promise<Blueprint | null> {
  const key = `${root}\0${id}`;
  if (!providerCache.has(key)) {
    const file = Bun.file(join(root, subsystemArchDir(id), BLUEPRINT_FILE));
    providerCache.set(key, (await file.exists()) ? ((await file.json()) as Blueprint) : null);
  }
  return providerCache.get(key)!;
}

/**
 * The read-only copy of another subsystem's module that a consumer sees: its contract (types, errors,
 * api, events, invariants), its code location, nothing about its own dependencies or wiring.
 */
export function externalModule(provider: Blueprint, subsystemId: string, m: Module, importName?: string): Module {
  return {
    id: `${subsystemId}:${m.id}`,
    external: subsystemId,
    layer: m.layer,
    kind: m.implements ? "service" : kindOf(m),
    responsibility: m.responsibility,
    status: "approved",
    path: modulePath(provider, m),
    types: m.types,
    errors: m.errors,
    api: apiOf(provider, m),
    events: m.events,
    invariants: m.invariants,
    // the provider's current contract, compared with the hash the consumer recorded in "imports"
    approvedHash: contractHash(m),
    externalSrcRoot: provider.config.srcRoot,
    importName,
  };
}

/**
 * Load the modules of other subsystems that `bp` (subsystem `self`) references into `bp.externals`,
 * plus the workspace's shared libraries. Returns the references that can't be used, with the reason.
 */
export async function attachExternals(
  root: string,
  ws: Workspace,
  self: string,
  bp: Blueprint,
  /** The language's name for a provider (see WorkspaceSupport.importName); "!reason" when it can't be referenced */
  importName?: (provider: Subsystem) => string,
): Promise<string[]> {
  const errors: string[] = [];
  const me = getSubsystem(ws, self);
  bp.externals = [];
  bp.sharedLibraries = ws.libraries ?? [];
  for (const ref of externalRefs(bp)) {
    const [sid, mid] = ref.split(":") as [string, string];
    const at = `reference "${ref}"`;
    if (sid === self) {
      errors.push(`${at}: [${mid}] is in this subsystem; refer to it as "${mid}"`);
      continue;
    }
    const sub = getSubsystem(ws, sid);
    if (!sub) {
      errors.push(`${at}: no subsystem "${sid}" (subsystems: ${ws.subsystems.map((s) => s.id).join(", ")})`);
      continue;
    }
    const provider = await subsystemBlueprint(root, sid);
    if (!provider) {
      errors.push(`${at}: subsystem "${sid}" has no blueprint yet`);
      continue;
    }
    const m = provider.modules.find((x) => x.id === mid);
    if (!m) {
      errors.push(`${at}: subsystem "${sid}" has no module "${mid}"`);
      continue;
    }
    if (!(provider.exports ?? []).includes(mid)) {
      errors.push(`${at}: [${mid}] is internal to ${sid}; ${sid} exports ${provider.exports?.length ? provider.exports.join(", ") : "nothing"}`);
      continue;
    }
    if (bp.modules.some((x) => x.id === mid) || bp.externals.some((x) => localId(x.id) === mid)) {
      errors.push(`${at}: this subsystem already has a module named "${mid}"; generated names (${mid} → Api, create, fake) would collide`);
      continue;
    }
    if (provider.config.language !== bp.config.language)
      errors.push(`${at}: ${sid} is written in ${provider.config.language} and ${self} in ${bp.config.language}; dependencies between languages aren't supported yet`);
    if (me?.layer && sub.layer && ws.layers) {
      const mine = ws.layers.indexOf(me.layer);
      const theirs = ws.layers.indexOf(sub.layer);
      if (theirs > mine) errors.push(`${at}: ${self} (${me.layer}) must not depend on the higher workspace layer ${sid} (${sub.layer})`);
    }
    if (m.status !== "approved") errors.push(`${at}: [${mid}] isn't approved in ${sid} yet, so its contract can still change`);
    const name = provider.config.language === bp.config.language ? importName?.(sub) : undefined;
    if (name?.startsWith("!")) errors.push(`${at}: ${name.slice(1)}`);
    bp.externals.push(externalModule(provider, sid, m, name && !name.startsWith("!") ? name : undefined));
  }
  return errors;
}

/** Subsystem → the subsystems it references */
export async function subsystemEdges(root: string, ws: Workspace): Promise<Map<string, string[]>> {
  const edges = new Map<string, string[]>();
  for (const s of ws.subsystems) {
    const bp = await subsystemBlueprint(root, s.id);
    edges.set(s.id, bp ? [...new Set(externalRefs(bp).map((r) => r.split(":")[0]!).filter((x) => x !== s.id))] : []);
  }
  return edges;
}

/** Cycles in the subsystem graph */
export function subsystemCycles(edges: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    stack.push(id);
    for (const d of edges.get(id) ?? []) {
      if (!edges.has(d)) continue;
      if (state.get(d) === 1) cycles.push([...stack.slice(stack.indexOf(d)), d]);
      else if (!state.has(d)) visit(d);
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const id of edges.keys()) if (!state.has(id)) visit(id);
  return cycles;
}

/** The modules in other subsystems that reference `ref` ("<subsystem>:<module>"), and how */
export async function consumersOf(root: string, ws: Workspace, ref: string): Promise<{ subsystem: string; module: string; how: string[] }[]> {
  const out: { subsystem: string; module: string; how: string[] }[] = [];
  for (const s of ws.subsystems) {
    const bp = await subsystemBlueprint(root, s.id);
    if (!bp) continue;
    for (const m of bp.modules) {
      const how: string[] = [];
      if ((m.dependsOn ?? []).includes(ref)) how.push(m.uses?.[ref] ? `uses ${m.uses[ref]!.join(", ")}` : "depends on it");
      for (const sub of m.subscribes ?? []) if (sub.from === ref) how.push(`subscribes to ${sub.event}`);
      for (const [port, impl] of Object.entries(m.bindings ?? {})) if (port === ref || impl === ref) how.push(`binds ${port} → ${impl}`);
      if (how.length) out.push({ subsystem: s.id, module: m.id, how });
    }
  }
  return out;
}

/** Rewrite every module reference in a blueprint (dependsOn, uses, subscriptions, bindings, implements, flows) */
function rewriteRefs(bp: Blueprint, map: (id: string) => string) {
  for (const m of bp.modules) {
    if (m.dependsOn) m.dependsOn = m.dependsOn.map(map);
    if (m.uses) m.uses = Object.fromEntries(Object.entries(m.uses).map(([k, v]) => [map(k), v]));
    for (const s of m.subscribes ?? []) s.from = map(s.from);
    if (m.bindings) m.bindings = Object.fromEntries(Object.entries(m.bindings).map(([k, v]) => [map(k), map(v)]));
    if (m.implements) m.implements = map(m.implements);
  }
  for (const f of bp.flows ?? []) f.modules = f.modules.map(map);
}

/**
 * Move modules from one subsystem to another. Every reference in the workspace is rewritten
 * ("x" ↔ "<subsystem>:x"), exports are added where a reference now crosses subsystems, and the
 * modules keep their code where it is (their current folder becomes an explicit `path`).
 */
export async function splitSubsystem(root: string, ws: Workspace, fromId: string, toId: string, ids: string[]): Promise<{ lines: string[]; errors: string[] }> {
  const lines: string[] = [];
  const read = async (id: string) => (await Bun.file(join(root, subsystemArchDir(id), BLUEPRINT_FILE)).json()) as Blueprint;
  const write = (id: string, bp: Blueprint) => Bun.write(join(root, subsystemArchDir(id), BLUEPRINT_FILE), JSON.stringify(bp, null, 2) + "\n");
  if (fromId === toId) return { lines, errors: ["from and to are the same subsystem"] };
  for (const id of [fromId, toId]) {
    if (!getSubsystem(ws, id)) return { lines, errors: [`no subsystem "${id}"`] };
    if (!existsSync(join(root, subsystemArchDir(id), BLUEPRINT_FILE))) return { lines, errors: [`subsystem "${id}" has no blueprint`] };
  }
  const from = await read(fromId);
  const to = await read(toId);
  if (from.config.language !== to.config.language) return { lines, errors: [`${fromId} is ${from.config.language} and ${toId} is ${to.config.language}; modules can only move between subsystems in the same language`] };
  // a Rust module lives in its crate's src/<module>/; moving it to another subsystem means moving the code to that crate
  if (from.config.language === "rust")
    return { lines, errors: ["Rust modules live inside their crate, so a split moves code: move each module's folder to the other crate, then move its blueprint entry by hand"] };
  const moving = new Set(ids);
  const unknown = ids.filter((id) => !from.modules.some((m) => m.id === id));
  if (unknown.length) return { lines, errors: [`${fromId} has no module(s): ${unknown.join(", ")}`] };
  const clash = ids.filter((id) => to.modules.some((m) => m.id === id));
  if (clash.length) return { lines, errors: [`${toId} already has module(s): ${clash.join(", ")}`] };

  // move, keeping the code where it is
  const moved = from.modules.filter((m) => moving.has(m.id));
  for (const m of moved) m.path ??= modulePath(from, m);
  from.modules = from.modules.filter((m) => !moving.has(m.id));
  to.modules.push(...moved);
  const wasExported = (from.exports ?? []).filter((e) => moving.has(e));
  from.exports = (from.exports ?? []).filter((e) => !moving.has(e));

  // references inside the two subsystems
  const remaining = new Set(from.modules.map((m) => m.id));
  const crossFrom = new Set<string>(); // from-modules now referenced by `to`
  const crossTo = new Set<string>(wasExported); // moved modules referenced from outside `to`
  rewriteRefs(from, (r) => (moving.has(r) ? (crossTo.add(r), `${toId}:${r}`) : r));
  rewriteRefs(to, (r) => {
    if (r.startsWith(`${fromId}:`) && moving.has(localId(r))) return localId(r);
    if (!isExternalRef(r) && remaining.has(r) && !to.modules.some((m) => m.id === r)) return crossFrom.add(r), `${fromId}:${r}`;
    return r;
  });

  // references from every other subsystem
  for (const s of ws.subsystems) {
    if (s.id === fromId || s.id === toId || !existsSync(join(root, subsystemArchDir(s.id), BLUEPRINT_FILE))) continue;
    const bp = await read(s.id);
    let touched = false;
    rewriteRefs(bp, (r) => {
      if (r.startsWith(`${fromId}:`) && moving.has(localId(r))) return (touched = true), crossTo.add(localId(r)), `${toId}:${localId(r)}`;
      return r;
    });
    for (const key of Object.keys(bp.imports ?? {}))
      if (key.startsWith(`${fromId}:`) && moving.has(localId(key))) {
        bp.imports![`${toId}:${localId(key)}`] = bp.imports![key]!;
        delete bp.imports![key];
        touched = true;
      }
    if (touched) {
      await write(s.id, bp);
      lines.push(`rewrote references in ${s.id}`);
    }
  }

  const addExports = (bp: Blueprint, names: Set<string>) => {
    const added = [...names].filter((n) => !(bp.exports ?? []).includes(n));
    if (added.length) bp.exports = [...(bp.exports ?? []), ...added].sort();
    return added;
  };
  const fromAdded = addExports(from, crossFrom);
  const toAdded = addExports(to, crossTo);
  if (!from.exports?.length) delete from.exports;
  await write(fromId, from);
  await write(toId, to);
  lines.unshift(`moved ${ids.join(", ")} from ${fromId} to ${toId} (code stays where it is: each keeps its folder as "path")`);
  if (fromAdded.length) lines.push(`${fromId} now exports ${fromAdded.join(", ")} (used by ${toId})`);
  if (toAdded.length) lines.push(`${toId} now exports ${toAdded.join(", ")}`);
  const today = new Date().toISOString().slice(0, 10);
  for (const id of [fromId, toId]) {
    const f = join(root, subsystemArchDir(id), "decisions.md");
    const prev = (await Bun.file(f).exists()) ? await Bun.file(f).text() : "# Decisions\n";
    await Bun.write(f, prev.trimEnd() + `\n\n## ${today} — moved ${ids.join(", ")} from ${fromId} to ${toId}\n\n- Why: <fill in>\n- References rewritten to "<subsystem>:<module>"; exports added where a reference now crosses subsystems.\n`);
  }
  return { lines, errors: [] };
}
