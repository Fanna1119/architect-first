/**
 * Language adapter registry. To add a language/framework:
 *   1. create ./<id>.ts exporting a LanguageAdapter (see ./types.ts, ./README.md)
 *   2. add it to ADAPTERS below
 *   3. run `bun test`: the conformance suite runs against every registered adapter
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Blueprint } from "../blueprint";
import type { LanguageAdapter } from "./types";
import { rust } from "./rust";
import { typescript } from "./typescript";
import { typescriptFeature } from "./typescript-feature";

export const ADAPTERS: readonly LanguageAdapter[] = [typescript, rust, typescriptFeature];

export const findAdapter = (id: string | undefined) => ADAPTERS.find((a) => a.id === id);

/** Adapters whose marker files (tsconfig.json, Cargo.toml…) exist in `root` */
export const detectAdapters = (root: string) => ADAPTERS.filter((a) => a.detect.some((f) => existsSync(join(root, f))));

export function adapterFor(bp: Blueprint): LanguageAdapter {
  const a = findAdapter(bp.config?.language);
  if (!a)
    throw new Error(
      `Unknown config.language "${bp.config?.language}". Available: ${ADAPTERS.map((x) => x.id).join(", ")}`,
    );
  return a;
}

export type { LanguageAdapter, ModuleFileNames } from "./types";
