/**
 * Runs against EVERY registered language adapter. A new adapter only needs an
 * entry in FIXTURES (how to write an import / a finished function body in that
 * language); everything else is checked through the adapter interface.
 */
import { describe, test, expect } from "bun:test";
import { extname } from "node:path";
import { STUB_MARKER, moduleDirName, toSnake, type Config } from "../skill/scripts/lib/blueprint";
import { ADAPTERS, loadAdapters } from "../skill/scripts/lib/languages";
import { mod, project } from "./helpers";

// built-ins plus the example user adapters in examples/languages (helpers points ARCHITECT_FIRST_HOME there)
expect(await loadAdapters()).toEqual([]);

type Fixture = {
  /** a source line importing `name` from module directory `dir`, optionally from one of its files (`sub`, no extension) */
  importLine: (dir: string, sub: string | null, name: string) => string;
  /** a source line importing from a third-party/std package */
  externalImport: string;
  /** replaces a stub line (the line containing STUB_MARKER) */
  implementedLine: string;
  /** a source file that reads the clock ambiently */
  sideEffectFile: string;
  /** a test file name inside a module directory, other than the generated one */
  extraTestFile: string;
  /** naming convention for generated/API identifiers, given the camelCase name */
  name: (camel: string) => string;
  /** signatures for API members added in the "growing the contract" test */
  removeSig: string;
  reopenSig: string;
};

const FIXTURES: Record<string, Fixture> = {
  typescript: {
    importLine: (dir, sub, name) => `import { ${name} } from "../${dir}${sub ? `/${sub}` : ""}";\nexport const x = ${name};\n`,
    externalImport: `import { join } from "node:path";\nexport const j = join;\n`,
    implementedLine: "return undefined as never;",
    sideEffectFile: "export const t = () => Date.now();\n",
    extraTestFile: "extra.test.ts",
    name: (n) => n,
    removeSig: "(id: TaskId) => Promise<void>",
    reopenSig: "(task: Task) => Task",
  },
  // feature-app layout: same ES imports as typescript; the impl file is service.ts
  "typescript-feature": {
    importLine: (dir, sub, name) => `import { ${name} } from "../${dir}${sub ? `/${sub}` : ""}";\nexport const x = ${name};\n`,
    externalImport: `import { join } from "node:path";\nexport const j = join;\n`,
    implementedLine: "return undefined as never;",
    sideEffectFile: "export const t = () => Date.now();\n",
    extraTestFile: "extra.test.ts",
    name: (n) => n,
    removeSig: "(id: TaskId) => Promise<void>",
    reopenSig: "(task: Task) => Task",
  },
  rust: {
    importLine: (dir, sub, name) => `use crate::${dir}::${sub ? `${sub}::` : ""}${name};\n`,
    externalImport: "use std::path::Path;\n",
    implementedLine: "unreachable!()",
    sideEffectFile: "pub fn t() -> std::time::SystemTime {\n    std::time::SystemTime::now()\n}\n",
    extraTestFile: "extra_test.rs",
    name: toSnake,
    removeSig: "(id: &TaskId)",
    reopenSig: "(task: &Task) -> Task",
  },
  kotlin: {
    importLine: (dir, sub, name) => `import com.example.app.${dir}.${sub ? `${sub}.` : ""}${name}\n`,
    externalImport: "import java.io.File\n",
    implementedLine: 'error("done")',
    sideEffectFile: "fun t() = System.currentTimeMillis()\n",
    extraTestFile: "ExtraTest.kt",
    name: (n) => n,
    removeSig: "(id: TaskId)",
    reopenSig: "(task: Task): Task",
  },
};

for (const lang of ADAPTERS) {
  describe(`adapter: ${lang.id}`, () => {
    const fx = FIXTURES[lang.id];
    const n = lang.fileNames;
    const ext = extname(n.impl);
    const base = (f: string) => f.slice(0, -extname(f).length);
    const dir = (mid: string) => moduleDirName(lang.defaults as Config, mid);
    const src = lang.defaults.srcRoot ?? "src";
    const moduleDir = (mid: string, f?: keyof typeof n) => {
      const d = `${src}/${dir(mid)}`;
      return f === "test" || f === "testing" ? (lang.testDir?.(d) ?? d) : d;
    };
    const file = (mid: string, f: keyof typeof n) => `${moduleDir(mid, f)}/${n[f]}`;
    const helperName = (mid: string) => `${src}/${dir(mid)}/helper${ext}`;

    test("has a conformance fixture", () => {
      expect(fx, `add FIXTURES["${lang.id}"] in test/conformance.test.ts`).toBeDefined();
    });
    if (!fx) return;

    test("scaffold creates all module files and verify passes", async () => {
      const p = await project(lang.id);
      expect(p.af("scaffold").code).toBe(0);
      for (const mid of ["events", "task", "todo-list", "task-store-memory"])
        for (const f of ["contract", "impl", "index", "test"] as const) expect(await p.exists(file(mid, f))).toBe(true);
      // fakes for injectable modules (services + ports), none for libraries
      for (const mid of ["events", "clock", "task-store", "todo-list"]) expect(await p.exists(file(mid, "testing"))).toBe(true);
      expect(await p.exists(file("task", "testing"))).toBe(false);
      // ports and composition roots have no hand-written implementation
      expect(await p.exists(file("task-store", "impl"))).toBe(false);
      expect(await p.exists(file("app", "impl"))).toBe(false);
      expect(await p.read(file("app", "contract"))).toContain(fx.name("composeApp"));
      expect(p.af("verify").out).toContain("VERIFY OK");
      expect(await p.read(file("todo-list", "impl"))).toContain(`${STUB_MARKER} todo-list.add`);
    });

    test("status counts stubs and test todos", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      // todo-list: 4 functions; 2+1+3+2 behaviors + 1 invariant = 9 todos
      expect(p.af("status").out).toMatch(/todo-list\s+feature\s+approved\s+scaffolded\s+4\/4\s+9/);
    });

    test("scaffold is idempotent", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      expect(p.af("scaffold").out).not.toMatch(/created|updated|appended/);
    });

    test("verify detects hand-edited contracts", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      await p.write(file("task", "contract"), (await p.read(file("task", "contract"))) + "\n// hack\n");
      const v = p.af("verify");
      expect(v.code).toBe(1);
      expect(v.out).toContain(`${file("task", "contract")} differs`);
    });

    test("verify detects hand-edited fakes", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      await p.write(file("clock", "testing"), (await p.read(file("clock", "testing"))) + "\n// hack\n");
      expect(p.af("verify").out).toContain(`${file("clock", "testing")} differs`);
    });

    test("verify enforces injection: no direct service imports, fakes only in tests", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      await p.write(helperName("todo-list"), fx.importLine(dir("events"), null, fx.name("createEvents")));
      await p.write(`${src}/${dir("todo-list")}/other${ext}`, fx.importLine(dir("clock"), base(n.testing), fx.name("fakeClock")));
      // allowed: types/errors from a service's contract, fakes from a test file, factories in the composition root
      await p.write(`${src}/${dir("todo-list")}/${fx.extraTestFile}`, fx.importLine(dir("clock"), base(n.testing), fx.name("fakeClock")));
      const v = p.af("verify");
      expect(v.code).toBe(1);
      expect(v.out).toContain("[todo-list] imports service [events] directly; receive it via deps");
      expect(v.out).toContain("imports [clock]'s test doubles outside a test");
      expect(v.out).not.toContain(fx.extraTestFile);
      expect(v.out).not.toContain(`${src}/app/`);
    });

    test("verify warns about hidden dependencies outside infrastructure", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      await p.write(`${src}/${dir("todo-list")}/time${ext}`, fx.sideEffectFile);
      await p.write(`${src}/${dir("clock")}/sys${ext}`, fx.sideEffectFile); // infrastructure: fine
      const v = p.af("verify").out;
      expect(v).toContain(`${src}/${dir("todo-list")}/time`);
      expect(v).toContain("inject a clock");
      expect(v).not.toContain(`${src}/${dir("clock")}/sys`);
    });

    test("verify detects boundary violations and orphans", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      await p.write(helperName("todo-list"), fx.importLine(dir("task"), base(n.impl), fx.name("newTask")));
      await p.write(helperName("task"), fx.importLine(dir("todo-list"), null, fx.name("createTodoList")));
      await p.write(`${src}/stray${ext}`, fx.externalImport);
      const v = p.af("verify");
      expect(v.code).toBe(1);
      expect(v.out).toContain("reaches into [task] internals");
      expect(v.out).toContain("[task] imports [todo-list] but does not declare it");
      expect(v.out).toContain("not inside any module");
    });

    test("growing the contract: tests appended, impl gap reported", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      const bp = await p.blueprint();
      mod(bp, "todo-list").api!.push({ name: "remove", signature: fx.removeSig, doc: "Delete", behaviors: ["deletes the task"] });
      mod(bp, "task").api!.push({ name: fx.name("reopenTask"), signature: fx.reopenSig, doc: "Reopen" });
      await p.setBlueprint(bp);
      const s = p.af("scaffold").out;
      expect(s).toContain("impl missing: remove");
      expect(s).toContain("tests appended: remove");
      expect(s).toContain(`impl missing: ${fx.name("reopenTask")}`);
      expect(await p.read(file("todo-list", "test"))).toContain("deletes the task");
    });

    test("next follows the dependency graph as modules are implemented", async () => {
      const p = await project(lang.id);
      p.af("scaffold");
      expect(p.af("next").out).not.toContain("todo-list");
      for (const mid of ["events", "clock", "task"]) {
        const impl = (await p.read(file(mid, "impl")))
          .split("\n")
          .map((l) => (l.includes(STUB_MARKER) ? l.replace(/\S.*$/, fx.implementedLine) : l))
          .join("\n");
        await p.write(file(mid, "impl"), impl);
      }
      expect(p.af("next").out).toContain("todo-list");
      expect(p.af("status").out).toMatch(/events\s+infrastructure\s+approved\s+implemented/);
    });
  });
}
