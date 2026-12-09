/** Workspaces: subsystems with their own blueprints, all architecture files under the root .architect/ */
import { describe, test, expect } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, afEnv } from "./helpers";

const AF = join(ROOT, "skill/scripts/af.ts");
const EXAMPLE = join(ROOT, "skill/languages/typescript/example.json");

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "af-ws-"));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  const af = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync(["bun", AF, ...args], { cwd: join(dir, cwd), env: afEnv, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  const json = (path: string) => Bun.file(join(dir, path)).json();
  const write = (path: string, data: unknown) => Bun.write(join(dir, path), typeof data === "string" ? data : JSON.stringify(data, null, 2));
  return { dir, af, json, write };
}

/** A workspace with two TypeScript subsystems; `imaging` gets the example to-do modules */
async function workspace() {
  const w = setup();
  for (const d of ["imaging", "filters"]) {
    mkdirSync(join(w.dir, d));
    await w.write(`${d}/tsconfig.json`, "{}");
  }
  expect(w.af(".", "workspace", "init", "image-editor").code).toBe(0);
  const ws = await w.json(".architect/workspace.json");
  await w.write(".architect/workspace.json", { ...ws, layers: ["core", "features"] });
  expect(w.af(".", "workspace", "add", "imaging", "--path", "imaging", "--layer", "core", "--owners", "@imaging-team").code).toBe(0);
  expect(w.af(".", "workspace", "add", "filters", "--path", "filters", "--layer", "features").code).toBe(0);
  const bp = await w.json(".architect/subsystems/imaging/blueprint.json");
  const example = await Bun.file(EXAMPLE).json();
  await w.write(".architect/subsystems/imaging/blueprint.json", { ...example, config: bp.config });
  return w;
}

describe("workspaces", () => {
  test("init and add keep every architecture file under the root .architect/, with root-relative paths", async () => {
    const w = await workspace();
    expect(await w.json(".architect/workspace.json")).toMatchObject({
      version: 1,
      name: "image-editor",
      subsystems: [
        { id: "imaging", path: "imaging", layer: "core", owners: ["@imaging-team"] },
        { id: "filters", path: "filters", layer: "features" },
      ],
    });
    for (const f of ["blueprint.json", "blueprint.schema.json", "requirements.md", "research.md", "decisions.md"])
      expect(existsSync(join(w.dir, ".architect/subsystems/filters", f))).toBe(true);
    expect(existsSync(join(w.dir, ".architect/blueprint.json"))).toBe(false);
    expect(existsSync(join(w.dir, "filters/.architect"))).toBe(false);
    const { config } = await w.json(".architect/subsystems/filters/blueprint.json");
    expect(config).toMatchObject({
      language: "typescript",
      srcRoot: "filters/src",
      flowTests: "filters/tests/flows.test.ts",
      commands: { typecheck: "cd filters && bunx tsc --noEmit", test: "cd filters && bun test" },
    });
    expect(w.af(".", "init").out).toContain("This is a workspace");
    expect(w.af(".", "workspace", "add", "imaging", "--path", "x").out).toContain('Subsystem "imaging" already exists');
    expect(w.af(".", "workspace", "add", "x", "--path", "x", "--layer", "nope").out).toContain('Layer "nope" is not in the workspace layers');
  });

  test("a subsystem is chosen with --in or by the current directory; module commands need one", async () => {
    const w = await workspace();
    expect(w.af(".", "approve", "--in", "imaging").code).toBe(0);
    const root = w.af(".", "context", "task");
    expect(root.code).toBe(1);
    expect(root.out).toContain("pass --in <subsystem> (imaging, filters)");
    expect(w.af(".", "context", "task", "--in", "imaging").out).toContain("task");
    expect(w.af(".", "status", "--in", "nope").out).toContain('Unknown subsystem "nope"');

    // scaffolding writes code under the subsystem's folder, nothing under the other one
    expect(w.af("imaging", "scaffold").code).toBe(0);
    expect(existsSync(join(w.dir, "imaging/src/task/contract.ts"))).toBe(true);
    expect(existsSync(join(w.dir, "imaging/tests/flows.test.ts"))).toBe(true);
    expect(existsSync(join(w.dir, "src"))).toBe(false);
    expect(w.af("imaging/src/task", "status").out).toMatch(/^task +domain +approved +scaffolded/m);
    expect(w.af("filters", "status").out).toContain("0/0 modules complete");
  });

  test("root commands cover every subsystem", async () => {
    const w = await workspace();
    w.af(".", "approve", "--in", "imaging");
    w.af(".", "scaffold", "--in", "imaging");

    const status = w.af(".", "status");
    expect(status.out).toMatch(/^imaging +core +typescript +\d+\/7 /m);
    expect(status.out).toMatch(/^filters +features +typescript +0\/0 /m);

    const next = w.af(".", "next");
    expect(next.out).toContain("imaging:\n");
    expect(next.out).not.toContain("filters:");

    expect(w.af(".", "progress", "--line").out).toMatch(/^architect-first .* · \d+\/7 modules · 2 subsystem\(s\)$/m);
    expect(w.af(".", "graph").out).toMatch(/^core +imaging +imaging\n.*features +filters/m);

    expect(w.af(".", "validate").out).toContain("0 error(s)");
    const ok = w.af(".", "verify");
    expect(ok.out).toContain("✓ imaging");
    expect(ok.out).toContain("✓ filters");
    expect(ok.code).toBe(0);

    // a boundary violation in one subsystem fails the root verify and names it
    await w.write("imaging/src/task/extra.ts", 'import { x } from "../todo-list/impl";\nexport const y = x;\n');
    const bad = w.af(".", "verify");
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("✗ imaging");
    expect(bad.out).toContain("✓ filters");
    expect(bad.out).toContain("1/2 subsystem(s) pass");
  }, 30_000);

  test("review, QA and docs files land in the subsystem's architecture folder", async () => {
    const w = await workspace();
    w.af(".", "approve", "--in", "imaging");
    w.af(".", "scaffold", "--in", "imaging");
    const qa = w.af("imaging", "qa", "add", "functional", "high", "Add a task", "--step", "add one", "--expect", "it shows", "--source", "task");
    expect(qa.code).toBe(0);
    expect(existsSync(join(w.dir, ".architect/subsystems/imaging/qa.json"))).toBe(true);
    expect(w.af("imaging", "docs").out).toContain("Wrote .architect/subsystems/imaging/ARCHITECTURE.md");
    expect(existsSync(join(w.dir, ".architect/qa.json"))).toBe(false);
  });

  test("validate reports workspace problems", async () => {
    const w = await workspace();
    const ws = await w.json(".architect/workspace.json");
    ws.subsystems.push({ id: "Bad_Id", path: "imaging", layer: "nope" });
    await w.write(".architect/workspace.json", ws);
    const v = w.af(".", "validate");
    expect(v.code).toBe(1);
    expect(v.out).toContain("subsystem [Bad_Id]: id must be kebab-case");
    expect(v.out).toContain('subsystem [Bad_Id]: layer "nope" is not in the workspace layers');
    expect(v.out).toContain("several subsystems share the folder imaging/");
  });

  test("workspace init --as turns an existing project into the first subsystem", async () => {
    const w = setup();
    await w.write("tsconfig.json", "{}");
    expect(w.af(".", "init", "demo").code).toBe(0);
    await w.write(".architect/languages/keep/README.md", "project adapters stay at the root");
    expect(w.af(".", "workspace", "init", "big").out).toContain("pass --as <id>");
    const init = w.af(".", "workspace", "init", "--as", "app");
    expect(init.code).toBe(0);
    expect(init.out).toContain("Moved 5 file(s) from .architect/ to .architect/subsystems/app/");
    expect(existsSync(join(w.dir, ".architect/subsystems/app/blueprint.json"))).toBe(true);
    expect(existsSync(join(w.dir, ".architect/blueprint.json"))).toBe(false);
    expect(existsSync(join(w.dir, ".architect/languages/keep/README.md"))).toBe(true);
    expect(await w.json(".architect/workspace.json")).toMatchObject({ name: expect.stringMatching(/^af-ws-/), subsystems: [{ id: "app", path: "." }] });
    expect(w.af(".", "status", "--in", "app").code).toBe(0);
  });

  test("--in outside a workspace is an error", async () => {
    const w = setup();
    await w.write("tsconfig.json", "{}");
    w.af(".", "init");
    expect(w.af(".", "status", "--in", "x").out).toContain("--in needs a workspace");
  });
});
