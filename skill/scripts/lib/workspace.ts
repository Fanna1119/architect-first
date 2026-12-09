/**
 * Workspaces: a large codebase split into subsystems. Every architecture file stays under the root
 * `.architect/`: `workspace.json` lists the subsystems, and each subsystem keeps a normal blueprint
 * (plus its requirements, decisions, review and QA files) in `.architect/subsystems/<id>/`.
 * Source paths in those blueprints are relative to the repository root, like everywhere else.
 */
import { existsSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { ARCH_DIR, BLUEPRINT_FILE, type Issues, type Library, type LibraryPolicy } from "./blueprint";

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
