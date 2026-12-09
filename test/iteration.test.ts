/** Iterating on an existing blueprint: subscriptions, flows, reopen/approve, edit commands, test-import rules. */
import { describe, test, expect } from "bun:test";
import { rust, cargoDependencies } from "../skill/languages/rust/adapter";
import { validate } from "../skill/scripts/lib/project";
import { mod, project, afEnv } from "./helpers";

describe("rust import scanner", () => {
  test("primitive-type paths are not packages", () => {
    const src = `fn f(s: &str) -> usize { let _ = str::trim(s); let _ = char::len_utf16('a'); let _ = f32::EPSILON; i64::cmp(&1, &2); usize::MAX }\n`;
    expect(rust.extractImports(src).map((x) => rust.packageOf(x)).filter(Boolean)).toEqual([]);
  });

  test("Cargo.toml dependencies are parsed from every dependency table", () => {
    const toml = `[package]\nname = "x"\n\n[dependencies]\nserde = { version = "1" }\nserde-json = "1" # comment\n\n[dependencies.tokio]\nversion = "1"\n\n[dev-dependencies]\nproptest = "1"\n\n[target.'cfg(unix)'.dependencies]\nlibc = "0.2"\n\n[features]\ndefault = []\n`;
    expect([...cargoDependencies(toml)].sort()).toEqual(["libc", "proptest", "serde", "serde_json", "tokio"]);
  });

  test("verify only reports roots that Cargo.toml declares", async () => {
    const p = await project("rust");
    const bp = await p.blueprint();
    bp.libraries = [{ name: "serde", purpose: "serialization", checked: "2026-12-01" }];
    mod(bp, "todo-list").packages = ["serde"];
    await p.setBlueprint(bp);
    await p.write("Cargo.toml", `[package]\nname = "x"\n\n[dependencies]\nserde = "1"\n`);
    p.af("scaffold");
    await p.write("src/task/util.rs", "pub fn n(s: &str) -> usize { let _ = str::trim(s); usize::MAX }\npub fn local() { helpers::go(); }\n");
    await p.write("src/clock/x.rs", "use serde::Serialize;\n");
    const out = p.af("verify").out;
    expect(out).not.toContain('"usize"');
    expect(out).not.toContain('"str"');
    expect(out).not.toContain('"helpers"'); // not a dependency: a local name, or rustc will complain
    expect(out).toContain('[clock] imports package "serde" but does not list it in packages');
  });

  test("main.rs, lib.rs and bin/* are entry points, not orphans", async () => {
    const p = await project("rust");
    p.af("scaffold");
    await p.write("src/main.rs", "fn main() {}\n");
    await p.write("src/bin/tool.rs", "fn main() {}\n");
    await p.write("src/stray.rs", "pub fn x() {}\n");
    const out = p.af("verify").out;
    expect(out).not.toContain("src/main.rs");
    expect(out).not.toContain("src/bin/tool.rs");
    expect(out).toContain("src/stray.rs: not inside any module");
  });
});

describe("tests may use lower layers' public surface", () => {
  test("typescript: same/lower layer allowed from tests, higher layer and internals are not", async () => {
    const p = await project();
    p.af("scaffold");
    // events (infrastructure) is not a dependency of task (domain); todo-list (feature) is higher
    await p.write("src/task/a.test.ts", `import { createEvents } from "../events";\nexport const a = createEvents;\n`);
    await p.write("src/task/b.test.ts", `import { createTodoList } from "../todo-list";\nexport const b = createTodoList;\n`);
    await p.write("src/task/c.test.ts", `import { createClock } from "../clock/impl";\nexport const c = createClock;\n`);
    await p.write("src/task/d.ts", `import { createClock } from "../clock";\nexport const d = createClock;\n`);
    const out = p.af("verify").out;
    expect(out).not.toContain("a.test.ts");
    expect(out).toContain("[task] test imports [todo-list] from a higher layer");
    expect(out).toContain("reaches into [clock] internals");
    expect(out).toContain("[task] imports [clock] but does not declare it in dependsOn");
  });

  test("rust: a test file imports a lower-layer module it doesn't depend on", async () => {
    const p = await project("rust");
    p.af("scaffold");
    await p.write("src/todo_list/extra_tests.rs", "use crate::events::EventPayload;\n");
    await p.write("src/task/extra_tests.rs", "use crate::todo_list::AddTaskInput;\n");
    const out = p.af("verify").out;
    expect(out).not.toContain("src/todo_list/extra_tests.rs");
    expect(out).toContain("[task] test imports [todo-list] from a higher layer");
  });
});

describe("subscriptions", () => {
  test("validate: the event must exist and have a path to the subscriber", async () => {
    const p = await project();
    const bp = await p.blueprint();
    mod(bp, "todo-list").subscribes = [{ event: "task.renamed", from: "todo-list" }];
    mod(bp, "clock").subscribes = [{ event: "task.added", from: "todo-list" }];
    const errors = validate(bp).errors.join("\n");
    expect(errors).toContain(`[todo-list] subscribes to "task.renamed", which [todo-list] does not declare`);
    expect(errors).toContain(`[clock] subscribes to "task.added" from [todo-list] but has no way to receive it`);
  });

  test("a shared event dispatcher counts as a path; each subscription gets a test todo; verify greps for the name", async () => {
    const p = await project();
    const bp = await p.blueprint();
    bp.modules.push({
      id: "activity-log",
      layer: "feature",
      status: "approved",
      responsibility: "Records what happened to tasks.",
      dependsOn: ["events"],
      subscribes: [{ event: "task.completed", from: "todo-list", doc: "records the completion" }],
      api: [{ name: "entries", signature: "() => string[]", doc: "All entries", behaviors: ["lists entries oldest first"] }],
    });
    await p.setBlueprint(bp);
    expect(validate(bp).errors).toEqual([]);
    p.af("scaffold");
    expect(await p.read("src/activity-log/impl.test.ts")).toContain(`test.todo("records the completion (on task.completed)")`);
    expect(p.af("status").out).toMatch(/activity-log\s+feature\s+approved\s+scaffolded\s+1\/1\s+2/);
    expect(p.af("context", "activity-log").out).toContain("- task.completed from [todo-list]: { task: Task }  → records the completion");

    // implemented without handling the event → warning; mentioning it → clean
    await p.write("src/activity-log/impl.ts", `import type { ActivityLogApi, ActivityLogDeps } from "./contract";\nexport function createActivityLog(deps: ActivityLogDeps): ActivityLogApi {\n  return { entries: () => [] };\n}\n`);
    expect(p.af("verify").out).toContain(`[activity-log] subscribes to "task.completed" from [todo-list], but no implementation file mentions it`);
    await p.write("src/activity-log/wire.ts", `export const EVENT = "task.completed";\n`);
    expect(p.af("verify").out).toContain("every implemented subscriber references its events");

    // a subscription added later is appended to the existing test file
    const bp2 = await p.blueprint();
    mod(bp2, "activity-log").subscribes!.push({ event: "task.added", from: "todo-list" });
    await p.setBlueprint(bp2);
    expect(p.af("scaffold", "--include-drafts").out).toContain("tests appended: on_task_added");
  });
});

describe("flows", () => {
  for (const language of ["typescript", "rust"]) {
    test(`${language}: one pending end-to-end test per flow, counted by status and verify`, async () => {
      const p = await project(language);
      const file = language === "rust" ? "tests/flows.rs" : "tests/flows.test.ts";
      expect(p.af("scaffold").out).toContain(`flows (${file}): created, 1 pending`);
      const text = await p.read(file);
      expect(text).toContain("User adds a task and completes it");
      expect(text).toContain("1. add a task");
      expect(p.af("status").out).toContain(`flows: 1 in ${file}, 1 todo(s)`);
      expect(p.af("verify").out).toContain("(1 in end-to-end flows)");

      const bp = await p.blueprint();
      bp.flows!.push({ id: "list-open", title: "User sees only open tasks", steps: ["filter by open"], modules: ["todo-list"] });
      await p.setBlueprint(bp);
      expect(p.af("scaffold").out).toContain(`flows (${file}): appended list-open`);
      expect(p.af("status").out).toContain(`flows: 2 in ${file}, 2 todo(s)`);
      expect(p.af("scaffold").out).not.toContain("flows (");
    });
  }

  test("validate: flow modules must exist", async () => {
    const p = await project();
    const bp = await p.blueprint();
    bp.flows = [{ id: "x", title: "X", steps: ["a"], modules: ["nope"] }];
    expect(validate(bp).errors.join("\n")).toContain(`flows[x]: unknown module "nope"`);
  });
});

describe("approval lifecycle", () => {
  test("approve without ids approves only drafts and says which", async () => {
    const p = await project();
    const bp = await p.blueprint();
    mod(bp, "todo-list").status = "draft";
    await p.setBlueprint(bp);
    const r = p.af("approve").out;
    expect(r).toContain("Approved: todo-list");
    expect(r).not.toContain("Approved: events");
    expect(p.af("approve").out).toContain("No draft modules to approve.");
    const after = await p.blueprint();
    expect(mod(after, "todo-list").approvedHash).toMatch(/^[0-9a-f]{12}$/);
    expect(mod(after, "events").approvedHash).toBeDefined(); // baseline for modules approved earlier
  });

  test("reopen needs a decision; verify shows contracts changed since approval", async () => {
    const p = await project();
    p.af("approve");
    expect(p.af("reopen", "todo-list").code).toBe(1);
    const r = p.af("reopen", "todo-list", "--reason", "list() needs paging");
    expect(r.code).toBe(0);
    const decisions = await p.read(".architect/decisions.md");
    expect(decisions).toMatch(/## D-001 · \d{4}-\d{2}-\d{2} · Reopen todo-list\nModules: todo-list\nContext: list\(\) needs paging/);
    expect(mod(await p.blueprint(), "todo-list").status).toBe("draft");
    expect(mod(await p.blueprint(), "events").status).toBe("approved");
    expect(p.af("verify").out).toContain("[todo-list] reopened");
    p.af("approve");

    // an approved contract edited by hand is visible, and approve refuses to paper over it
    const bp = await p.blueprint();
    mod(bp, "task").invariants!.push("ids are never reused");
    await p.setBlueprint(bp);
    expect(p.af("verify").out).toContain("[task] contract changed since approval");
    expect(p.af("approve", "task").out).toContain("Changed since approval: task");
  });

  test("rust: a reopened module stays in lib.rs", async () => {
    const p = await project("rust");
    p.af("approve");
    p.af("scaffold");
    p.af("reopen", "todo-list", "--reason", "paging");
    p.af("scaffold");
    expect(await p.read("src/lib.rs")).toContain("pub mod todo_list;");
  });
});

describe("blueprint edit commands", () => {
  test("add commands validate, refuse approved modules, and change only what they add", async () => {
    const p = await project();
    const path = ".architect/blueprint.json";
    // canonical formatting (what saveBlueprint writes)
    await p.write(path, JSON.stringify(await p.blueprint(), null, 2) + "\n");
    const before = await p.read(path);

    expect(p.af("api", "add", "todo-list", "remove", "--sig", "(id: TaskId) => Promise<void>").out).toContain("af reopen todo-list");
    expect(p.af("module", "add", "tags", "--layer", "feature", "--resp", "Tag tasks.", "--deps", "task").code).toBe(0);
    // ListFilter belongs to todo-list, which tags doesn't depend on
    const rejected = p.af("api", "add", "tags", "find", "--sig", "(f: ListFilter) => TaskId[]");
    expect(rejected.out).toContain(`references "ListFilter" from [todo-list] without declaring dependsOn`);
    expect(rejected.out).toContain("Not saved");
    expect(p.af("type", "add", "tags", "Tag", "--def", "string & { readonly __brand: \"Tag\" }").code).toBe(0);
    expect(p.af("api", "add", "tags", "tag", "--sig", "(id: TaskId, tag: string) => Tag", "--doc", "Tag a task", "--behavior", "adds the tag", "--behavior", "ignores duplicates").code).toBe(0);
    expect(p.af("event", "add", "tags", "task.tagged", "--payload", "{ id: TaskId; tag: Tag }").code).toBe(0);
    expect(p.af("invariant", "add", "tags", "a task has each tag at most once").code).toBe(0);
    expect(p.af("dep", "add", "tags", "events").code).toBe(0);
    expect(p.af("subscribe", "add", "tags", "task.added", "--from", "todo-list", "--doc", "starts with no tags").code).toBe(0);
    expect(p.af("subscribe", "add", "tags", "task.nope", "--from", "todo-list").out).toContain("Not saved");
    expect(p.af("flow", "add", "tag-a-task", "--title", "User tags a task", "--step", "add a task", "--step", "tag it", "--modules", "tags,todo-list").code).toBe(0);

    const after = await p.read(path);
    expect(after.endsWith("}\n")).toBe(true);
    const bp = JSON.parse(after);
    expect(mod(bp, "tags")).toEqual({
      id: "tags",
      layer: "feature",
      status: "draft",
      responsibility: "Tag tasks.",
      dependsOn: ["task", "events"],
      types: [{ name: "Tag", definition: 'string & { readonly __brand: "Tag" }' }],
      api: [{ name: "tag", signature: "(id: TaskId, tag: string) => Tag", doc: "Tag a task", behaviors: ["adds the tag", "ignores duplicates"] }],
      events: [{ name: "task.tagged", payload: "{ id: TaskId; tag: Tag }" }],
      invariants: ["a task has each tag at most once"],
      subscribes: [{ event: "task.added", from: "todo-list", doc: "starts with no tags" }],
    });
    // removing what was added gives back the original file exactly
    bp.modules = bp.modules.filter((m: { id: string }) => m.id !== "tags");
    bp.flows = bp.flows.filter((f: { id: string }) => f.id !== "tag-a-task");
    expect(JSON.stringify(bp, null, 2) + "\n").toBe(before);
    // and no original line was reformatted: the old lines appear in order in the new file (only insertions)
    const a = after.split("\n");
    let i = 0;
    for (const line of before.split("\n")) {
      while (i < a.length && a[i] !== line && a[i] !== line + ",") i++;
      expect(i).toBeLessThan(a.length);
      i++;
    }
  });
});

test("api-size warning: configurable, acknowledgeable, and doesn't push toward merging", async () => {
  const p = await project();
  const bp = await p.blueprint();
  bp.config.maxApiFunctions = 3;
  const warnings = validate(bp).warnings.join("\n");
  expect(warnings).toContain("[todo-list] exposes 4 functions (maxApiFunctions 3)");
  expect(warnings).toContain("Don't merge functions");
  mod(bp, "todo-list").acknowledge = { "api-size": "one cohesive task surface" };
  expect(validate(bp).warnings.join("\n")).not.toContain("[todo-list] exposes");
  mod(bp, "todo-list").acknowledge = { "api-size": "" };
  expect(validate(bp).errors.join("\n")).toContain(`acknowledge "api-size" needs a reason`);
});

test("rust: no per-module warning for uses; generated contracts allow clippy::type_complexity", async () => {
  const p = await project("rust");
  expect(validate(await p.blueprint()).warnings.join("\n")).not.toContain("uses");
  p.af("scaffold");
  expect(await p.read("src/app/contract.rs")).toContain("clippy::type_complexity");
  expect(await p.read("src/todo_list/testing.rs")).toContain('fake_events().restricted("todo-list", &["emit"])');
});

describe("progress", () => {
  for (const language of ["typescript", "rust"]) {
    test(`${language}: bars follow approval, scaffold, stubs, test todos and flows`, async () => {
      const p = await project(language);
      const bp = await p.blueprint();
      for (const m of bp.modules) m.status = "draft";
      await p.setBlueprint(bp);
      expect(p.af("progress").out).toMatch(/overall +░{20}   0%/);
      p.af("approve");
      expect(p.af("progress").out).toMatch(/overall +█+░+  15%/);
      p.af("scaffold");
      const out = p.af("progress").out;
      expect(out).toMatch(/skeleton generated +█{20} 100%/);
      expect(out).toMatch(/functions implemented +░{20}   0%   0\//);
      expect(out).toMatch(/tests written +░{20}   0%   0\//);
      expect(out).toMatch(/integration \(flows\) +░{20}   0%   0\/1 flows/);
      expect(p.af("status").out).toContain("integration (flows)");
      expect(p.af("progress", "--line").out).toMatch(/^architect-first [█░]{10} \d+% · \d+\/\d+ modules\n$/);

      // filling every stub and todo reaches exactly 100%
      for await (const f of new Bun.Glob(language === "rust" ? "{src,tests}/**/*.rs" : "{src,tests}/**/*.ts").scan({ cwd: p.dir })) {
        if (/(contract|testing)\.(rs|ts)$/.test(f)) continue;
        const text = await p.read(f);
        await p.write(f, text.replaceAll("NOT_IMPLEMENTED", "done").replaceAll("test.todo(", "test(").replaceAll('#[ignore = "todo"]', ""));
      }
      expect(p.af("progress").out).toMatch(/overall +█{20} 100%/);
    });
  }

  test("--line is silent outside a project", async () => {
    const p = await project();
    expect(p.af("progress", "--line", "--root", "/nonexistent")).toEqual({ code: 0, out: "" });
  });
});

describe("af languages new", () => {
  const { registerAdapter, renderAdapterSkeleton } = require("../skill/scripts/lib/languages/skeleton") as typeof import("../skill/scripts/lib/languages/skeleton");

  test("registerAdapter adds the import and the BUILTIN entry", () => {
    const head = `import type { X } from "./types";\nimport { rust } from "../../../languages/rust/adapter";\nimport { typescript } from "../../../languages/typescript/adapter";\n`;
    const index = `${head}\nconst BUILTIN: readonly LanguageAdapter[] = [typescript, rust];\n`;
    expect(registerAdapter(index, "python-django")).toBe(
      `${head}import { pythonDjango } from "../../../languages/python-django/adapter";\n\nconst BUILTIN: readonly LanguageAdapter[] = [typescript, rust, pythonDjango];\n`,
    );
    expect(registerAdapter("nothing here", "go")).toBeNull();
    expect(renderAdapterSkeleton("go", "go", ["go.mod"])).toContain('detect: ["go.mod"]');
    expect(renderAdapterSkeleton("go", "go", [])).toContain('from "architect-first"');
    expect(renderAdapterSkeleton("go", "go", [], { builtin: true })).toContain('from "../../scripts/lib/blueprint"');
  });

  test("creates a compiling, registered skeleton that fails with a clear message until implemented", async () => {
    const { cpSync, mkdtempSync, symlinkSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const repo = join(import.meta.dir, "..");
    const copy = mkdtempSync(join(tmpdir(), "af-skill-"));
    cpSync(join(repo, "skill"), join(copy, "skill"), { recursive: true });
    cpSync(join(repo, "tsconfig.json"), join(copy, "tsconfig.json"));
    symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"));
    const af = (cwd: string, ...a: string[]) => {
      const r = Bun.spawnSync(["bun", join(copy, "skill/scripts/af.ts"), ...a], { cwd, env: afEnv, stdout: "pipe", stderr: "pipe" });
      return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
    };

    const created = af(copy, "languages", "new", "go", "--ext", ".go", "--detect", "go.mod", "--builtin");
    expect(created.code).toBe(0);
    expect(created.out).toContain("Created languages/go/adapter.ts");
    expect(created.out).toContain('FIXTURES["go"]');
    expect(af(copy, "languages", "new", "go", "--ext", "go", "--builtin").out).toContain("already exists");
    expect(af(copy, "languages", "new", "Go!", "--ext", "go").code).toBe(1);
    expect(af(copy, "languages").out).toMatch(/^go +built-in +go \(adapter in progress\)/m);

    const tsc = Bun.spawnSync(["bunx", "tsc", "--noEmit", "-p", copy], { cwd: copy, stdout: "pipe", stderr: "pipe" });
    expect(tsc.stdout.toString()).toBe("");

    // a project in the new language: init detects it, scaffold names the missing member
    const proj = mkdtempSync(join(tmpdir(), "af-go-"));
    await Bun.write(join(proj, "go.mod"), "module x\n");
    expect(af(proj, "init", "demo").out).toContain("(language: go)");
    const bp = await Bun.file(join(proj, ".architect/blueprint.json")).json();
    const example = await Bun.file(join(repo, "skill/languages/typescript/example.json")).json();
    await Bun.write(join(proj, ".architect/blueprint.json"), JSON.stringify({ ...example, config: bp.config }, null, 2));
    const scaffold = af(proj, "scaffold");
    expect(scaffold.code).toBe(1);
    expect(scaffold.out.trim()).toBe("The go adapter is a skeleton: implement renderContract in skill/languages/go/adapter.ts");

    // no registry: lookups explain themselves, add records without evidence
    expect(af(proj, "libs", "check", "x").out).toContain("af libs can't look up go packages");
    const add = af(proj, "libs", "add", "github.com/google/uuid", "--purpose", "ids", "--modules", "task");
    expect(add.code).toBe(0);
    expect(add.out).toContain("recording github.com/google/uuid without evidence");
    const after = await Bun.file(join(proj, ".architect/blueprint.json")).json();
    expect(after.libraries[0]).toMatchObject({ name: "github.com/google/uuid", purpose: "ids" });
  });
});

describe("af scan (refactor input)", () => {
  const messy = async () => {
    const { mkdtempSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "af-scan-"));
    const w = (p: string, t: string) => Bun.write(join(dir, p), t);
    const block = Array.from({ length: 10 }, (_, i) => `  total = total + values[${i}] * ${i + 1};`).join("\n");
    await w("package.json", JSON.stringify({ dependencies: { "left-pad": "1", lodash: "4", moment: "2" }, devDependencies: { typescript: "5" } }));
    await w("tsconfig.json", "{}");
    await w("src/api/routes.ts", `import { save } from "../db/store";\nimport pad from "left-pad";\nexport const route = () => save(pad("x", 3));\n`);
    await w("src/db/store.ts", `import { route } from "../api/routes";\nexport const save = (x: string) => { void route; return process.env.DB + x + Date.now(); };\n`);
    await w("src/utils/date-format.ts", `import _ from "lodash";\nexport function a(values: number[]) {\n  let total = 0;\n${block}\n  return _.round(total);\n}\n`);
    await w("src/report.ts", `export function b(values: number[]) {\n  let total = 0;\n${block}\n  return total;\n}\n` + "// filler\n".repeat(310));
    await w("src/api/routes.test.ts", `import { route } from "./routes";\nimport { expect } from "bun:test";\nexpect(route).toBeDefined();\n`);
    return dir;
  };
  const af = (cwd: string, ...a: string[]) => {
    const r = Bun.spawnSync(["bun", require("node:path").join(import.meta.dir, "../skill/scripts/af.ts"), ...a], { cwd, env: afEnv, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };

  test("typescript: parts, cycles, packages, duplicates, large files, hidden deps, generic names", async () => {
    const dir = await messy();
    const { code, out } = af(dir, "scan");
    expect(code).toBe(0);
    expect(out).toContain("Scan of src/ (typescript): 5 files (1 tests)");
    expect(out).toMatch(/ {2}api +\d+ lines +2 files +uses: db +used by: db/);
    expect(out).toContain("api ↔ db");
    expect(out).toContain("declared but never imported: moment, typescript");
    expect(out).toContain("imported by 1–2 files: left-pad (1), lodash (1)");
    expect(out).toMatch(/1[0-2] lines {2}src\/report\.ts:\d+-\d+ {2}≡ {2}src\/utils\/date-format\.ts:\d+-\d+/);
    expect(out).toMatch(/Large files \(> 300 lines\):\n +3\d\d {2}src\/report\.ts/);
    expect(out).toContain("db: 1× → read configuration through an injected config service");
    expect(out).toContain("db: 1× → inject a clock");
    expect(out).toContain("src/utils/date-format.ts");
    expect(out).not.toContain("src/api/routes.test.ts  ≡");
  });

  test("refactor bootstrap: init, a flow, scaffold with no modules yet", async () => {
    const dir = await messy();
    expect(af(dir, "init").code).toBe(0);
    expect(af(dir, "flow", "add", "save-report", "--title", "User saves a report", "--step", "POST /report").code).toBe(0);
    expect(af(dir, "scaffold").out).toContain("flows (tests/flows.test.ts): created, 1 pending");
    expect(af(dir, "scan").out).toContain("Scan of src/ (typescript)");
  });

  test("rust: crate paths group by top-level module; Cargo.toml dependencies are checked", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "af-scan-rs-"));
    const w = (p: string, t: string) => Bun.write(join(dir, p), t);
    await w("Cargo.toml", `[package]\nname = "x"\n\n[dependencies]\nserde = "1"\nonce_cell = "1"\n`);
    await w("src/lib.rs", "pub mod a;\npub mod b;\n");
    await w("src/a/mod.rs", "use crate::b::thing;\nuse serde::Serialize;\npub fn f() { thing(); let _ = std::env::var(\"X\"); }\n");
    await w("src/b.rs", "use crate::a::f;\npub fn thing() { let _ = f; }\n");
    const out = af(dir, "scan").out;
    expect(out).toContain("Scan of src/ (rust): 3 files");
    expect(out).toContain("a ↔ b");
    expect(out).toContain("declared but never imported: once_cell");
    expect(out).not.toContain("std");
  });

  test("no language or no source directory: clear messages", async () => {
    const { mkdtempSync } = await import("node:fs");
    const dir = mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "af-scan-none-"));
    expect(af(dir, "scan").out).toContain("No language detected. Pass --language <id>");
    expect(af(dir, "scan", "--language", "typescript").out).toContain("No src/ directory");
  });
});
