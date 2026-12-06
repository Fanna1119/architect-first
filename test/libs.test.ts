/** Library research + third-party import enforcement. Offline: no network calls (set AF_NETWORK=1 for a live smoke test). */
import { describe, test, expect } from "bun:test";
import { type PackageInfo, fromGithubRepo, judge, packageInfo, repoId, toRegistry } from "../skill/scripts/lib/libs";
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
  deprecated: null,
  repository: "https://github.com/acme/good-lib",
  project: { id: "github.com/acme/good-lib", stars: 12_000, openIssues: 40, scorecard: 6.2, maintained: 10 },
};
const proj = (p: Partial<NonNullable<PackageInfo["project"]>>) => ({ project: { ...healthy.project!, ...p } });
const v = (p: Partial<PackageInfo>, policy = {}) => judge({ ...healthy, ...p }, policy, NOW);

describe("judge (library policy)", () => {
  test("healthy package passes", () => expect(v({}).level).toBe("ok"));
  test("deprecated or long-dead packages are rejected", () => {
    expect(v({ deprecated: "use X" }).level).toBe("reject");
    expect(v({ lastRelease: "2023-01-01" }).level).toBe("reject");
    expect(v({ found: false }).level).toBe("reject");
  });
  test("weak signals are warnings with reasons", () => {
    const r = v({ lastRelease: "2025-08-01", ...proj({ stars: 40, maintained: 0 }), license: "GPL-3.0" });
    expect(r.level).toBe("warn");
    expect(r.reasons.join("; ")).toMatch(/months ago; 40 stars.*no commits or issue activity in 90 days; license GPL-3.0 not in policy/);
    expect(v({ lastRelease: "2025-08-01" }).reasons[0]).toContain("(repo still active)");
    expect(v({ project: null }).reasons).toEqual(["repo stats unknown"]);
  });
  test("policy thresholds come from config.libraryPolicy", () => {
    expect(v(proj({ stars: 300 })).level).toBe("warn");
    expect(v(proj({ stars: 300 }), { minStars: 100 }).level).toBe("ok");
  });
  test("monorepo stars are noted but don't lower the verdict", () => {
    const r = v({ name: "@tanstack/react-query", ...proj({ id: "github.com/TanStack/query" }) });
    expect(r.level).toBe("ok");
    expect(r.notes[0]).toContain("whole TanStack/query repo");
  });
  test("repository-level evidence (git): archived is rejected, the last push stands in for releases", () => {
    const repo = (p: Partial<NonNullable<PackageInfo["project"]>>) =>
      judge({ name: "github.com/acme/kit", registry: "git", found: true, license: "MIT", project: { ...healthy.project!, id: "github.com/acme/kit", scorecard: undefined, maintained: undefined, pushedAt: "2026-11-01", ...p } }, {}, NOW);
    expect(repo({}).level).toBe("ok");
    expect(repo({ archived: true }).reasons).toContain("repository archived");
    expect(repo({ pushedAt: "2025-08-01" }).reasons).toEqual(["last push 16 months ago"]);
    expect(repo({ pushedAt: "2023-01-01" }).level).toBe("reject");
    expect(repo({ pushedAt: undefined }).level).toBe("ok"); // deps.dev project data: no push date, no age verdict
    expect(v(proj({ archived: true })).level).toBe("reject");
  });
  test("GitHub search items become repository evidence", () => {
    const p = fromGithubRepo({ full_name: "apple/swift-argument-parser", html_url: "https://github.com/apple/swift-argument-parser", stargazers_count: 3822, open_issues_count: 163, archived: false, pushed_at: "2026-11-30T16:39:58Z", license: { spdx_id: "Apache-2.0" }, description: "Argument parsing" });
    expect(p).toMatchObject({ name: "github.com/apple/swift-argument-parser", registry: "git", license: "Apache-2.0", project: { stars: 3822, archived: false } });
    expect(fromGithubRepo({ full_name: "a/b", license: { spdx_id: "NOASSERTION" } }).license).toBeUndefined();
  });
  test("repository ids from URLs and shorthands", () => {
    for (const s of ["apple/swift-nio", "github.com/apple/swift-nio", "https://github.com/apple/swift-nio.git", "git+https://github.com/apple/swift-nio", "git@github.com:apple/swift-nio.git"])
      expect(repoId(s)).toBe("github.com/apple/swift-nio");
    expect(repoId("gitlab.com/a/b")).toBe("gitlab.com/a/b");
  });
  test("registry names: deps.dev systems plus aliases", () => {
    expect(toRegistry("swift")).toBe("git");
    expect(toRegistry("crates")).toBe("cargo");
    expect(toRegistry("PyPI")).toBe("pypi");
    expect(toRegistry("golang")).toBe("go");
    expect(toRegistry("packagist")).toBeUndefined();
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

describe("deps.dev responses", () => {
  // recorded shapes of api.deps.dev/v3 (trimmed), served by a stubbed fetch
  const responses: Record<string, unknown> = {
    "/v3/systems/npm/packages/request": {
      packageKey: { system: "NPM", name: "request" },
      versions: [
        { versionKey: { version: "2.88.0" }, publishedAt: "2018-08-10T00:00:00Z", isDefault: false, isDeprecated: true, deprecatedReason: "old" },
        { versionKey: { version: "2.88.2" }, publishedAt: "2020-02-11T16:35:36Z", isDefault: true, isDeprecated: true, deprecatedReason: "request has been deprecated" },
      ],
    },
    "/v3/systems/npm/packages/request/versions/2.88.2": {
      publishedAt: "2020-02-11T16:35:36Z",
      isDeprecated: true,
      deprecatedReason: "request has been deprecated",
      licenses: ["Apache-2.0"],
      relatedProjects: [
        { projectKey: { id: "github.com/request/request" }, relationType: "ISSUE_TRACKER" },
        { projectKey: { id: "github.com/request/request" }, relationType: "SOURCE_REPO" },
      ],
    },
    "/v3/projects/github.com%2Frequest%2Frequest": {
      starsCount: 25476,
      openIssuesCount: 130,
      license: "Apache-2.0",
      description: "Simplified HTTP request client.",
      scorecard: { overallScore: 3.4, checks: [{ name: "Maintained", score: 0 }] },
    },
  };
  const realFetch = globalThis.fetch;
  const seen: string[] = [];
  const stub = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push(String(input) + " " + JSON.stringify(init?.headers));
    const body = responses[url.pathname];
    return new Response(body ? JSON.stringify(body) : "{}", { status: body ? 200 : 404 });
  }) as typeof fetch;

  test("default version, deprecation, license, source repo, stars and scorecard", async () => {
    globalThis.fetch = stub;
    try {
      const p = await packageInfo("npm", "request");
      expect(p).toMatchObject({
        found: true,
        version: "2.88.2",
        lastRelease: "2020-02-11T16:35:36Z",
        deprecated: "request has been deprecated",
        license: "Apache-2.0",
        repository: "https://github.com/request/request",
        description: "Simplified HTTP request client.",
        project: { id: "github.com/request/request", stars: 25476, scorecard: 3.4, maintained: 0 },
      });
      expect(judge(p, {}, NOW).level).toBe("reject");
      expect((await packageInfo("npm", "nope")).found).toBe(false);
      // git: the repository's project data is the evidence
      const g = await packageInfo("git", "https://github.com/request/request.git");
      expect(g).toMatchObject({ name: "github.com/request/request", registry: "git", found: true, project: { stars: 25476, maintained: 0 } });
      // only deps.dev, with the generic User-Agent
      expect(seen.every((s) => s.startsWith("https://api.deps.dev/v3/") && s.includes("architect-first-cli (library research)"))).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("cli: unknown registries explain themselves", async () => {
    const p = await project();
    expect(p.af("libs", "check", "x", "--registry", "packagist").out).toContain('Unknown --registry "packagist". Use one of: npm, cargo, pypi');

  });
});

test.skipIf(!process.env.AF_NETWORK)("live: deps.dev answers for npm, cargo and pypi", async () => {
  const [z, s, r] = await Promise.all([packageInfo("npm", "zod"), packageInfo("cargo", "serde"), packageInfo("pypi", "requests")]);
  expect(z.found && s.found && r.found).toBe(true);
  expect(z.project?.stars).toBeGreaterThan(1000);
  expect(s.license).toBeTruthy();
}, 30_000);
