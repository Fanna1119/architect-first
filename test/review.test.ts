/** af review: change detection, context, static checks, the findings lifecycle and its effect on status/progress/verify */
import { describe, test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { project } from "./helpers";

const AF = join(import.meta.dir, "../skill/scripts/af.ts");
const sh = (cwd: string, ...cmd: string[]) => {
  const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
const commitAll = (dir: string, msg = "c") => {
  sh(dir, "git", "add", "-A");
  sh(dir, "git", "commit", "-qm", msg);
};

/** The example project, approved, scaffolded and committed */
async function repo() {
  const p = await project();
  p.af("approve");
  p.af("scaffold");
  await p.write(".gitignore", "node_modules\n");
  sh(p.dir, "git", "init", "-q", "-b", "main");
  commitAll(p.dir, "init");
  return p;
}

describe("af review with a blueprint", () => {
  test("static checks on changed lines, context, and the findings lifecycle", async () => {
    const p = await repo();
    const impl = await p.read("src/todo-list/impl.ts");
    await p.write(
      "src/todo-list/impl.ts",
      impl + `\nexport function dbg(values: number[]) {\n  console.log(values);\n  const t = Date.now();\n  const apiKey = "sk-abcdefghijklmnopqrstuvwxyz123456";\n  return { t, apiKey };\n}\n`,
    );
    await p.write("src/todo-list/extra.ts", `import { createClock } from "../clock/impl";\nexport const x = createClock;\n`);
    await p.write("src/task/contract.ts", (await p.read("src/task/contract.ts")) + "// hand edit\n");

    const brief = p.af("review").out;
    expect(brief).toContain("Review round 1 · uncommitted changes (vs HEAD) · 3 file(s)");
    expect(brief).toMatch(/M src\/task\/contract\.ts .*\[task\] GENERATED \(never edit by hand\)/);
    expect(brief).toMatch(/todo-list \(feature, service, approved\) +depends on: events, clock, task-store, task +used by: app/);
    expect(brief).toContain("src/todo-list/impl.ts ← src/todo-list/index.ts");
    expect(brief).toContain("Project review rules: none");
    for (const s of [
      "[low/maintainability] src/todo-list/impl.ts:25: debug output left in",
      "[medium/architecture] src/todo-list/impl.ts:26: hidden dependency: inject a clock",
      "[critical/security] src/todo-list/impl.ts:27: possible hard-coded secret  (unverified)",
      "[high/architecture] src/task/contract.ts: generated file edited by hand",
      "[high/architecture] src/todo-list/extra.ts: [todo-list] reaches into [clock] internals",
      "[medium/tests] src/todo-list/extra.ts: [todo-list] code changed but none of its tests did  (unverified)",
    ])
      expect(brief).toContain(s);

    // a second round over the same change adds nothing new
    expect(p.af("review").out).toContain("Static checks: 0 new finding(s)");

    // reviewer findings: add, verify (reason required), resolve
    expect(p.af("review", "add", "correctness", "high", "src/todo-list/impl.ts:28", "returns the API key", "--evidence", "return { apiKey }").out).toContain(
      "Recorded R-007 [high/correctness] src/todo-list/impl.ts:28: returns the API key  (unverified)",
    );
    expect(p.af("review", "add", "style", "high", "x.ts", "t").out).toContain('Unknown lens "style"');
    expect(p.af("review", "verify", "R-007", "--confirm").out).toContain("needs a reason");
    expect(p.af("review", "verify", "R-003", "R-007", "--confirm", "--reason", "read it").out).toContain("Confirmed: R-003, R-007");
    expect(p.af("review", "verify", "R-006", "--reject", "--reason", "pure refactor").out).toContain("Rejected: R-006");
    expect(p.af("review", "resolve", "R-001", "--wontfix").out).toContain("needs a reason");
    p.af("review", "resolve", "R-001", "--wontfix", "--reason", "temporary");

    const status = p.af("status").out;
    expect(status).toMatch(/review: round 2 \(\d{4}-\d\d-\d\d\), 5 open \(5 confirmed, 0 unverified\), 0 resolved, 1 won't fix, 1 rejected as false positives/);
    const progress = p.af("progress").out;
    expect(progress).toMatch(/review findings closed +█+░+ +28% +2\/7 findings/);
    expect(progress).toContain("Open review findings: 5 (4 confirmed critical/high)");
    expect(p.af("progress", "--line").out).toContain("· 5 open finding(s)");

    const verify = p.af("verify");
    expect(verify.code).toBe(1);
    expect(verify.out).toContain("✗ R-003 [critical/security]");
    expect(verify.out).toContain("VERIFY FAILED");

    const report = p.af("review", "report");
    expect(report.code).toBe(1);
    expect(report.out).toContain("Open: 5 (5 confirmed, 0 unverified) · resolved 0 · won't fix 1 · rejected as false positives 1");
    expect(report.out).toContain("- **R-003 · critical · security** `src/todo-list/impl.ts:27` possible hard-coded secret _(static check)_");
    expect(report.out).toContain("  - Verified: read it");
    expect(await p.exists(".architect/REVIEW.md")).toBe(true);

    // revert everything: check findings close themselves, the reviewer finding stays until resolved
    sh(p.dir, "git", "checkout", "-q", ".");
    rmSync(join(p.dir, "src/todo-list/extra.ts"));
    const round = p.af("review").out;
    expect(round).toContain("Nothing to review.");
    expect(round).toMatch(/Resolved \(reverted, no longer detected\): R-002, R-003, R-004, R-005/);
    expect(round).toContain("Still open: 1");
    p.af("review", "resolve", "R-007");
    expect(p.af("verify").out).toContain("✓ no open findings");
    expect(p.af("progress").out).toMatch(/review findings closed +█{20} 100%/);
  });

  test("after a commit, files that left the diff keep their findings", async () => {
    const p = await repo();
    await p.write("src/todo-list/impl.ts", (await p.read("src/todo-list/impl.ts")) + `\nexport const t = () => Date.now();\n`);
    expect(p.af("review").out).toContain("hidden dependency");
    commitAll(p.dir, "commit it");
    p.af("review");
    expect(p.af("review", "report").out).toContain("hidden dependency: inject a clock");
    // reviewing the branch range finds it again and doesn't duplicate it
    expect(p.af("review", "--base", "HEAD~1").out).toContain("Static checks: 0 new finding(s)");
  });

  test("--base covers committed and uncommitted changes; --staged only the index", async () => {
    const p = await repo();
    sh(p.dir, "git", "checkout", "-qb", "feature");
    await p.write("src/task/a.ts", "export const a = 1;\n");
    commitAll(p.dir);
    await p.write("src/task/b.ts", "export const b = 2;\n");
    const base = p.af("review", "--base", "main").out;
    expect(base).toContain("changes since main");
    expect(base).toContain("A src/task/a.ts");
    expect(base).toContain("A src/task/b.ts");
    await p.write("src/task/c.ts", "export const c = 3;\n");
    sh(p.dir, "git", "add", "src/task/c.ts");
    const staged = p.af("review", "--staged").out;
    expect(staged).toContain("staged changes · 1 file(s)");
    expect(staged).not.toContain("b.ts");
  });

  test("project review rules and related decisions are part of the brief", async () => {
    const p = await repo();
    await p.write(".architect/review-rules.md", "# Review rules\n<!-- note -->\n- No raw SQL in features.\n");
    await p.write(".architect/decisions.md", "# Decision log\n\n## D-001 · 2026-12-01 · todo-list keeps tasks sorted\nModules: todo-list\n\n## D-002 · 2026-12-02 · clock uses UTC\nModules: clock\n");
    await p.write("src/todo-list/impl.ts", (await p.read("src/todo-list/impl.ts")) + "\nexport const n = 1;\n");
    const brief = p.af("review").out;
    expect(brief).toContain("- No raw SQL in features.");
    expect(brief).toContain("D-001 · 2026-12-01 · todo-list keeps tasks sorted");
    expect(brief).not.toContain("D-002");
  });
});

describe("af review without a blueprint", () => {
  test("any git repository: changed lines, static checks, findings stored in .architect/", async () => {
    const dir = mkdtempSync(join(tmpdir(), "af-review-plain-"));
    await Bun.write(join(dir, "package.json"), "{}");
    await Bun.write(join(dir, "src/a.ts"), "export const a = 1;\n");
    sh(dir, "git", "init", "-q");
    commitAll(dir);
    await Bun.write(join(dir, "src/a.ts"), `export const a = 1;\nexport const password = "hunter2hunter2";\ndebugger;\n`);
    const r = sh(dir, "bun", AF, "review");
    expect(r.out).toContain("Review round 1 · uncommitted changes (vs HEAD) · 1 file(s), +2 −0");
    expect(r.out).toContain("R-001 [critical/security] src/a.ts:2: possible hard-coded secret");
    expect(r.out).toContain("R-002 [low/maintainability] src/a.ts:3: debug output left in");
    expect(await Bun.file(join(dir, ".architect/review.json")).exists()).toBe(true);
    expect(await Bun.file(join(dir, ".architect/blueprint.json")).exists()).toBe(false);
  });

  test("not a git repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "af-review-nogit-"));
    expect(sh(dir, "bun", AF, "review").out).toContain("Not a git repository");
  });
});
