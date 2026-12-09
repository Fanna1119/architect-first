/** The generated Kotlin compiles (kotlinc), contract gaps are compile errors, and Gradle detection works */
import { describe, test, expect } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { providesImport } from "../examples/languages/kotlin/adapter";
import { ROOT, project, afEnv } from "./helpers";

// a kotlinc on PATH, else the one bundled with Android Studio (with its JDK)
const STUDIO = "/Applications/Android Studio.app/Contents";
const bundled = existsSync(`${STUDIO}/plugins/Kotlin/kotlinc/bin/kotlinc`);
const kotlinc = Bun.which("kotlinc") ?? (bundled ? `${STUDIO}/plugins/Kotlin/kotlinc/bin/kotlinc` : null);
const env = { ...process.env, ...(bundled ? { JAVA_HOME: `${STUDIO}/jbr/Contents/Home` } : {}) };
const junit = kotlinc ? [...new Bun.Glob("caches/modules-2/files-2.1/junit/junit/4.*/*/junit-4.*.jar").scanSync({ cwd: `${process.env.HOME}/.gradle`, absolute: true, dot: true })].find((j) => !/sources|javadoc/.test(j)) : undefined;

const compile = async (dir: string) => {
  const files = [...new Bun.Glob("app/**/*.kt").scanSync({ cwd: dir })];
  const r = Bun.spawnSync([kotlinc!, "-cp", junit!, "-d", join(dir, "out"), ...files], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

describe.skipIf(!kotlinc || !junit)("kotlin: generated code compiles", () => {
  test("every stub and test todo compiles; a missing member or wrong signature does not", async () => {
    const p = await project("kotlin");
    expect(p.af("approve").code).toBe(0);
    expect(p.af("scaffold").code).toBe(0);
    const ok = await compile(p.dir);
    expect(ok.out).not.toContain("error:");
    expect(ok.code).toBe(0);

    const file = "app/src/main/kotlin/com/example/app/task/Impl.kt";
    await p.write(file, (await p.read(file)).replace("fun newTask(", "fun renamed("));
    expect((await compile(p.dir)).out).toContain("newTask");
  }, 300_000);
});

describe("kotlin: project detection and Maven imports", () => {
  test("af init reads the Android namespace", async () => {
    const dir = mkdtempSync(join(tmpdir(), "af-android-"));
    await Bun.write(join(dir, "settings.gradle.kts"), 'include(":app")\n');
    await Bun.write(join(dir, "app/build.gradle.kts"), 'android {\n    namespace = "nl.acme.notes"\n}\n');
    await Bun.write(join(dir, "app/src/main/java/nl/acme/notes/MainActivity.kt"), "package nl.acme.notes\n");
    const r = Bun.spawnSync(["bun", join(ROOT, "skill/scripts/af.ts"), "init"], { cwd: dir, env: afEnv });
    expect(r.stdout.toString()).toContain("language: kotlin");
    const { config } = await Bun.file(join(dir, ".architect/blueprint.json")).json();
    expect(config.srcRoot).toBe("app/src/main/java/nl/acme/notes");
    expect(config.flowTests).toBe("app/src/test/java/nl/acme/notes/FlowsTest.kt");
  });

  test("an approved Maven library covers its import packages", () => {
    expect(providesImport("com.squareup.retrofit2:retrofit", "retrofit2.Retrofit")).toBe(true);
    expect(providesImport("org.jetbrains.kotlinx:kotlinx-coroutines-core", "kotlinx.coroutines.flow.Flow")).toBe(true);
    expect(providesImport("androidx.room:room-runtime", "androidx.room.Dao")).toBe(true);
    expect(providesImport("io.coil-kt:coil-compose", "coil.compose.AsyncImage")).toBe(true);
    expect(providesImport("com.squareup.retrofit2:retrofit", "okhttp3.OkHttpClient")).toBe(false);
    expect(providesImport("androidx.room:room-runtime", "androidx.compose.runtime.Composable")).toBe(false);
  });
});
