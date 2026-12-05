/** Rust adapter: the generated crate must compile, and gaps must be compiler errors. Skipped without cargo. */
import { describe, test, expect } from "bun:test";
import { mod, project } from "./helpers";

const hasCargo = Bun.which("cargo") !== null;
const CARGO_TOML = `[package]\nname = "af_example"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n`;

async function setup() {
  const p = await project("rust");
  await p.write("Cargo.toml", CARGO_TOML);
  const cargo = (...args: string[]) => {
    const r = Bun.spawnSync(["cargo", ...args], { cwd: p.dir, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  return { ...p, cargo };
}

describe.skipIf(!hasCargo)("rust: cargo", () => {
  test("scaffolded crate compiles and its pending tests are ignored; verify --run passes", async () => {
    const p = await setup();
    expect(p.af("scaffold").code).toBe(0);
    const check = p.cargo("check", "--all-targets");
    expect(check.out).not.toContain("error");
    expect(check.code).toBe(0);
    const t = p.cargo("test");
    expect(t.out).toMatch(/0 failed; 27 ignored/);
    expect(p.af("verify", "--run").out).toContain("VERIFY OK");
  }, 120_000);

  test("missing trait method and missing library function are compile errors", async () => {
    const p = await setup();
    p.af("scaffold");
    const bp = await p.blueprint();
    mod(bp, "todo-list").api!.push({ name: "remove", signature: "(id: &TaskId)", doc: "Delete" });
    mod(bp, "task").api!.push({ name: "reopen_task", signature: "(task: &Task) -> Task", doc: "Reopen" });
    await p.setBlueprint(bp);
    p.af("scaffold");
    const r = p.cargo("check");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("not all trait items implemented, missing: `remove`");
    expect(r.out).toMatch(/cannot find value `reopen_task`[\s\S]*src\/task\/contract\.rs/);
  }, 120_000);

  test("fakes and composition root work at runtime (DI in practice)", async () => {
    const p = await setup();
    p.af("scaffold");
    await p.write("src/app/mod.rs", (await p.read("src/app/mod.rs")) + "\n#[cfg(test)]\nmod di_tests;\n");
    await p.write(
      "src/app/di_tests.rs",
      `use super::*;
use crate::clock::testing::fake_clock;
use crate::clock::ClockApi;
use crate::todo_list::testing::fake_todo_list_deps;
use crate::todo_list::TodoListDeps;
use std::sync::Arc;
use std::time::UNIX_EPOCH;

#[test]
fn a_fake_returns_the_stub() {
    assert_eq!(fake_clock().on_now(|| UNIX_EPOCH).now(), UNIX_EPOCH);
}

#[test]
#[should_panic(expected = "fake clock.now was called but not stubbed")]
fn an_unstubbed_fake_panics() {
    fake_clock().now();
}

#[test]
fn fake_deps_accept_overrides() {
    let clock: Arc<dyn ClockApi> = Arc::new(fake_clock().on_now(|| UNIX_EPOCH));
    let deps = TodoListDeps { clock, ..fake_todo_list_deps() };
    assert_eq!(deps.clock.now(), UNIX_EPOCH);
}

#[test]
#[should_panic(expected = "todo-list called events.on, which is not in its uses for events (blueprint)")]
fn fake_deps_enforce_uses() {
    use crate::events::{EventPayload, EventsApi};
    let deps = fake_todo_list_deps();
    deps.events.on("task.added", Arc::new(|_: &EventPayload| {}));
}

#[test]
fn composition_root_wires_everything_and_honours_overrides() {
    let clock: Arc<dyn ClockApi> = Arc::new(fake_clock().on_now(|| UNIX_EPOCH));
    let app = compose_app(AppOverrides { clock: Some(clock), ..Default::default() });
    assert_eq!(app.clock.now(), UNIX_EPOCH);
}
`,
    );
    const r = p.cargo("test", "app::di_tests");
    expect(r.out).toContain("5 passed; 0 failed");
    expect(r.code).toBe(0);
  }, 120_000);
});
