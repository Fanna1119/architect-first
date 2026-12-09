import { test, expect } from "bun:test";
import { join } from "node:path";
import type { Blueprint } from "../skill/scripts/lib/blueprint";
import { validate } from "../skill/scripts/lib/project";
import { ROOT, mod, project, afEnv } from "./helpers";

const example = async () => (await Bun.file(join(ROOT, "skill/languages/typescript/example.json")).json()) as Blueprint;

test("validate catches structural errors", async () => {
  const bp = await example();
  mod(bp, "events").dependsOn = ["todo-list"]; // higher layer + cycle
  mod(bp, "todo-list").types!.push({ name: "TaskStatus", definition: "string" }); // duplicate name
  mod(bp, "todo-list").api![0]!.signature = "Promise<Task>"; // not a function type (adapter check)
  mod(bp, "task").types!.push({ name: "Weird", definition: "ListFilter" }); // undeclared cross-module ref
  const all = validate(bp).errors.join("\n");
  expect(all).toContain("must not depend on higher layer");
  expect(all).toContain("dependency cycle");
  expect(all).toContain('"TaskStatus" already defined');
  expect(all).toContain("signature must be a function type");
  expect(all).toContain('references "ListFilter" from [todo-list]');
});

test("unknown language is a validation error listing available adapters", async () => {
  const bp = await example();
  bp.config.language = "cobol";
  const all = validate(bp).errors.join("\n");
  expect(all).toContain('"cobol" has no adapter');
  expect(all).toContain("typescript");
});

test("init applies language defaults; languages lists adapters", async () => {
  const p = await project("typescript");
  expect((await p.blueprint()).config.language).toBe("typescript");
  expect(p.af("languages").out).toContain("typescript");
  expect(p.af("init", "--language", "cobol", "--root", p.dir + "/sub").code).toBe(1);
});

test("approval gate: open questions block approve; drafts are not scaffolded", async () => {
  const p = await project();
  const bp = await p.blueprint();
  mod(bp, "todo-list").status = "draft";
  mod(bp, "todo-list").openQuestions = ["Should list() hide done tasks by default?"];
  await p.setBlueprint(bp);
  expect(p.af("approve", "todo-list").code).toBe(1);
  expect(p.af("scaffold").out).toContain("todo-list: skipped");
  expect(await p.exists("src/todo-list/contract.ts")).toBe(false);
});

test("context brief lists only declared dependencies", async () => {
  const p = await project();
  p.af("scaffold");
  const c = p.af("context", "todo-list").out;
  expect(c).toContain("### events — injected as deps.events (only: emit)");
  expect(c).toContain("### task-store — injected as deps.taskStore");
  expect(c).toContain("createTodoList(fakeTodoListDeps(");
  expect(c).toContain('### task — import from "src/task" (index)');
  expect(c).toContain("add: (input: AddTaskInput) => Promise<Task>");
});

test("validate enforces dependency injection rules", async () => {
  const bp = await example();
  mod(bp, "todo-list").dependsOn!.push("task-store-memory"); // feature → implementation (also higher layer)
  mod(bp, "todo-list").uses = { events: ["emit", "broadcast"] }; // unknown member
  mod(bp, "task").dependsOn = ["app"]; // depends on composition root
  delete mod(bp, "app").bindings; // port left unbound
  mod(bp, "clock").implements = "events"; // implements a non-port
  const all = validate(bp).errors.join("\n");
  expect(all).toContain("depends on implementation [task-store-memory]; depend on its port [task-store]");
  expect(all).toContain("uses events.broadcast, which is not in [events]'s api");
  expect(all).toContain("must not depend on composition root [app]");
  expect(all).toContain("port [task-store]");
  expect(all).toContain("has no binding");
  expect(all).toContain("implements [events], which is a service, not a port");
});

test("composition must list every module it instantiates", async () => {
  const bp = await example();
  mod(bp, "app").dependsOn = ["todo-list", "task-store-memory"]; // events + clock are instantiated but not declared
  const all = validate(bp).errors.join("\n");
  expect(all).toContain("instantiates [events] but does not list it in dependsOn");
  expect(all).toContain("instantiates [clock] but does not list it in dependsOn");
});

test("init detects the language from marker files and refuses to guess", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const run = (dir: string, ...a: string[]) => {
    const r = Bun.spawnSync(["bun", join(ROOT, "skill/scripts/af.ts"), "init", "x", ...a], { cwd: dir, env: afEnv, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  const empty = mkdtempSync(join(tmpdir(), "af-detect-"));
  expect(run(empty).out).toContain("No language detected");
  const rs = mkdtempSync(join(tmpdir(), "af-detect-"));
  writeFileSync(join(rs, "Cargo.toml"), "[package]\n");
  expect(run(rs).out).toContain("language: rust");
  const both = mkdtempSync(join(tmpdir(), "af-detect-"));
  writeFileSync(join(both, "Cargo.toml"), "[package]\n");
  writeFileSync(join(both, "package.json"), "{}");
  expect(run(both).out).toContain("Several languages detected");
  expect(run(both, "--language", "typescript").out).toContain("language: typescript");
});

test("specs in the wrong language's syntax are rejected", async () => {
  const bp = await example(); // TypeScript signatures
  bp.config.language = "rust";
  expect(validate(bp).errors.join("\n")).toContain("signature must look like");
});
