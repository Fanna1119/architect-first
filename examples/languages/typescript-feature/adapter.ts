/**
 * typescript-feature: TypeScript for Django-style "feature app" layouts
 * (TanStack Start, Next.js server actions, Remix…), where a module folder like
 * `src/features/<app>/server/` already uses `index.ts` for framework entry
 * points (server functions, route handlers) and keeps logic in `service.ts`.
 *
 * Same contracts, rules and fakes as `typescript`; only the file layout differs:
 *
 *   contract.ts                 generated: types, errors, <X>Api, <X>Deps
 *   service.ts                  implementation (create<X>(deps) / library functions)
 *   testing.ts                  generated: fake<X>(), fake<X>Deps()
 *   index.ts                    created only when missing; never overwritten
 *   __tests__/service.test.ts   contract tests (test.todo per behavior)
 *
 * Framework entry files inside a module folder (e.g. `features/* /server/index.ts`)
 * are declared as entry points in `config.entryPoints`, so they belong to no
 * module and may call the composition root. Other modules import only `contract`
 * (or a library's index); the composition root imports factories from `service`.
 */
import { type Blueprint, type Module, kindOf } from "architect-first";
import { typescript } from "architect-first";
import type { LanguageAdapter } from "architect-first";

const IMPL = "service";

/** Point the base adapter's `./impl` / `<dep>/index` factory specifiers at service.ts */
const toLocalImpl = (text: string) => text.replace(/(from "\.\/)impl((?:\.[a-z]+)?")/g, `$1${IMPL}$2`);
const toFactoryImpl = (text: string) =>
  text.replace(/^(import \{ create[A-Z]\w* \} from "[^"]*\/)index((?:\.[a-z]+)?";)$/gm, `$1${IMPL}$2`);

function renderContract(bp: Blueprint, m: Module): string {
  const out = typescript.renderContract(bp, m);
  return kindOf(m) === "composition" ? toFactoryImpl(out) : toLocalImpl(out);
}

export const typescriptFeature: LanguageAdapter = {
  ...typescript,
  id: "typescript-feature",
  // Never auto-detected (it would always tie with `typescript`); choose it with `af init --language typescript-feature`.
  detect: [],
  description:
    "TypeScript, feature-app layout: contract.ts + service.ts (impl) + testing.ts, tests in __tests__/; index.ts left to the framework.",
  defaults: {
    srcRoot: "src",
    testFramework: "vitest",
    importExtension: "",
    commands: { typecheck: "bunx tsc --noEmit", test: "bunx vitest run" },
  },
  fileNames: {
    contract: "contract.ts",
    impl: `${IMPL}.ts`,
    index: "index.ts",
    test: `__tests__/${IMPL}.test.ts`,
    testing: "testing.ts",
  },
  renderContract,
  renderIndex: (bp, m) => toLocalImpl(typescript.renderIndex(bp, m)),
  contextNotes: (bp, m) => [
    ...(typescript.contextNotes?.(bp, m) ?? []),
    "Layout: implement in service.ts; tests in __tests__/service.test.ts. If index.ts holds framework entry points (server functions), it is not part of this module: keep it thin and call the composition root from there.",
  ],
};

export default typescriptFeature;
