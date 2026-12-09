/**
 * Checks a blueprint against templates/blueprint.schema.json. Small and dependency-free: it covers
 * what the schema uses for shape ($ref, type, const, enum, properties, additionalProperties, items).
 * Required fields, id patterns and cross-references are checked by validateStructure, with better messages.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Issues } from "./blueprint";

export const SCHEMA_FILE = "blueprint.schema.json";
export const SCHEMA_PATH = join(import.meta.dir, "..", "..", "templates", SCHEMA_FILE);

type Schema = {
  $ref?: string;
  type?: string;
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  items?: Schema;
};

let cached: (Schema & { $defs: Record<string, Schema> }) | null = null;
const schema = () => (cached ??= JSON.parse(readFileSync(SCHEMA_PATH, "utf8")));

const typeOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const typeOk = (want: string, got: string) => want === got || (want === "number" && got === "integer");

/** Where a value sits, for messages: modules[todo-list].api[add].signature */
const step = (path: string, key: string | number, value: unknown) => {
  if (typeof key === "string") return path ? `${path}.${key}` : key;
  const id = value && typeof value === "object" ? ((value as { id?: unknown; name?: unknown }).id ?? (value as { name?: unknown }).name) : undefined;
  return `${path}[${typeof id === "string" ? id : key}]`;
};

export function checkSchema(bp: unknown): Issues {
  // runtime-only fields (a workspace's external modules and shared libraries) are never saved
  if (bp && typeof bp === "object" && ("externals" in bp || "sharedLibraries" in bp)) {
    const { externals: _e, sharedLibraries: _s, ...saved } = bp as Record<string, unknown>;
    bp = saved;
  }
  const root = schema();
  const errors: string[] = [];
  const warnings: string[] = [];
  const walk = (v: unknown, s: Schema, path: string) => {
    while (s.$ref) s = root.$defs[s.$ref.replace("#/$defs/", "")]!;
    const at = path || "blueprint";
    if (s.const !== undefined && v !== s.const) return errors.push(`${at} must be ${JSON.stringify(s.const)}`);
    if (s.type && !typeOk(s.type, typeOf(v))) return errors.push(`${at} must be ${/^[aeiou]/.test(s.type) ? "an" : "a"} ${s.type}, not ${typeOf(v)}`);
    if (s.enum && !s.enum.includes(v)) return errors.push(`${at} is ${JSON.stringify(v)}; expected one of ${s.enum.map((x) => JSON.stringify(x)).join(", ")}`);
    if (Array.isArray(v) && s.items) v.forEach((x, i) => walk(x, s.items!, step(path, i, x)));
    if (typeOf(v) !== "object") return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const sub = s.properties?.[k] ?? (typeof s.additionalProperties === "object" ? s.additionalProperties : undefined);
      if (sub) walk(x, sub, step(path, k, x));
      else if (s.additionalProperties === false) {
        const known = Object.keys(s.properties ?? {});
        const near = known.find((n) => n.toLowerCase().startsWith(k.toLowerCase().slice(0, 4)));
        warnings.push(`${at}: unknown field "${k}" is ignored${near ? ` (did you mean "${near}"?)` : ""}`);
      }
    }
  };
  walk(bp, root, "");
  return { errors, warnings };
}
