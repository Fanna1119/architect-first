import { existsSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Blueprint } from "../skill/scripts/lib/blueprint";

export const ROOT = join(import.meta.dir, "..");
const AF = join(ROOT, "skill/scripts/af.ts");
/**
 * Stands in for ~/.architect-first in every af run, so tests never see the machine's own adapters.
 * Its languages/ holds the example user adapters (kotlin, typescript-feature).
 */
export const USER_HOME = join(ROOT, "examples");
process.env.ARCHITECT_FIRST_HOME = USER_HOME;
/** Environment for spawning af (Bun.spawn doesn't see later changes to process.env) */
export const afEnv = { ...process.env, ARCHITECT_FIRST_HOME: USER_HOME };
/** The language's own example blueprint if there is one (signatures are in the target language's syntax) */
export const exampleFor = (language: string) =>
  [join(ROOT, "skill/languages", language, "example.json"), join(USER_HOME, "languages", language, "example.json")].find((f) => existsSync(f)) ??
  join(ROOT, "skill/languages/typescript/example.json");

/** A throwaway project directory with the example blueprint in the given language */
export async function project(language = "typescript") {
  const dir = mkdtempSync(join(tmpdir(), `af-${language}-`));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  const p = {
    dir,
    af(...args: string[]) {
      const r = Bun.spawnSync(["bun", AF, ...args], { cwd: dir, stdout: "pipe", stderr: "pipe", env: afEnv });
      return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
    },
    tsc() {
      const r = Bun.spawnSync(["bunx", "tsc", "--noEmit"], { cwd: dir, stdout: "pipe", stderr: "pipe" });
      return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
    },
    read: (path: string) => Bun.file(join(dir, path)).text(),
    exists: (path: string) => Bun.file(join(dir, path)).exists(),
    write: (path: string, text: string) => Bun.write(join(dir, path), text),
    async blueprint(): Promise<Blueprint> {
      return Bun.file(join(dir, ".architect/blueprint.json")).json();
    },
    setBlueprint: (bp: Blueprint) => Bun.write(join(dir, ".architect/blueprint.json"), JSON.stringify(bp, null, 2)),
  };
  const init = p.af("init", "t", "--language", language);
  if (init.code !== 0) throw new Error(init.out);
  // keep the language defaults from init, take modules from the example
  const bp = await p.blueprint();
  const example = (await Bun.file(exampleFor(language)).json()) as Blueprint;
  await p.setBlueprint({ ...example, config: { ...bp.config } });
  return p;
}

export const mod = (bp: Blueprint, id: string) => bp.modules.find((m) => m.id === id)!;
