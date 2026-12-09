/** blueprint.schema.json: the templates conform, typos and wrong types are reported, init/scaffold install it */
import { describe, test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSchema, SCHEMA_PATH } from "../skill/scripts/lib/schema";
import { ROOT, mod, project, afEnv } from "./helpers";

describe("blueprint schema", () => {
  test("the empty template and every example blueprint conform", async () => {
    const files = [
      "skill/templates/blueprint.empty.json",
      ...new Bun.Glob("{skill,examples}/languages/*/example.json").scanSync(ROOT),
    ];
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const f of files) expect([f, checkSchema(await Bun.file(join(ROOT, f)).json())]).toEqual([f, { errors: [], warnings: [] }]);
  });

  test("every schema field has a description, so it reads as a field reference", async () => {
    const schema = await Bun.file(SCHEMA_PATH).json();
    const missing: string[] = [];
    const walk = (s: any, path: string) => {
      for (const [k, v] of Object.entries<any>(s.properties ?? {})) {
        // plain-valued evidence and command fields are self-explanatory
        if (!v.description && !v.$ref && !/^(commands|library)\./.test(`${path}.${k}`.replace(/^\./, "")) && !["doc", "notes", "version", "repository", "stars", "license"].includes(k))
          missing.push(`${path}.${k}`);
      }
    };
    walk(schema, "");
    for (const [name, def] of Object.entries<any>(schema.$defs)) walk(def, name);
    expect(missing).toEqual([]);
  });

  test("af validate reports unknown fields and wrong types", async () => {
    const p = await project();
    const bp: any = await p.blueprint();
    const todo = mod(bp, "todo-list") as any;
    todo.dependOn = ["clock"];
    todo.kind = "feature";
    mod(bp, "task").api![0]!.behaviors = "trims the title" as any;
    bp.config.maxApiFunctions = "8";
    await p.setBlueprint(bp);
    const v = p.af("validate").out;
    expect(v).toContain('modules[todo-list]: unknown field "dependOn" is ignored (did you mean "dependsOn"?)');
    expect(v).toContain('modules[todo-list].kind is "feature"; expected one of "service", "library", "port", "composition"');
    expect(v).toContain("modules[task].api[newTask].behaviors must be an array, not string");
    expect(v).toContain("config.maxApiFunctions must be an integer, not string");
  });

  test("init installs the schema; scaffold adds it to older projects and keeps it current", async () => {
    const dir = mkdtempSync(join(tmpdir(), "af-schema-"));
    await Bun.write(join(dir, "package.json"), "{}");
    Bun.spawnSync(["bun", join(ROOT, "skill/scripts/af.ts"), "init", "x"], { cwd: dir, env: afEnv });
    expect((await Bun.file(join(dir, ".architect/blueprint.json")).json()).$schema).toBe("./blueprint.schema.json");
    expect(await Bun.file(join(dir, ".architect/blueprint.schema.json")).text()).toBe(await Bun.file(SCHEMA_PATH).text());

    const p = await project(); // the example blueprint, without $schema
    await p.write(".architect/blueprint.schema.json", "{}");
    const s = p.af("scaffold").out;
    expect(s).toContain(".architect/blueprint.schema.json: updated");
    expect(s).toContain('"$schema" added');
    const bp = await p.read(".architect/blueprint.json");
    expect(bp.startsWith('{\n  "$schema": "./blueprint.schema.json",')).toBe(true);
    expect(p.af("scaffold").out).not.toContain("schema");
  });
});
