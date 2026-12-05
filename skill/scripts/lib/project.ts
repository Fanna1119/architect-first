import { join } from "node:path";
import { type Blueprint, type Issues, type Module, modulePath, validateStructure } from "./blueprint";
import { ADAPTERS, adapterFor, findAdapter } from "./languages";

/** Full validation: language-independent structure + the configured adapter's checks */
export function validate(bp: Blueprint): Issues {
  const issues = validateStructure(bp);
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
  const n = adapterFor(bp).fileNames;
  return {
    dir,
    contract: join(dir, n.contract),
    impl: join(dir, n.impl),
    index: join(dir, n.index),
    test: join(dir, n.test),
    testing: join(dir, n.testing),
  };
}
