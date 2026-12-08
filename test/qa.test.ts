/** af qa: the derived-scenario brief, honest automation claims, results only when reported, and the effect on status/progress/verify */
import { describe, test, expect } from "bun:test";
import { project } from "./helpers";

async function scaffolded(language = "typescript") {
  const p = await project(language);
  p.af("approve");
  p.af("scaffold");
  return p;
}

describe("pendingCases: which behaviors still only have a todo test", () => {
  test("TypeScript: a test.todo replaced by a real test counts as automated", async () => {
    const p = await scaffolded();
    const file = "src/task/impl.test.ts";
    await p.write(file, (await p.read(file)).replace('test.todo("trims the title");', 'test("trims the title", () => { expect(1).toBe(1); });'));
    const brief = p.af("qa").out;
    expect(brief).toContain("task (domain): 1/6 behaviors automated, 0/2 invariants");
    expect(brief).not.toContain("pending task.newTask: trims the title");
    expect(brief).toContain("pending task.newTask: rejects an empty title with InvalidTitleError");
  });

  test("Rust: removing #[ignore = \"todo\"] counts as automated", async () => {
    const p = await scaffolded("rust");
    const bp = await p.blueprint();
    const task = bp.modules.find((m) => m.id === "task")!;
    const before = p.af("qa").out;
    const line = before.split("\n").find((l) => l.trim().startsWith("task (domain):"))!;
    const [, done, total] = /(\d+)\/(\d+) behaviors/.exec(line)!;
    expect(Number(done)).toBe(0);
    // the generated tests file for task: un-ignore the first test of the first function
    const files = await Array.fromAsync(new Bun.Glob("src/**/task/**/tests.rs").scan({ cwd: p.dir }));
    expect(files.length).toBe(1);
    const text = await p.read(files[0]!);
    await p.write(files[0]!, text.replace('#[ignore = "todo"]', ""));
    const after = p.af("qa").out;
    expect(after).toContain(`task (domain): 1/${total} behaviors automated`);
    expect(task.api?.length).toBeGreaterThan(0);
  });
});

describe("af qa", () => {
  test("the brief lists what scenarios must be derived from", async () => {
    const p = await scaffolded();
    await p.write(
      ".architect/requirements.md",
      "# Requirements\n\n## Scope (this iteration)\n- Add a task with a title\n\n## Constraints\n- Runs in current Safari\n\n## Actors and key flows\n1. A user adds a task and completes it.\n",
    );
    await p.write("src/task-store-memory/impl.ts", (await p.read("src/task-store-memory/impl.ts")) + 'export const u = process.env.DATABASE_URL ?? "";\n');
    const brief = p.af("qa").out;
    for (const s of [
      "  - Add a task with a title",
      "  - Runs in current Safari",
      "  1. A user adds a task and completes it.",
      "flow:add-and-complete  User adds a task and completes it  [e2e test still a todo]",
      "pending invariant: title is never empty",
      "DATABASE_URL  (src/task-store-memory/impl.ts)",
      "task-store ← task-store-memory",
      "Scenarios so far: none",
    ])
      expect(brief).toContain(s);
  });

  test("add validates type, steps and sources; automated claims must cite a real test", async () => {
    const p = await scaffolded();
    const add = (...a: string[]) => p.af("qa", "add", ...a);
    expect(add("functional", "critical", "Add and complete a task", "--step", "Add 'Buy milk'", "--step", "Mark it done", "--expect", "Shown as done", "--source", "flow:add-and-complete,req:Complete a task").out).toContain(
      "Recorded Q-001 [critical/functional] Add and complete a task  (needs a human)",
    );
    expect(add("style", "low", "x", "--step", "s", "--expect", "e", "--source", "task").out).toContain('Unknown type "style"');
    expect(add("ux", "urgent", "x", "--step", "s", "--expect", "e", "--source", "task").out).toContain('Unknown priority "urgent"');
    expect(add("ux", "low", "x", "--expect", "e", "--source", "task").out).toContain("at least one concrete step");
    expect(add("ux", "low", "x", "--step", "s", "--expect", "e").out).toContain("needs its source");
    expect(add("ux", "low", "x", "--step", "s", "--expect", "e", "--source", "nosuch").out).toContain('unknown source "nosuch"');
    expect(add("ux", "low", "x", "--step", "s", "--expect", "e", "--source", "task.nofn").out).toContain('[task] has no function or subscription "nofn"');
    expect(add("ux", "low", "x", "--step", "s", "--expect", "e", "--source", "R-001").out).toContain("no review finding R-001");
    expect(add("ux", "low", "x", "--step", "s", "--expect", "e", "--source", "flow:nope").out).toContain('no flow "nope"');
    expect(add("ux", "low", "x", "--step", "s", "--expect", "e", "--source", "task", "--automated", "src/none.test.ts").out).toContain("No test file src/none.test.ts");
    // the cited test is still a todo: not automated
    const todo = add("edge", "high", "Empty title refused", "--step", "s", "--expect", "e", "--source", "task.newTask", "--automated", "src/task/impl.test.ts");
    expect(todo.code).toBe(1);
    expect(todo.out).toContain("every test for task.newTask is still a todo");
    // once a real test exists, the claim is accepted
    const file = "src/task/impl.test.ts";
    await p.write(file, (await p.read(file)).replace('test.todo("rejects an empty title with InvalidTitleError");', 'test("rejects an empty title with InvalidTitleError", () => {});'));
    expect(add("edge", "high", "Empty title refused", "--step", "s", "--expect", "e", "--source", "task.newTask", "--automated", file).out).toContain(
      "Recorded Q-002 [high/edge] Empty title refused  (automated: src/task/impl.test.ts)",
    );
    // a cited test name must exist and must not be a todo
    expect(add("edge", "low", "n1", "--step", "s", "--expect", "e", "--source", "task", "--automated", `${file}:no such test`).out).toContain('has no test named "no such test"');
    expect(add("edge", "low", "n2", "--step", "s", "--expect", "e", "--source", "task", "--automated", `${file}:trims the title`).out).toContain('"trims the title" is still a todo');
    expect(add("edge", "low", "n3", "--step", "s", "--expect", "e", "--source", "task", "--partial", `${file}:rejects an empty title with InvalidTitleError`).out).toContain("Recorded Q-003");
  });

  test("results only for human scenarios; the report, status, progress and verify reflect them", async () => {
    const p = await scaffolded();
    const file = "src/task/impl.test.ts";
    await p.write(file, (await p.read(file)).replace('test.todo("trims the title");', 'test("trims the title", () => {});'));
    p.af("qa", "add", "functional", "critical", "Add and complete a task", "--step", "Add 'Buy milk'", "--step", "Mark it done", "--expect", "Shown as done with a time", "--source", "flow:add-and-complete");
    p.af("qa", "add", "edge", "high", "Whitespace title refused", "--step", "Add '   '", "--expect", "An error; nothing added", "--source", "task.newTask");
    p.af("qa", "add", "ux", "low", "Long titles wrap", "--step", "Add a 300-character title", "--expect", "It wraps", "--source", "req:Add a task with a title", "--partial", file);
    p.af("qa", "add", "functional", "medium", "Titles are trimmed", "--step", "s", "--expect", "e", "--source", "task.newTask", "--automated", file);

    // nothing was run yet: unchecked boxes, the disclaimer, no results
    const fresh = p.af("qa", "report").out;
    expect(fresh).toContain("**These are scenarios to test, not results.**");
    expect(fresh).toContain("3 scenario(s) need a human (0 passed, 0 failed, 3 untested) · 1 covered by automated tests");
    expect(fresh).not.toContain("[x]");
    expect(fresh).toContain("  - Automated in part: src/task/impl.test.ts");
    expect(fresh).toContain("## Covered by automated tests");
    expect(fresh).toContain("- Q-004 · medium · Titles are trimmed: src/task/impl.test.ts");
    expect(fresh.indexOf("### 1. Core functionality")).toBeLessThan(fresh.indexOf("### 2. Edge cases"));
    expect(p.af("verify").out).toContain("! 3 scenario(s) not yet run by a person");

    expect(p.af("qa", "result", "Q-004", "--pass").out).toContain("covered by automated tests");
    expect(p.af("qa", "result", "Q-001").out).toContain("Usage: af qa result");
    expect(p.af("qa", "result", "Q-009", "--pass").out).toContain("Unknown scenario(s): Q-009");
    expect(p.af("qa", "result", "Q-002", "Q-003", "--pass").out).toContain("Passed: Q-002, Q-003");
    expect(p.af("qa", "result", "Q-001", "--fail", "--note", "no completion time").out).toContain("Failed: Q-001");

    const report = p.af("qa", "report");
    expect(report.code).toBe(1);
    expect(report.out).toContain("- [x] **Q-002 · high** Whitespace title refused");
    expect(report.out).toContain("- [ ] **Q-001 · critical** Add and complete a task");
    expect(report.out).toContain("**FAILED**, no completion time");
    expect(await p.exists(".architect/QA.md")).toBe(true);

    expect(p.af("status").out).toContain("qa: 4 scenario(s) (1 automated, 3 for a human): 2 passed, 1 failed, 0 untested");
    const progress = p.af("progress").out;
    expect(progress).toMatch(/human QA passed +█+░+ +66% +2\/3 scenarios/);
    expect(progress).toContain("Failed QA scenarios: 1");
    const verify = p.af("verify");
    expect(verify.code).toBe(1);
    expect(verify.out).toContain("✗ Q-001 [critical/functional] failed: Add and complete a task");

    // fixed and re-run by the person: passes
    p.af("qa", "result", "Q-001", "--pass");
    expect(p.af("verify").out).toContain("✓ 3 human scenario(s) passed, 1 automated");
    expect(p.af("qa", "remove", "Q-003").out).toContain("Removed: Q-003");
    expect(p.af("progress").out).toMatch(/human QA passed +█{20} 100% +2\/2 scenarios/);
  });
});
