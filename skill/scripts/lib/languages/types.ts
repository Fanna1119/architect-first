/**
 * The contract every language/framework adapter implements.
 *
 * The core (blueprint, validation, graph, status, verify, CLI) never touches
 * language syntax. Everything that depends on syntax or file layout goes through
 * this interface. To add a language, implement it in one file in this directory
 * and register it in ./index.ts. See ./README.md.
 */
import type { ApiFn, Blueprint, Config, Flow, Issues, Module } from "../blueprint";
import type { Registry } from "../libs";

export type ModuleFileNames = {
  /** Generated, owned by the blueprint, regenerated on every scaffold */
  contract: string;
  /** Stubs → implementation (created once) */
  impl: string;
  /** Public surface other modules import from (created once) */
  index: string;
  /** Contract tests with one todo per behavior (created once, appended to) */
  test: string;
  /** Generated test doubles (fakes) for injectable modules; regenerated on every scaffold */
  testing: string;
};

export interface LanguageAdapter {
  /** Value used in blueprint `config.language` */
  id: string;
  /** One line, shown by `af languages` */
  description: string;
  /** Files whose presence in the project root identifies this language, for `af init` auto-detection */
  detect: string[];
  /**
   * Package system `af libs` looks up on deps.dev (npm, cargo, pypi, go, maven, nuget, rubygems).
   * Omit it for other ecosystems: `af libs add` then records a library without evidence.
   */
  registry?: Registry;
  /**
   * Third-party package name for an import that didn't resolve to a project file,
   * or null for builtins/standard library (node:fs, std::…).
   */
  packageOf(spec: string): string | null;
  /** Merged into `config` by `af init --language <id>` */
  defaults: Partial<Config>;

  /** Optional: config read from the project by `af init` (e.g. the Gradle namespace), over `defaults` */
  initConfig?(root: string): Partial<Config>;
  /**
   * Optional: where a module's tests and fakes live when not beside its sources, mapping a source
   * directory to its test directory (Gradle: src/main/… → src/test/…).
   */
  testDir?(dir: string): string;
  /** Optional: does approved library `library` provide this import? For ecosystems where names differ (Maven) */
  providesImport?(library: string, spec: string): boolean;

  // ── Files ─────────────────────────────────────────────────────────────
  /** File names created inside each module directory */
  fileNames: ModuleFileNames;
  /** Glob (relative to srcRoot / module dir) for source files this language owns */
  sourceGlob: string;
  isTestFile(path: string): boolean;
  /**
   * Module-relative paths, without extension, that other modules may import.
   * "" means the module directory itself.
   */
  publicEntrypoints: string[];

  // ── Validation ────────────────────────────────────────────────────────
  /** Language-specific checks, e.g. that signatures parse. Errors block scaffold. */
  validateModule?(bp: Blueprint, m: Module): Issues;

  // ── Generation ────────────────────────────────────────────────────────
  // Stubs MUST contain `${STUB_MARKER} <module>.<fn>` (from ../blueprint) so
  // status/next can count them, e.g. throw new Error("NOT_IMPLEMENTED: todo-list.add").
  renderContract(bp: Blueprint, m: Module): string;
  /** null when the module has no API */
  renderImpl(bp: Blueprint, m: Module): string | null;
  renderIndex(bp: Blueprint, m: Module): string;
  /** null when there is nothing to test */
  renderTest(bp: Blueprint, m: Module): string | null;
  /**
   * Generated, blueprint-owned test doubles (null when not applicable):
   * fake<X>(overrides) for services/ports that others inject, and
   * fake<X>Deps(overrides) for testing a service in isolation.
   */
  renderTesting(bp: Blueprint, m: Module): string | null;

  // ── Reconciling user-owned files after the contract grows ──────────────
  /** Test block for one function, appended to an existing test file */
  renderTestBlock(bp: Blueprint, m: Module, fn: ApiFn): string;
  hasTestBlock(testText: string, m: Module, fn: ApiFn): boolean;
  /** API members not yet present in an existing impl file */
  missingImplMembers(bp: Blueprint, implText: string, m: Module): ApiFn[];

  // ── Inspection ────────────────────────────────────────────────────────
  /** Number of pending (todo) tests in a test file */
  countTodos(testText: string): number;
  /** Raw import specifiers in a source file (relative paths, aliases, packages) */
  extractImports(text: string): string[];
  /**
   * Optional: map an import specifier to an absolute path, or null for external
   * packages. Default: relative paths + `config.aliases` (ES-style). Override for
   * languages with non-path imports (Python modules, PHP namespaces, Go packages).
   */
  resolveImport?(spec: string, fromFile: string, root: string, bp: Blueprint): string | null;
  /**
   * Optional: does this import of a service module pull in its runtime implementation
   * (and so bypass injection)? Default: anything not from the contract file. Languages that
   * import named items (Rust) can be precise: only the factory counts.
   */
  isRuntimeServiceImport?(spec: string, service: Module): boolean;
  /**
   * Ambient side effects that hide a dependency (clock, env, randomness, network…).
   * `af verify` warns when they appear outside the lowest layer and composition roots.
   */
  sideEffectPatterns?: { pattern: RegExp; hint: string }[];
  /**
   * Optional project-level generated files (e.g. a Rust crate root declaring every module).
   * Written by scaffold, drift-checked by verify, never reported as orphans. An existing
   * file whose first line differs from the rendered one is treated as user-owned and left alone.
   */
  projectFiles?(bp: Blueprint): { path: string; content: string }[];
  /** Naming used in the `af context` brief. Defaults: create<X>, camelCase dep fields. */
  naming?: {
    factory(id: string): string;
    depField(id: string): string;
    /** How another module is referenced, e.g. `use crate::task::…` */
    importOf(bp: Blueprint, dep: Module): string;
  };
  /**
   * Optional: third-party packages the project manifest declares (e.g. Cargo.toml dependencies),
   * normalized with normPkg. When it returns a set, an import whose root is not in it is left to
   * the compiler (it is a primitive, a local name, or won't build), so it is never reported.
   */
  declaredPackages?(root: string): Promise<Set<string> | null>;
  /** Optional: srcRoot-relative globs of entry points that belong to no module (main.rs, bin/*) */
  entryPoints?: string[];

  // ── End-to-end flows (blueprint.flows) ────────────────────────────────
  /** Default project-relative file for flow tests; `config.flowTests` overrides */
  flowTestFile: string;
  /** The whole flow test file (header + one pending test per flow), written once */
  renderFlowFile(bp: Blueprint, flows: Flow[]): string;
  /** One pending end-to-end test, appended for flows added later */
  renderFlowBlock(bp: Blueprint, flow: Flow): string;
  hasFlowBlock(text: string, flow: Flow): boolean;

  /** Extra adapter-specific lines for the `af context` brief (e.g. how to test with fakes) */
  contextNotes?(bp: Blueprint, m: Module): string[];

  /**
   * Optional: which of `cases` (behaviors of `fn`, or the module's invariants when `fn` is null) still
   * have a pending (todo) test in the module's test file. Used by `af qa` to tell what is already
   * automated. Without it, only module-level todo counts are known.
   */
  pendingCases?(testText: string, m: Module, fn: ApiFn | null, cases: string[]): string[];

  /**
   * Optional: references between workspace subsystems. Use the language's own mechanisms (tsconfig
   * paths, Cargo dependencies and features), never a parallel af-only configuration. Without this
   * hook, references fall back to relative file paths.
   */
  workspace?: WorkspaceSupport;
}

/** A workspace subsystem as the adapter's workspace hooks see it */
export type SubsystemRef = { id: string; path: string };
/** A subsystem this one references: where its code is and the name the consumer imports it by */
export type ProviderLink = SubsystemRef & { srcRoot: string; importName: string };

export interface WorkspaceSupport {
  /**
   * The name other subsystems' code imports `provider` by (a path alias, a crate name), read from the
   * provider's own manifest when there is one. A string starting with "!" is an error explaining why
   * the subsystem can't be referenced yet.
   */
  importName(root: string, provider: SubsystemRef): string;
  /**
   * The build-tool wiring the references need (path aliases, dependencies, a test-utility feature for
   * exported fakes), in the tool's own files. Lists what is missing; with `fix`, adds it where that can
   * be done without losing anything and lists what it added.
   */
  link(root: string, self: SubsystemRef & { bp: Blueprint }, providers: ProviderLink[], fix: boolean): Promise<{ added: string[]; missing: string[] }>;
}
