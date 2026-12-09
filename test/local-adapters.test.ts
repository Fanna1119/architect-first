/** Project (.architect/languages/<id>/) and user (~/.architect-first/languages/<id>/) language adapters */
import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, afEnv } from "./helpers";

const AF = join(ROOT, "skill/scripts/af.ts");

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "af-local-"));
  const home = mkdtempSync(join(tmpdir(), "af-home-"));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  const af = (...args: string[]) => {
    const r = Bun.spawnSync(["bun", AF, ...args], { cwd: dir, env: { ...afEnv, ARCHITECT_FIRST_HOME: home }, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  const write = (base: string, path: string, text: string) => Bun.write(join(base, path), text);
  return { dir, home, af, write };
}

/** A framework variant: the TypeScript adapter with another source root */
const extending = (id: string, description: string) => `import { typescript, type LanguageAdapter } from "architect-first";

const adapter: LanguageAdapter = {
  ...typescript,
  id: "${id}",
  detect: [],
  description: "${description}",
  defaults: { ...typescript.defaults, srcRoot: "lib" },
};
export default adapter;
`;

describe("project and user adapters", () => {
  test("languages new writes a skeleton into .architect/languages by default, and --user into the user folder", () => {
    const { dir, home, af } = setup();
    const created = af("languages", "new", "go", "--ext", "go", "--detect", "go.mod");
    expect(created.code).toBe(0);
    expect(created.out).toContain("Created .architect/languages/go/adapter.ts: a skeleton adapter");
    expect(af("languages").out).toMatch(/^go +project +go \(adapter in progress\)/m);
    expect(af("languages", "new", "go", "--ext", "go").out).toContain("already exists");

    const user = af("languages", "new", "zig", "--ext", "zig", "--user");
    expect(user.code).toBe(0);
    expect(user.out).toContain(join(home, "languages/zig/adapter.ts"));
    expect(af("languages").out).toMatch(/^zig +user /m);
  });

  test("a skeleton fails with a clear message that names its own file", async () => {
    const { dir, af, write } = setup();
    expect(af("languages", "new", "go", "--ext", "go", "--detect", "go.mod").code).toBe(0);
    await write(dir, "go.mod", "module x\n");
    expect(af("init", "demo").out).toContain("(language: go)");
    const example = await Bun.file(join(ROOT, "skill/languages/typescript/example.json")).json();
    const bp = await Bun.file(join(dir, ".architect/blueprint.json")).json();
    await write(dir, ".architect/blueprint.json", JSON.stringify({ ...example, config: bp.config }, null, 2));
    const scaffold = af("scaffold");
    expect(scaffold.code).toBe(1);
    expect(scaffold.out.trim()).toBe(`The go adapter is a skeleton: implement renderContract in .architect/languages/go/adapter.ts`);
  });

  test("an adapter extending a built-in one works through init and scaffold", async () => {
    const { dir, af, write } = setup();
    await write(dir, ".architect/languages/ts-lib/adapter.ts", extending("ts-lib", "TypeScript with sources in lib/"));
    const init = af("init", "demo", "--language", "ts-lib");
    expect(init.out).toContain("(language: ts-lib)");
    const example = await Bun.file(join(ROOT, "skill/languages/typescript/example.json")).json();
    const bp = await Bun.file(join(dir, ".architect/blueprint.json")).json();
    expect(bp.config.srcRoot).toBe("lib");
    await write(dir, ".architect/blueprint.json", JSON.stringify({ ...example, config: bp.config }, null, 2));
    expect(af("scaffold").code).toBe(0);
    expect(await Bun.file(join(dir, "lib/task/contract.ts")).exists()).toBe(true);
    expect(af("verify").code).toBe(0);
  });

  test("project beats user beats built-in; a broken adapter is skipped with a message", async () => {
    const { dir, home, af, write } = setup();
    mkdirSync(join(dir, ".architect"));
    await write(home, "languages/typescript/adapter.ts", extending("typescript", "user typescript"));
    expect(af("languages").out).toMatch(/^typescript +user +user typescript/m);
    await write(dir, ".architect/languages/typescript/adapter.ts", extending("typescript", "project typescript"));
    expect(af("languages").out).toMatch(/^typescript +project +project typescript/m);

    await write(home, "languages/wrong-name/adapter.ts", extending("other", "x"));
    await write(home, "languages/broken/adapter.ts", "export default {");
    const list = af("languages");
    expect(list.code).toBe(0);
    expect(list.out).toContain(`Skipped language adapter ${join(home, "languages/wrong-name/adapter.ts")}: exports id "other" but lives in a folder named "wrong-name"`);
    expect(list.out).toContain(`Skipped language adapter ${join(home, "languages/broken/adapter.ts")}`);
    expect(list.out).toMatch(/^rust +built-in /m);
  });
});
