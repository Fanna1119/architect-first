/** Language-specific: the generated skeleton must typecheck, and gaps must be caught by the compiler. */
import { describe, test, expect } from "bun:test";
import { join } from "node:path";
import { ROOT, mod, project } from "./helpers";

describe("typecheck: typescript", () => {
  const setup = async () => {
    const p = await project("typescript");
    const base = await Bun.file(join(ROOT, "tsconfig.json")).text();
    // root tsconfig has comments; extend it instead of parsing
    await p.write("tsconfig.base.json", base);
    await p.write("tsconfig.json", JSON.stringify({ extends: "./tsconfig.base.json" }));
    return p;
  };

  test("scaffolded skeleton typechecks", async () => {
    const p = await setup();
    p.af("scaffold");
    const t = p.tsc();
    expect(t.out).toBe("");
    expect(t.code).toBe(0);
  }, 30_000);

  test("missing service member and library export are compile errors", async () => {
    const p = await setup();
    p.af("scaffold");
    const bp = await p.blueprint();
    mod(bp, "todo-list").api!.push({ name: "remove", signature: "(id: TaskId) => Promise<void>", doc: "Delete" });
    mod(bp, "task").api!.push({ name: "reopenTask", signature: "(task: Task) => Task", doc: "Reopen" });
    await p.setBlueprint(bp);
    p.af("scaffold");
    const t = p.tsc();
    expect(t.code).not.toBe(0);
    expect(t.out).toContain("remove");
    expect(t.out).toMatch(/src\/task\/contract\.ts/); // library completeness assertion
  }, 30_000);

  test("fakes and composition root work at runtime (DI in practice)", async () => {
    const p = await setup();
    p.af("scaffold");
    await p.write(
      "src/app/di.test.ts",
      `import { expect, test } from "bun:test";
import { composeApp } from "./index.ts";
import { fakeClock } from "../clock/testing.ts";
import { fakeTodoListDeps } from "../todo-list/testing.ts";

test("a fake returns overrides and throws for unstubbed members", () => {
  const fixed = new Date(0);
  expect(fakeClock({ now: () => fixed }).now()).toBe(fixed);
  expect(() => fakeClock().now()).toThrow("fake clock.now was called but not stubbed");
});

test("fake deps cover every injected dependency and accept overrides", () => {
  const clock = fakeClock({ now: () => new Date(0) });
  const deps = fakeTodoListDeps({ clock });
  expect(Object.keys(deps).sort()).toEqual(["clock", "events", "taskStore"]);
  expect(deps.clock).toBe(clock);
});

test("composition root wires everything and honours overrides", () => {
  const clock = fakeClock({ now: () => new Date(0) });
  const app = composeApp({ clock });
  expect(Object.keys(app).sort()).toEqual(["clock", "events", "taskStore", "todoList"]);
  expect(app.clock).toBe(clock);
});
`,
    );
    const r = Bun.spawnSync(["bun", "test", "src/app/di.test.ts"], { cwd: p.dir, stdout: "pipe", stderr: "pipe" });
    const out = r.stdout.toString() + r.stderr.toString();
    expect(out).toContain("3 pass");
    expect(r.exitCode).toBe(0);
    expect(p.tsc().out).toBe("");
  }, 30_000);
});
