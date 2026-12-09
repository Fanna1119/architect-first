import { join } from "node:path";
import { type Blueprint, type Issues, type Module, modulePath, validateStructure } from "./blueprint";
import { checkSchema } from "./schema";
import { ADAPTERS, adapterFor, findAdapter } from "./languages";

/** Full validation: language-independent structure + the configured adapter's checks */
export function validate(bp: Blueprint): Issues {
  const shape = checkSchema(bp);
  const issues = validateStructure(bp);
  issues.errors.unshift(...shape.errors);
  issues.warnings.unshift(...shape.warnings);
  const adapter = findAdapter(bp.config?.language);
  if (!adapter) {
    issues.errors.push(
      `config.language "${bp.config?.language}" has no adapter. Available: ${ADAPTERS.map((a) => a.id).join(", ")}`,
    );
    return issues;
  }
  for (const m of bp.modules ?? []) {
    const r = adapter.validateModule?.(bp, m);
    if (r) {
      issues.errors.push(...r.errors);
      issues.warnings.push(...r.warnings);
    }
  }
  return issues;
}

/** Project-relative paths of a module's directory and managed files */
export function moduleFiles(bp: Blueprint, m: Module) {
  const dir = modulePath(bp, m);
  const lang = adapterFor(bp);
  const n = lang.fileNames;
  const testDir = lang.testDir?.(dir) ?? dir;
  return {
    dir,
    contract: join(dir, n.contract),
    impl: join(dir, n.impl),
    index: join(dir, n.index),
    test: join(testDir, n.test),
    testing: join(testDir, n.testing),
  };
}
