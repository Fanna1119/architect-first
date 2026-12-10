/** Workspaces: subsystems with their own blueprints, all architecture files under the root .architect/ */
import { describe, test, expect } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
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

/** imaging (the example, exporting todo-list and task) and filters (report uses them), approved and scaffolded */
async function connected() {
  const w = await workspace();
  // one tsconfig at the root governs both subsystems (tsc -p . checks them together)
  for (const d of ["imaging", "filters"]) rmSync(join(w.dir, d, "tsconfig.json"));
  await w.write("tsconfig.base.json", await Bun.file(join(ROOT, "tsconfig.json")).text());
  await w.write("tsconfig.json", JSON.stringify({ extends: "./tsconfig.base.json" }));
  const imaging = await w.json(".architect/subsystems/imaging/blueprint.json");
  await w.write(".architect/subsystems/imaging/blueprint.json", { ...imaging, exports: ["task", "todo-list"] });
  const filters = await w.json(".architect/subsystems/filters/blueprint.json");
  filters.modules = [
    {
      id: "report",
      layer: "feature",
      responsibility: "Summarizes the to-do list.",
      dependsOn: ["imaging:todo-list", "imaging:task"],
      uses: { "imaging:todo-list": ["list"] },
      types: [{ name: "Summary", definition: "{ open: number; done: number; first?: Task }" }],
      api: [{ name: "summarize", signature: "() => Promise<Summary>", doc: "Counts open and done tasks.", behaviors: ["counts open and done tasks"] }],
    },
    { id: "filters-app", layer: "app", kind: "composition", responsibility: "Wires the filters subsystem.", dependsOn: ["report"] },
  ];
  await w.write(".architect/subsystems/filters/blueprint.json", filters);
  return w;
}

describe("references between subsystems", () => {
  test("a module uses another subsystem's exported modules: generated code, context, typecheck, verify", async () => {
    const w = await connected();
    expect(w.af(".", "approve", "--in", "imaging").code).toBe(0);
    const approve = w.af(".", "approve", "--in", "filters");
    expect(approve.out).toContain("Recorded the current contract of imaging:task, imaging:todo-list (imports).");
    expect((await w.json(".architect/subsystems/filters/blueprint.json")).imports).toMatchObject({
      "imaging:todo-list": { hash: expect.any(String) },
      "imaging:task": { hash: expect.any(String) },
    });
    expect(w.af(".", "scaffold", "--in", "imaging").code).toBe(0);
    // before scaffold, verify names the missing alias; scaffold adds it to the governing tsconfig
    expect(w.af("filters", "verify").out).toContain('tsconfig.json compilerOptions.paths needs "@imaging/*": ["./imaging/src/*"]');
    const scaffold = w.af(".", "scaffold", "--in", "filters");
    expect(scaffold.code).toBe(0);
    expect(scaffold.out).toContain('- tsconfig.json compilerOptions.paths: "@imaging/*": ["./imaging/src/*"]');
    // own paths replace inherited ones, so the base's alias is carried over
    expect((await w.json("tsconfig.json")).compilerOptions.paths).toEqual({
      "architect-first": ["./skill/scripts/lib/languages/kit.ts"],
      "@imaging/*": ["./imaging/src/*"],
    });

    const contract = await Bun.file(join(w.dir, "filters/src/report/contract.ts")).text();
    expect(contract).toContain('import type { Task } from "@imaging/task/contract";');
    expect(contract).toContain('import type { TodoListApi } from "@imaging/todo-list/contract";');
    expect(contract).toContain('todoList: Pick<TodoListApi, "list">;');
    // the composition root receives todo-list; only imaging's composition root builds it
    const wiring = await Bun.file(join(w.dir, "filters/src/filters-app/contract.ts")).text();
    expect(wiring).toContain("export interface FiltersAppExternal {");
    expect(wiring).toContain("export function composeFiltersApp(external: FiltersAppExternal, overrides: Partial<FiltersAppContainer> = {})");
    expect(wiring).not.toContain("createTodoList");

    const context = w.af("filters", "context", "report").out;
    expect(context).toContain("### imaging:todo-list — injected as deps.todoList (only: list)");
    expect(context).toContain("list: (filter?: ListFilter) => Promise<Task[]>");

    const tsc = Bun.spawnSync(["bunx", "tsc", "--noEmit", "-p", w.dir], { cwd: w.dir, stdout: "pipe", stderr: "pipe" });
    expect(tsc.stdout.toString()).toBe("");
    const verify = w.af(".", "verify");
    expect(verify.out).toContain("2/2 subsystem(s) pass");
    expect(w.af("filters", "verify").out).toContain("✓ imaging:todo-list (synced ");

    const impact = w.af(".", "impact", "imaging:todo-list");
    expect(impact.out).toContain("filters:report  uses list");
    expect(w.af(".", "graph").out).toMatch(/core +imaging/);
  }, 60_000);

  test("a changed contract fails the consumer's verify until it syncs", async () => {
    const w = await connected();
    w.af(".", "approve", "--in", "imaging");
    w.af(".", "approve", "--in", "filters");
    w.af(".", "reopen", "todo-list", "--in", "imaging", "--reason", "count tasks");
    w.af(".", "api", "add", "todo-list", "count", "--in", "imaging", "--sig", "() => Promise<number>", "--doc", "Number of tasks", "--behavior", "counts every task");
    const approve = w.af(".", "approve", "todo-list", "--in", "imaging");
    expect(approve.out).toContain("[todo-list] is exported (owners: @imaging-team); used by filters:report.");

    const verify = w.af("filters", "verify");
    expect(verify.code).toBe(1);
    expect(verify.out).toContain("✗ imaging:todo-list: its contract changed since filters synced it");
    const sync = w.af("filters", "sync");
    expect(sync.out).toContain("~ imaging:todo-list (changed since ");
    expect(w.af("filters", "verify").out).toContain("✓ imaging:todo-list");
    expect(w.af("filters", "sync").out).toBe("Imports already up to date.\n");
  });

  test("references that can't be used are errors with the reason", async () => {
    const w = await connected();
    const filters = await w.json(".architect/subsystems/filters/blueprint.json");
    const set = async (deps: string[]) => {
      filters.modules[0].dependsOn = deps;
      filters.modules[0].uses = {};
      delete filters.modules[0].uses;
      await w.write(".architect/subsystems/filters/blueprint.json", filters);
      return w.af(".", "validate", "--in", "filters").out;
    };
    expect(await set(["imaging:clock"])).toContain('reference "imaging:clock": [clock] is internal to imaging; imaging exports task, todo-list');
    expect(await set(["nowhere:x"])).toContain('reference "nowhere:x": no subsystem "nowhere"');
    expect(await set(["filters:filters-app"])).toContain('[filters-app] is in this subsystem; refer to it as "filters-app"');
    expect(await set(["imaging:nope"])).toContain('subsystem "imaging" has no module "nope"');

    // a lower workspace layer may not use a higher one, even an exported module
    await w.write(".architect/subsystems/filters/blueprint.json", { ...filters, exports: ["report"] });
    const imaging = await w.json(".architect/subsystems/imaging/blueprint.json");
    imaging.modules.find((m: { id: string }) => m.id === "todo-list").dependsOn.push("filters:report");
    await w.write(".architect/subsystems/imaging/blueprint.json", imaging);
    const up = w.af(".", "validate");
    expect(up.out).toContain("imaging (core) must not depend on the higher workspace layer filters (features)");
    expect(up.out).toContain("subsystem cycle: ");
    expect(up.code).toBe(1);
  });

  test("shared libraries at the workspace root count for every subsystem", async () => {
    const w = await connected();
    const add = w.af(".", "libs", "add", "zod", "--purpose", "validation");
    expect(add.out).toContain("Recorded zod in .architect/workspace.json libraries");
    const filters = await w.json(".architect/subsystems/filters/blueprint.json");
    filters.modules[0].packages = ["zod"];
    filters.libraries = [];
    await w.write(".architect/subsystems/filters/blueprint.json", filters);
    expect(w.af(".", "validate", "--in", "filters").out).not.toContain('"zod", which is not in blueprint.libraries');
    expect(existsSync(join(w.dir, ".architect/workspace.schema.json"))).toBe(true);
  });

  test("workspace split moves modules and rewrites references everywhere", async () => {
    const w = await connected();
    w.af(".", "approve", "--in", "imaging");
    w.af(".", "approve", "--in", "filters");
    mkdirSync(join(w.dir, "tasks"));
    expect(w.af(".", "workspace", "add", "tasks", "--path", "tasks", "--layer", "core").code).toBe(0);
    const split = w.af(".", "workspace", "split", "imaging", "tasks", "--modules", "task");
    expect(split.code).toBe(0);
    expect(split.out).toContain("moved task from imaging to tasks");
    expect(split.out).toContain("rewrote references in filters");
    expect(split.out).toContain("tasks now exports task");

    const tasks = await w.json(".architect/subsystems/tasks/blueprint.json");
    expect(tasks.modules.map((m: { id: string; path?: string }) => [m.id, m.path])).toEqual([["task", "imaging/src/task"]]);
    const imaging = await w.json(".architect/subsystems/imaging/blueprint.json");
    expect(imaging.exports).toEqual(["todo-list"]);
    expect(imaging.modules.find((m: { id: string }) => m.id === "todo-list").dependsOn).toContain("tasks:task");
    const filters = await w.json(".architect/subsystems/filters/blueprint.json");
    expect(filters.modules[0].dependsOn).toEqual(["imaging:todo-list", "tasks:task"]);
    expect(Object.keys(filters.imports)).toContain("tasks:task");
    expect(await Bun.file(join(w.dir, ".architect/subsystems/tasks/decisions.md")).text()).toContain("moved task from imaging to tasks");
    expect(w.af(".", "validate").out).toContain("0 error(s)");
  });
});

/** Two Rust crates as subsystems: imaging (the example, crate "image-core", exporting task and todo-list) and filters (report uses them) */
async function rustWorkspace(dirs: { imaging: string; filters: string }, rootToml?: string) {
  const w = setup();
  const crate = (name: string) => `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n`;
  if (rootToml) await w.write("Cargo.toml", rootToml);
  for (const [d, name] of [[dirs.imaging, "image-core"], [dirs.filters, "filters"]] as const) {
    mkdirSync(join(w.dir, d), { recursive: true });
    await w.write(`${d}/Cargo.toml`, crate(name));
  }
  expect(w.af(".", "workspace", "init", "image-editor").code).toBe(0);
  expect(w.af(".", "workspace", "add", "imaging", "--path", dirs.imaging, "--language", "rust").code).toBe(0);
  expect(w.af(".", "workspace", "add", "filters", "--path", dirs.filters, "--language", "rust").code).toBe(0);
  const imaging = await w.json(".architect/subsystems/imaging/blueprint.json");
  const example = await Bun.file(join(ROOT, "skill/languages/rust/example.json")).json();
  await w.write(".architect/subsystems/imaging/blueprint.json", { ...example, config: imaging.config, exports: ["task", "todo-list"] });
  const filters = await w.json(".architect/subsystems/filters/blueprint.json");
  filters.config.layers = ["feature", "app"];
  filters.modules = [
    {
      id: "report",
      layer: "feature",
      responsibility: "Summarizes the to-do list.",
      dependsOn: ["imaging:todo-list", "imaging:task"],
      uses: { "imaging:todo-list": ["list"] },
      types: [{ name: "Summary", definition: "struct { open: usize, first: Option<Task> }" }],
      api: [{ name: "summarize", signature: "() -> Summary", doc: "Counts open tasks.", behaviors: ["counts open tasks"] }],
    },
    { id: "filters-app", layer: "app", kind: "composition", responsibility: "Wires the filters subsystem.", dependsOn: ["report"] },
  ];
  await w.write(".architect/subsystems/filters/blueprint.json", filters);
  expect(w.af(".", "approve", "--in", "imaging").code).toBe(0);
  expect(w.af(".", "approve", "--in", "filters").code).toBe(0);
  return w;
}

const cargoIn = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["cargo", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, err: r.stderr.toString() };
};

describe.skipIf(Bun.which("cargo") === null)("references between Rust subsystems (crates)", () => {
  test("generated code uses the other crate; scaffold creates the Cargo workspace, the dependency and the test-util feature", async () => {
    const w = await rustWorkspace({ imaging: "imaging", filters: "filters" });
    const provider = w.af(".", "scaffold", "--in", "imaging");
    expect(provider.out).toContain('- Cargo.toml: created a Cargo workspace with member "imaging"');
    expect(provider.out).toContain("- imaging/Cargo.toml [features]: test-util = []");
    expect(await Bun.file(join(w.dir, "imaging/src/todo_list/mod.rs")).text()).toContain('#[cfg(any(test, feature = "test-util"))]\npub mod testing;');

    const before = w.af("filters", "verify");
    expect(before.out).toContain('Cargo.toml [workspace] members needs "filters"');
    expect(before.out).toContain('filters/Cargo.toml [dependencies] needs image-core = { path = "../imaging" }');
    const consumer = w.af(".", "scaffold", "--in", "filters");
    expect(consumer.out).toContain('- Cargo.toml [workspace] members: "filters"');
    expect(consumer.out).toContain('- filters/Cargo.toml [dependencies]: image-core = { path = "../imaging" }');
    expect(consumer.out).toContain('- filters/Cargo.toml [dev-dependencies]: image-core = { path = "../imaging", features = ["test-util"] }');
    expect(await Bun.file(join(w.dir, "Cargo.toml")).text()).toBe('[workspace]\nresolver = "3"\nmembers = ["imaging", "filters"]\n');

    // the crate's own name (image-core → image_core), not the subsystem id
    const contract = await Bun.file(join(w.dir, "filters/src/report/contract.rs")).text();
    expect(contract).toContain("use image_core::task::Task;");
    expect(contract).toContain("use image_core::todo_list::TodoListApi;");
    expect(await Bun.file(join(w.dir, "filters/src/report/testing.rs")).text()).toContain("use image_core::todo_list::testing::fake_todo_list;");
    const wiring = await Bun.file(join(w.dir, "filters/src/filters_app/contract.rs")).text();
    expect(wiring).toContain("pub fn compose_filters_app(external: FiltersAppExternal, overrides: FiltersAppOverrides) -> FiltersAppContainer {");
    expect(wiring).not.toContain("create_todo_list");

    const cargo = cargoIn(w.dir, "test", "--workspace", "--quiet");
    expect(cargo.err).not.toContain("error");
    expect(cargo.code).toBe(0);
    expect(w.af(".", "verify").out).toContain("2/2 subsystem(s) pass");
  }, 240_000);

  test("an existing Cargo workspace: glob members are recognized, [workspace.dependencies] is used", async () => {
    const root = '[workspace]\nresolver = "3"\nmembers = [\n    "crates/imaging",\n]\n\n[workspace.dependencies]\n';
    const w = await rustWorkspace({ imaging: "crates/imaging", filters: "crates/filters" }, root);
    w.af(".", "scaffold", "--in", "imaging");
    const consumer = w.af(".", "scaffold", "--in", "filters");
    expect(consumer.out).toContain('- Cargo.toml [workspace.dependencies]: image-core = { path = "crates/imaging" }');
    expect(consumer.out).toContain("- crates/filters/Cargo.toml [dependencies]: image-core = { workspace = true }");
    expect(consumer.out).toContain('- crates/filters/Cargo.toml [dev-dependencies]: image-core = { workspace = true, features = ["test-util"] }');
    expect(await Bun.file(join(w.dir, "Cargo.toml")).text()).toBe(
      '[workspace]\nresolver = "3"\nmembers = [\n    "crates/imaging",\n    "crates/filters",\n]\n\n[workspace.dependencies]\nimage-core = { path = "crates/imaging" }\n',
    );
    const cargo = cargoIn(w.dir, "check", "--workspace", "--all-targets", "--quiet");
    expect(cargo.err).not.toContain("error");
    expect(cargo.code).toBe(0);
    // a glob member covers new crates: nothing to add
    await w.write("Cargo.toml", (await Bun.file(join(w.dir, "Cargo.toml")).text()).replace(/members = \[[\s\S]*?\]/, 'members = ["crates/*"]'));
    expect(w.af(".", "verify", "--in", "filters").out).not.toContain("[workspace] members");
  }, 240_000);
});
