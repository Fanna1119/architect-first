/** Library research + third-party import enforcement. Offline: no network calls (set AF_NETWORK=1 for a live smoke test). */
import { describe, test, expect } from "bun:test";
import { type PackageInfo, githubSlug, judge, packageInfo } from "../skill/scripts/lib/libs";
import { esPackageOf } from "../skill/scripts/lib/languages/es-common";
import { rust } from "../skill/scripts/lib/languages/rust";
import { validate } from "../skill/scripts/lib/project";
import { mod, project } from "./helpers";

const NOW = new Date("2026-12-01");
const healthy: PackageInfo = {
  name: "good-lib",
  registry: "npm",
  found: true,
  version: "2.0.0",
  lastRelease: "2026-10-01",
  license: "MIT",
  downloads: 1_000_000,
  deprecated: null,
  repository: "git+https://github.com/acme/good-lib.git",
  types: "bundled",
  github: { slug: "acme/good-lib", stars: 12_000, pushedAt: "2026-11-20", archived: false, openIssues: 40 },
};
const v = (p: Partial<PackageInfo>, policy = {}) => judge({ ...healthy, ...p }, policy, NOW);

describe("judge (library policy)", () => {
  test("healthy package passes", () => expect(v({}).level).toBe("ok"));
  test("deprecated, archived or long-dead packages are rejected", () => {
    expect(v({ deprecated: "use X" }).level).toBe("reject");
    expect(v({ github: { ...healthy.github!, archived: true } }).level).toBe("reject");
    expect(v({ lastRelease: "2023-01-01" }).level).toBe("reject");
    expect(v({ found: false }).level).toBe("reject");
  });
  test("weak signals are warnings with reasons", () => {
    const r = v({ lastRelease: "2025-08-01", github: { ...healthy.github!, stars: 40 }, license: "GPL-3.0", types: "none" });
    expect(r.level).toBe("warn");
    expect(r.reasons.join("; ")).toMatch(/months ago.*40 stars.*GPL-3.0 not in policy.*no TypeScript types/);
  });
  test("policy thresholds come from config.libraryPolicy", () => {
    expect(v({ github: { ...healthy.github!, stars: 300 } }).level).toBe("warn");
    expect(v({ github: { ...healthy.github!, stars: 300 } }, { minStars: 100 }).level).toBe("ok");
  });
  test("monorepo stars are noted but don't lower the verdict", () => {
    const r = v({ name: "@tanstack/react-query", github: { ...healthy.github!, slug: "TanStack/query" } });
    expect(r.level).toBe("ok");
    expect(r.notes[0]).toContain("whole TanStack/query repo");
  });
  test("github slugs are parsed from registry repository fields", () => {
    expect(githubSlug("git+https://github.com/colinhacks/zod.git")).toBe("colinhacks/zod");
    expect(githubSlug("https://github.com/serde-rs/serde")).toBe("serde-rs/serde");
    expect(githubSlug("github:a/b")).toBe("a/b");
    expect(githubSlug("https://gitlab.com/a/b")).toBeNull();
  });
});

describe("package detection", () => {
  test("npm: bare specifiers are packages, builtins are not", () => {
    expect(esPackageOf("zod")).toBe("zod");
    expect(esPackageOf("@tanstack/react-query/devtools")).toBe("@tanstack/react-query");
    expect(esPackageOf("date-fns/format")).toBe("date-fns");
    for (const b of ["node:fs", "fs", "path/posix", "bun:test", "bun"]) expect(esPackageOf(b)).toBeNull();
  });
  test("rust: external crates from use trees and fully qualified paths; std and local names are not", () => {
    const src = `use serde::{Deserialize, Serialize};\nuse std::fmt;\nuse crate::task::Task;\nfn f() { let _ = serde_json::to_string(&1); let _: fmt::Result = Ok(()); }\n`;
    const pkgs = rust.extractImports(src).map((s) => rust.packageOf(s)).filter(Boolean);
    expect([...new Set(pkgs)].sort()).toEqual(["serde", "serde_json"]);
  });
});

describe("third-party import enforcement", () => {
  const setup = async (language: string, withLibraries: boolean) => {
    const p = await project(language);
    const bp = await p.blueprint();
    if (withLibraries) {
      bp.libraries = [{ name: language === "rust" ? "serde" : "zod", purpose: "test", checked: "2026-12-01" }];
      mod(bp, "todo-list").packages = [bp.libraries[0]!.name];
    }
    await p.setBlueprint(bp);
    p.af("scaffold");
    return p;
  };

  test("typescript: only declaring modules may import a package; tests are exempt", async () => {
    const p = await setup("typescript", true);
    await p.write("src/todo-list/a.ts", `import { z } from "zod";\nexport const a = z;\n`);
    await p.write("src/task/b.ts", `import { z } from "zod";\nexport const b = z;\n`);
    await p.write("src/task/c.ts", `import dayjs from "dayjs";\nexport const c = dayjs;\n`);
    await p.write("src/task/d.test.ts", `import dayjs from "dayjs";\nexport const d = dayjs;\n`);
    const out = p.af("verify").out;
    expect(out).not.toContain("src/todo-list/a.ts");
    expect(out).toContain(`[task] imports package "zod" but does not list it in packages`);
    expect(out).toContain(`[task] imports package "dayjs" but does not list it in packages (and it is not an approved library`);
    expect(out).not.toContain("d.test.ts");
  });

  test("rust: crates are enforced the same way", async () => {
    const p = await setup("rust", true);
    await p.write("src/todo_list/a.rs", "use serde::Serialize;\n");
    await p.write("src/task/b.rs", "pub fn f() -> String { serde_json::to_string(&1).unwrap() }\n");
    const out = p.af("verify").out;
    expect(out).not.toContain("src/todo_list/a.rs");
    expect(out).toContain(`[task] imports package "serde_json"`);
  });

  test("without a libraries list, package imports are not checked (opt-in for existing blueprints)", async () => {
    const p = await setup("typescript", false);
    await p.write("src/task/c.ts", `import dayjs from "dayjs";\nexport const c = dayjs;\n`);
    const out = p.af("verify").out;
    expect(out).toContain("third-party imports are not checked");
    expect(out).toContain("VERIFY OK");
  });

  test("validate: module packages must be approved libraries", async () => {
    const p = await project();
    const bp = await p.blueprint();
    bp.libraries = [];
    mod(bp, "task").packages = ["lodash"];
    expect(validate(bp).errors.join("\n")).toContain(`[task] uses package "lodash", which is not in blueprint.libraries`);
  });

  test("af context lists the packages a module may import", async () => {
    const p = await setup("typescript", true);
    expect(p.af("context", "todo-list").out).toContain("## Third-party packages you may import\n- zod: test");
    expect(p.af("context", "task").out).toContain("none. Need one? STOP and ask");
  });
});

test.skipIf(!process.env.AF_NETWORK)("live: registries and GitHub answer", async () => {
  const [z, s] = await Promise.all([packageInfo("npm", "zod"), packageInfo("crates", "serde")]);
  expect(z.found && s.found).toBe(true);
  expect(z.github?.stars).toBeGreaterThan(1000);
}, 30_000);
