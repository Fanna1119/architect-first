/** af module show / set: read and edit one module without reading the whole blueprint */
import { describe, test, expect } from "bun:test";
import { mod, project } from "./helpers";

describe("af module show / set", () => {
  test("show prints one module as JSON", async () => {
    const p = await project();
    const r = p.af("module", "show", "clock");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual(mod(await p.blueprint(), "clock"));
    expect(p.af("module", "show", "nope").out).toContain('Unknown module "nope"');
  });

  test("set changes one field: JSON values, plain text, null removes", async () => {
    const p = await project();
    p.af("reopen", "clock", "--reason", "test");
    expect(p.af("module", "set", "clock", "invariants", '["never goes backwards"]').code).toBe(0);
    expect(p.af("module", "set", "clock", "responsibility", "Tells", "the", "time.").code).toBe(0);
    let clock = mod(await p.blueprint(), "clock");
    expect(clock.invariants).toEqual(["never goes backwards"]);
    expect(clock.responsibility).toBe("Tells the time.");
    expect(p.af("module", "set", "clock", "invariants", "null").code).toBe(0);
    clock = mod(await p.blueprint(), "clock");
    expect(clock.invariants).toBeUndefined();
  });

  test("set is validated and respects approval", async () => {
    const p = await project();
    // approved: the contract can't change, other fields can
    const contract = p.af("module", "set", "clock", "api", "[]");
    expect(contract.code).toBe(1);
    expect(contract.out).toContain('[clock] is approved and this changes its contract. Run `af reopen clock --reason "…"` first.');
    expect(p.af("module", "set", "clock", "responsibility", "Current time, injected.").code).toBe(0);
    expect(p.af("module", "set", "clock", "status", '"draft"').out).toContain('"status" can\'t be set here');
    expect(p.af("module", "set", "clock", "id", '"time"').out).toContain('"id" can\'t be set here');
    // a draft change that adds a validation error isn't saved
    p.af("reopen", "clock", "--reason", "test");
    const bad = p.af("module", "set", "clock", "dependsOn", '["nope"]');
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('[clock] depends on unknown module "nope"');
    expect(mod(await p.blueprint(), "clock").dependsOn).toBeUndefined();
  });

  test("set --file replaces the module with an edited copy of show", async () => {
    const p = await project();
    p.af("reopen", "clock", "--reason", "test");
    const shown = JSON.parse(p.af("module", "show", "clock").out);
    await p.write("clock.json", JSON.stringify({ ...shown, invariants: ["never goes backwards"] }, null, 2));
    const r = p.af("module", "set", "clock", "--file", "clock.json");
    expect(r.code).toBe(0);
    expect(mod(await p.blueprint(), "clock").invariants).toEqual(["never goes backwards"]);
    await p.write("clock.json", JSON.stringify({ ...shown, id: "time" }));
    expect(p.af("module", "set", "clock", "--file", "clock.json").out).toContain('"id" can\'t change here');
    await p.write("clock.json", "{ broken");
    expect(p.af("module", "set", "clock", "--file", "clock.json").code).toBe(1);
  });
});
