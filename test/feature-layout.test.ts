/**
 * typescript-feature adapter + the core rules it relies on:
 *   - files matching config.entryPoints belong to no module (framework entry files inside module folders)
 *   - a nested module's files belong to the nested module only
 *   - a composition root may import factories from a module's implementation file
 */
import { describe, test, expect } from "bun:test";
import { join } from "node:path";
import { ROOT, mod, project } from "./helpers";

const setup = async () => {
  const p = await project("typescript-feature");
  await p.write("tsconfig.base.json", await Bun.file(join(ROOT, "tsconfig.json")).text());
  await p.write("tsconfig.json", JSON.stringify({ extends: "./tsconfig.base.json" }));
  // the adapter defaults to vitest; this repo only has bun:test, and the runner is not what's under test
  const bp = await p.blueprint();
  bp.config.testFramework = "bun";
  await p.setBlueprint(bp);
  return p;
};

describe("typescript-feature", () => {
  test("feature layout: service.ts impl, tests in __tests__, composition imports factories from service", async () => {
    const p = await setup();
    expect(p.af("scaffold").code).toBe(0);
    expect(await p.read("src/todo-list/service.ts")).toContain("export function createTodoList(deps: TodoListDeps)");
    expect(await p.exists("src/todo-list/__tests__/service.test.ts")).toBe(true);
    expect(await p.exists("src/todo-list/impl.ts")).toBe(false);
    expect(await p.read("src/task/contract.ts")).toContain('import type * as __impl from "./service";');
    const app = await p.read("src/app/contract.ts");
    expect(app).toContain('import { createTodoList } from "../todo-list/service";');
    expect(app).not.toContain("/index\";");
    expect(p.af("verify").out).toContain("VERIFY OK");
    const t = p.tsc();
    expect(t.out).toBe("");
    expect(t.code).toBe(0);
  }, 60_000);

  test("an existing index.ts is kept (framework entry file)", async () => {
    const p = await setup();
    const serverFns = "// createServerFn wrappers live here\nexport const listFn = () => 1;\n";
    await p.write("src/todo-list/index.ts", serverFns);
    p.af("scaffold");
    expect(await p.read("src/todo-list/index.ts")).toBe(serverFns);
  });

  test("config.entryPoints: entry files inside a module folder belong to no module", async () => {
    const p = await setup();
    p.af("scaffold");
    // a server-function file in the todo-list folder that calls the composition root
    const entry = 'import { composeApp } from "../app/contract";\nexport const run = () => composeApp().todoList;\n';
    await p.write("src/todo-list/functions.ts", entry);
    const before = p.af("verify");
    expect(before.code).toBe(1);
    expect(before.out).toContain("[todo-list] imports [app] but does not declare it");

    const bp = await p.blueprint();
    bp.config.entryPoints = ["*/functions.ts"];
    await p.setBlueprint(bp);
    const after = p.af("verify");
    expect(after.out).toContain("VERIFY OK");
    expect(after.out).not.toContain("not inside any module");
  });

  test("nested modules own their own files (side effects are attributed to the nested module)", async () => {
    const p = await setup();
    const bp = await p.blueprint();
    mod(bp, "clock").path = "src/todo-list/clock"; // infrastructure nested inside a feature folder
    await p.setBlueprint(bp);
    p.af("scaffold");
    await p.write("src/todo-list/clock/sys.ts", "export const t = () => Date.now();\n");
    const v = p.af("verify").out;
    expect(v).not.toContain("src/todo-list/clock/sys");
    expect(v).toContain("no ambient side effects outside infrastructure");
    expect(p.af("status").out).toMatch(/todo-list\s+feature\s+approved\s+scaffolded\s+4\/4\s+9/);
  });
});
