/**
 * What project and user adapters get from `import … from "architect-first"`:
 * the blueprint helpers, the adapter types, and the built-in adapters (to extend with `...typescript`)
 * with their helpers. At runtime `af` serves this as a virtual module (see ./index.ts);
 * in this repo, tsconfig "paths" points the same name here for type checking.
 */
export * from "../blueprint";
export type * from "./types";
export * from "../../../languages/typescript/common";
export { typescript } from "../../../languages/typescript/adapter";
export * from "../../../languages/rust/adapter";
