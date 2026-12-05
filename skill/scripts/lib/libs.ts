/**
 * Library research: registry search + health evidence (stars, last release, archived,
 * deprecated, license). Deterministic lookups so the LLM doesn't burn tokens browsing.
 *
 * Sources (public, no account needed):
 *   npm     registry.npmjs.org, api.npmjs.org (downloads)
 *   crates  crates.io/api/v1 (requires a User-Agent)
 *   GitHub  `gh api` when the gh CLI is logged in (5000 req/h), else api.github.com (60 req/h)
 */
import { DEFAULT_LIBRARY_POLICY, type LibraryPolicy } from "./blueprint";

export type Registry = "npm" | "crates";

export type PackageInfo = {
  name: string;
  registry: Registry;
  found: boolean;
  description?: string;
  version?: string;
  /** ISO date of the latest release */
  lastRelease?: string;
  license?: string;
  /** npm: weekly downloads; crates: downloads in the last 90 days */
  downloads?: number;
  deprecated?: string | null;
  repository?: string;
  /** TypeScript types bundled (npm only) */
  types?: "bundled" | "@types" | "none";
  github?: { slug: string; stars: number; pushedAt: string; archived: boolean; openIssues: number; license?: string } | null;
  error?: string;
};

const UA = { "User-Agent": "architect-first-cli (library research)" };

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any | null> {
  try {
    const r = await fetch(url, { headers: { ...UA, Accept: "application/json", ...headers } });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

/** owner/repo from a repository URL (git+https://github.com/o/r.git, github:o/r, …) */
export function githubSlug(url: string | undefined): string | null {
  if (!url) return null;
  const m = /github\.com[/:]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:[/#?].*)?$/.exec(url) ?? /^github:([^/]+)\/(.+)$/.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}

let ghAvailable: boolean | null = null;
async function github(slug: string): Promise<PackageInfo["github"]> {
  if (ghAvailable === null) ghAvailable = Bun.which("gh") !== null && Bun.spawnSync(["gh", "auth", "status"]).exitCode === 0;
  let data: any = null;
  if (ghAvailable) {
    const r = Bun.spawnSync(["gh", "api", `repos/${slug}`], { stdout: "pipe", stderr: "pipe" });
    if (r.exitCode === 0) data = JSON.parse(r.stdout.toString());
  } else data = await getJson(`https://api.github.com/repos/${slug}`, { Accept: "application/vnd.github+json" });
  if (!data) return null;
  return {
    slug,
    stars: data.stargazers_count,
    pushedAt: data.pushed_at,
    archived: !!data.archived,
    openIssues: data.open_issues_count,
    license: data.license?.spdx_id && data.license.spdx_id !== "NOASSERTION" ? data.license.spdx_id : undefined,
  };
}

// ── npm ───────────────────────────────────────────────────────────────────

async function npmInfo(name: string): Promise<PackageInfo> {
  const doc = await getJson(`https://registry.npmjs.org/${name.replace("/", "%2F")}`);
  if (!doc?.["dist-tags"]) return { name, registry: "npm", found: false };
  const latest = doc["dist-tags"].latest;
  const v = doc.versions?.[latest] ?? {};
  const dl = await getJson(`https://api.npmjs.org/downloads/point/last-week/${name}`);
  const repo = typeof v.repository === "string" ? v.repository : (v.repository?.url ?? doc.repository?.url);
  let types: PackageInfo["types"] = v.types || v.typings || v.exports?.["."]?.types ? "bundled" : "none";
  if (types === "none" && !name.startsWith("@types/")) {
    const t = await getJson(`https://registry.npmjs.org/@types%2F${name.replace(/^@/, "").replace("/", "__")}/latest`);
    if (t?.name) types = "@types";
  }
  return {
    name,
    registry: "npm",
    found: true,
    description: v.description ?? doc.description,
    version: latest,
    lastRelease: doc.time?.[latest],
    license: typeof v.license === "string" ? v.license : v.license?.type,
    downloads: dl?.downloads,
    deprecated: v.deprecated ?? null,
    repository: repo,
    types,
    github: githubSlug(repo) ? await github(githubSlug(repo)!) : null,
  };
}

async function npmSearch(query: string, limit: number): Promise<string[]> {
  const r = await getJson(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query)}&size=${limit}`);
  return (r?.objects ?? []).map((o: any) => o.package.name);
}

// ── crates.io ─────────────────────────────────────────────────────────────

async function cratesInfo(name: string): Promise<PackageInfo> {
  const doc = await getJson(`https://crates.io/api/v1/crates/${encodeURIComponent(name)}`);
  if (!doc?.crate) return { name, registry: "crates", found: false };
  const c = doc.crate;
  const version = c.max_stable_version ?? c.newest_version ?? c.max_version;
  const v = (doc.versions ?? []).find((x: any) => x.num === version) ?? doc.versions?.[0] ?? {};
  return {
    name: c.name,
    registry: "crates",
    found: true,
    description: c.description,
    version,
    lastRelease: v.created_at ?? c.updated_at,
    license: v.license,
    downloads: c.recent_downloads,
    deprecated: v.yanked ? "latest version is yanked" : null,
    repository: c.repository,
    github: githubSlug(c.repository) ? await github(githubSlug(c.repository)!) : null,
  };
}

async function cratesSearch(query: string, limit: number): Promise<string[]> {
  const r = await getJson(`https://crates.io/api/v1/crates?q=${encodeURIComponent(query)}&per_page=${limit}&sort=relevance`);
  return (r?.crates ?? []).map((c: any) => c.name);
}

// ── Public API ────────────────────────────────────────────────────────────

export async function packageInfo(registry: Registry, name: string): Promise<PackageInfo> {
  try {
    return registry === "npm" ? await npmInfo(name) : await cratesInfo(name);
  } catch (e) {
    return { name, registry, found: false, error: (e as Error).message };
  }
}

export async function searchPackages(registry: Registry, query: string, limit = 8): Promise<PackageInfo[]> {
  const names = registry === "npm" ? await npmSearch(query, limit) : await cratesSearch(query, limit);
  const infos = await Promise.all(names.map((n) => packageInfo(registry, n)));
  // registry relevance is noisy; adoption is a better first ordering
  return infos.sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0));
}

/** reasons affect the level; notes are context that doesn't (e.g. monorepo stars) */
export type Verdict = { level: "ok" | "warn" | "reject"; reasons: string[]; notes: string[] };

const monthsSince = (iso: string | undefined, now: Date) =>
  iso ? (now.getTime() - new Date(iso).getTime()) / (1000 * 60 * 60 * 24 * 30.44) : Infinity;

/** Judge a package against the policy. Pure, so it's unit-testable. */
export function judge(p: PackageInfo, policy: LibraryPolicy = {}, now = new Date()): Verdict {
  const pol = { ...DEFAULT_LIBRARY_POLICY, ...policy };
  const reject: string[] = [];
  const warn: string[] = [];
  if (!p.found) return { level: "reject", reasons: [p.error ? `lookup failed: ${p.error}` : "not found in registry"], notes: [] };
  if (p.deprecated) reject.push(`deprecated: ${p.deprecated}`);
  if (p.github?.archived) reject.push("GitHub repo archived");
  const age = monthsSince(p.lastRelease, now);
  if (age > pol.maxMonthsSinceRelease * 2) reject.push(`last release ${Math.round(age)} months ago`);
  else if (age > pol.maxMonthsSinceRelease) {
    // a quiet but active repo (recent commits) is less worrying than a dead one
    const pushed = monthsSince(p.github?.pushedAt, now);
    warn.push(`last release ${Math.round(age)} months ago${pushed < 3 ? " (repo still active)" : ""}`);
  }
  if (!p.github) warn.push(p.repository ? "repo not on GitHub (stars unknown)" : "no repository link");
  else if (p.github.stars < pol.minStars) warn.push(`${p.github.stars} stars (< ${pol.minStars})`);
  const license = p.license ?? p.github?.license;
  if (!license) warn.push("no license declared");
  else if (!pol.licenses.some((l) => l.toLowerCase() === license.toLowerCase())) warn.push(`license ${license} not in policy`);
  if (p.registry === "npm" && p.types === "none") warn.push("no TypeScript types");
  const notes = p.github && isMonorepo(p) ? [`stars are for the whole ${p.github.slug} repo`] : [];
  return { level: reject.length ? "reject" : warn.length ? "warn" : "ok", reasons: [...reject, ...warn], notes };
}

/** The package lives in a repo named after something else, so the stars describe the whole project */
export function isMonorepo(p: PackageInfo): boolean {
  if (!p.github) return false;
  const norm = (s: string) => s.toLowerCase().replace(/[-_.]/g, "");
  const repo = norm(p.github.slug.split("/")[1]!);
  const pkg = norm(p.name.replace(/^@[^/]+\//, ""));
  return !repo.startsWith(pkg) && !pkg.startsWith(repo);
}

const compact = (n: number | undefined) =>
  n === undefined ? "?" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n);

/** One compact line per package: verdict, name, version, stars, last release, downloads, license, reasons */
export function formatRow(p: PackageInfo, v: Verdict): string {
  const mark = { ok: "✓", warn: "!", reject: "✗" }[v.level];
  if (!p.found) return `${mark} ${p.name.padEnd(28)} ${v.reasons.join("; ")}`;
  const dlLabel = p.registry === "npm" ? "/wk" : "/90d";
  const cols = [
    `${mark} ${p.name.padEnd(28)}`,
    (p.version ?? "?").padEnd(10),
    `★${compact(p.github?.stars)}`.padEnd(8),
    `rel ${p.lastRelease?.slice(0, 10) ?? "?"}`.padEnd(15),
    `${compact(p.downloads)}${dlLabel}`.padEnd(11),
    (p.license ?? p.github?.license ?? "?").padEnd(12),
  ];
  const why = [...v.reasons, ...v.notes.map((n) => `(${n})`)];
  return cols.join(" ") + (why.length ? ` ${why.join("; ")}` : "") + (p.description ? `\n    ${p.description.slice(0, 110)}` : "");
}
