import { join } from "node:path";
import { type Blueprint, type Module, apiOf, camel, getModule, hasApi, injectedDeps, kindOf, normPkg, pascal } from "../../scripts/lib/blueprint";
import {
  ES_ENTRYPOINTS,
  ES_SIDE_EFFECTS,
  esPackageOf,
  esContextNotes,
  hasEsFlowBlock,
  pendingEsCases,
  renderEsFlowBlock,
  renderEsFlowFile,
  GENERATED_HEADER,
  apiDocLines,
  contractImports,
  countEsTodos,
  depSpecifier,
  depType,
  ext,
  extractEsImports,
  fakeable,
  hasDescribe,
  hasTesting,
  isAsync,
  isEsTestFile,
  jsdoc,
  localSpecifier,
  missingMembers,
  moduleDocLines,
  plan,
  renderDescribe,
  renderTestFile,
  serviceStubMember,
  stubThrow,
  tsWorkspace,
  validateSignatures,
} from "./common";
import type { LanguageAdapter } from "../../scripts/lib/languages/types";

const EXT = "";

function renderContract(bp: Blueprint, m: Module): string {
  if (kindOf(m) === "composition") return renderComposition(bp, m);
  const P = pascal(m.id);
  const e = ext(bp, EXT);
  const kind = kindOf(m);
  const isLib = kind === "library" && hasApi(m);
  let out = GENERATED_HEADER + "\n";
  const imports = contractImports(bp, m);
  for (const [d, names] of imports)
    out += `import type { ${names.join(", ")} } from "${depSpecifier(bp, m, getModule(bp, d)!, "contract", e)}";\n`;
  if (isLib) out += `import type * as __impl from "${localSpecifier("impl", e)}";\n`;
  if (imports.length || isLib) out += "\n";

  out += jsdoc("", moduleDocLines(m)) + "\n";

  for (const t of m.types ?? []) out += jsdoc("", [t.doc]) + `export type ${t.name} = ${t.definition};\n\n`;

  for (const er of m.errors ?? [])
    out +=
      jsdoc("", [er.doc]) +
      `export class ${er.name} extends Error {\n` +
      `  constructor(message?: string) {\n    super(message);\n    this.name = "${er.name}";\n  }\n}\n\n`;

  if (m.events?.length) {
    out += `/** Events emitted by ${m.id}: name → payload */\nexport interface ${P}Events {\n`;
    for (const ev of m.events) out += jsdoc("  ", [ev.doc]) + `  ${JSON.stringify(ev.name)}: ${ev.payload};\n`;
    out += "}\n\n";
  }

  if (m.implements) {
    out += `/** ${m.id} implements the [${m.implements}] port */\nexport type ${P}Api = ${pascal(m.implements)}Api;\n\n`;
  } else if (hasApi(m)) {
    if (kind === "port") out += `/** Port: an interface with no implementation here. Implemented by modules declaring implements: "${m.id}". */\n`;
    out += `export interface ${P}Api {\n`;
    for (const a of m.api!) out += jsdoc("  ", apiDocLines(a)) + `  ${a.name}: ${a.signature};\n`;
    out += "}\n\n";
  }

  if (kind === "service" && apiOf(bp, m).length) {
    const deps = injectedDeps(bp, m);
    out += `/** Dependencies injected into create${P}(). Tests pass fakes (see testing). */\n`;
    if (deps.length === 0) out += `export type ${P}Deps = Record<string, never>;\n`;
    else out += `export interface ${P}Deps {\n${deps.map((d) => `  ${camel(d.id)}: ${depType(m, d)};\n`).join("")}}\n`;
  } else if (isLib) {
    out += `/** Compile-time check: impl.ts must export every ${P}Api member */\n`;
    out += `type __AssertImpl<T extends ${P}Api> = T;\nexport type __${P}ImplCheck = __AssertImpl<typeof __impl>;\n`;
  }
  return out.trimEnd() + "\n";
}

function renderComposition(bp: Blueprint, m: Module): string {
  const P = pascal(m.id);
  const e = ext(bp, EXT);
  const all = plan(bp, m);
  const inputs = all.filter((s) => s.external);
  const slots = all.filter((s) => !s.external);
  const mods = [...new Map(all.map((s) => [s.module.id, s])).values()].sort((a, b) => a.module.id.localeCompare(b.module.id));
  let out = GENERATED_HEADER + "\n";
  for (const { module: t, external } of mods) {
    out += `import type { ${pascal(t.id)}Api } from "${depSpecifier(bp, m, t, "contract", e)}";\n`;
    if (!external) out += `import { create${pascal(t.id)} } from "${depSpecifier(bp, m, t, "index", e)}";\n`;
  }
  out += "\n" + jsdoc("", [`Composition root: ${m.responsibility}`, "The only place where factories are called and ports are bound to implementations."]) + "\n";
  out += `export interface ${P}Container {\n`;
  for (const s of slots)
    out += `${s.port ? `  /** [${s.port.id}] port → [${s.module.id}] */\n` : ""}  ${s.key}: ${pascal(s.module.id)}Api;\n`;
  out += "}\n\n";
  if (inputs.length) {
    out += jsdoc("", ["Services built by other subsystems' composition roots, passed in by whoever wires the subsystems together."]);
    out += `export interface ${P}External {\n`;
    for (const s of inputs) out += `  /** [${s.module.id}] */\n  ${s.key}: ${pascal(s.module.id)}Api;\n`;
    out += "}\n\n";
  }
  out += jsdoc("", ["Wire every service. Pass overrides to swap any instance (tests, other environments)."]);
  out += inputs.length
    ? `export function compose${P}(external: ${P}External, overrides: Partial<${P}Container> = {}): ${P}Container {\n` +
      `  const { ${inputs.map((s) => s.key).join(", ")} } = external;\n`
    : `export function compose${P}(overrides: Partial<${P}Container> = {}): ${P}Container {\n`;
  for (const s of slots)
    out += `  const ${s.key} = overrides.${s.key} ?? create${pascal(s.module.id)}({${s.deps.length ? ` ${s.deps.join(", ")} ` : ""}});\n`;
  out += `  return { ${slots.map((s) => s.key).join(", ")} };\n}\n`;
  return out;
}

function renderTesting(bp: Blueprint, m: Module): string | null {
  if (!hasTesting(bp, m)) return null;
  const P = pascal(m.id);
  const e = ext(bp, EXT);
  const deps = injectedDeps(bp, m);
  const isService = kindOf(m) === "service";
  let out = GENERATED_HEADER + "\n";
  const own = [...(fakeable(bp, m) ? [`${P}Api`] : []), ...(isService ? [`${P}Deps`] : [])];
  out += `import type { ${own.join(", ")} } from "${localSpecifier("contract", e)}";\n`;
  for (const d of deps) out += `import { fake${pascal(d.id)} } from "${depSpecifier(bp, m, d, "testing", e)}";\n`;
  out += `\nconst notStubbed = (fn: string) => (): never => {\n  throw new Error(\`fake \${fn} was called but not stubbed\`);\n};\n\n`;
  if (fakeable(bp, m)) {
    out += jsdoc("", [`Fake ${P}Api for consumers' tests. Every member throws unless overridden.`]);
    out += `export function fake${P}(overrides: Partial<${P}Api> = {}): ${P}Api {\n  return {\n`;
    for (const a of apiOf(bp, m)) out += `    ${a.name}: notStubbed("${m.id}.${a.name}"),\n`;
    out += "    ...overrides,\n  };\n}\n\n";
  }
  if (isService) {
    out += jsdoc("", [`Fake dependencies for testing create${P}() in isolation.`]);
    if (deps.length === 0) out += `export function fake${P}Deps(): ${P}Deps {\n  return {};\n}\n`;
    else {
      out += `export function fake${P}Deps(overrides: Partial<${P}Deps> = {}): ${P}Deps {\n  return {\n`;
      for (const d of deps) out += `    ${camel(d.id)}: fake${pascal(d.id)}(),\n`;
      out += "    ...overrides,\n  };\n}\n";
    }
  }
  if (!fakeable(bp, m) && !isService) out += "export {};\n";
  return out.trimEnd() + "\n";
}

function renderImpl(bp: Blueprint, m: Module): string | null {
  const kind = kindOf(m);
  const api = apiOf(bp, m);
  if (kind === "port" || kind === "composition" || !api.length) return null;
  const P = pascal(m.id);
  const contract = localSpecifier("contract", ext(bp, EXT));
  if (kind === "service") {
    let out = `import type { ${P}Api, ${P}Deps } from "${contract}";\n\n`;
    out += `export function create${P}(deps: ${P}Deps): ${P}Api {\n  return {\n`;
    for (const a of api) out += serviceStubMember(m, a);
    return out + "  };\n}\n";
  }
  let out = `import type { ${P}Api } from "${contract}";\n\n`;
  for (const a of api)
    out +=
      `// ${a.signature}\n` +
      `export const ${a.name}: ${P}Api["${a.name}"] = ${isAsync(a.signature) ? "async " : ""}() => {\n` +
      `  ${stubThrow(m, a.name)}\n};\n\n`;
  return out.trimEnd() + "\n";
}

function renderIndex(bp: Blueprint, m: Module): string {
  const e = ext(bp, EXT);
  const kind = kindOf(m);
  let out = `// Public surface of ${m.id}. Other modules may import only from here (or contract).\n`;
  out += `export * from "${localSpecifier("contract", e)}";\n`;
  if (kind === "service" && apiOf(bp, m).length) out += `export { create${pascal(m.id)} } from "${localSpecifier("impl", e)}";\n`;
  if (kind === "library" && hasApi(m)) out += `export { ${m.api!.map((a) => a.name).join(", ")} } from "${localSpecifier("impl", e)}";\n`;
  return out;
}

export const typescript: LanguageAdapter = {
  id: "typescript",
  detect: ["tsconfig.json", "package.json"],
  registry: "npm",
  packageOf: esPackageOf,
  async declaredPackages(root) {
    const f = Bun.file(join(root, "package.json"));
    if (!(await f.exists())) return null;
    const pkg = await f.json().catch(() => null);
    if (!pkg) return null;
    const tables = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
    return new Set(tables.flatMap((t) => Object.keys(pkg[t] ?? {})).map(normPkg));
  },
  description: "TypeScript (ESM). Contracts as types + interfaces; impl completeness and wiring enforced by tsc.",
  defaults: {
    srcRoot: "src",
    testFramework: "bun",
    importExtension: "",
    commands: { typecheck: "bunx tsc --noEmit", test: "bun test" },
  },
  fileNames: { contract: "contract.ts", impl: "impl.ts", index: "index.ts", test: "impl.test.ts", testing: "testing.ts" },
  sourceGlob: "**/*.{ts,tsx,mts,cts}",
  isTestFile: isEsTestFile,
  publicEntrypoints: ES_ENTRYPOINTS,
  sideEffectPatterns: ES_SIDE_EFFECTS,
  validateModule: validateSignatures,
  renderContract,
  renderImpl,
  renderIndex,
  renderTest: renderTestFile,
  renderTesting,
  renderTestBlock: (_bp, m, fn) => renderDescribe(m, fn),
  hasTestBlock: hasDescribe,
  pendingCases: pendingEsCases,
  missingImplMembers: missingMembers,
  countTodos: countEsTodos,
  extractImports: extractEsImports,
  flowTestFile: "tests/flows.test.ts",
  renderFlowFile: renderEsFlowFile,
  renderFlowBlock: (_bp, f) => renderEsFlowBlock(f),
  hasFlowBlock: hasEsFlowBlock,
  contextNotes: esContextNotes,
  workspace: tsWorkspace,
};
