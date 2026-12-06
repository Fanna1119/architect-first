/**
 * Library research: health evidence (deprecated, last release, license, stars, OpenSSF scorecard)
 * and keyword search. Deterministic lookups so the LLM doesn't burn tokens browsing.
 *
 * Sources (public, no account needed):
 *   deps.dev   api.deps.dev/v3: package, version and project data for every supported ecosystem;
 *              for "git" (ecosystems deps.dev doesn't index, e.g. Swift) only the repository's project data
 *   search     npm and crates.io keyword search, plus GitHub repository search as a second opinion
 *              for every registry (`gh api` when logged in, else the public API: 10 searches/min)
 */
import { DEFAULT_LIBRARY_POLICY, type LibraryPolicy } from "./blueprint";

/**
 * The ecosystems `af libs` can look up: deps.dev package systems (lowercase), plus "git" for packages
 * identified by their repository (Swift, CocoaPods, anything on GitHub without a deps.dev system).
 */
export const REGISTRIES = ["npm", "cargo", "pypi", "go", "maven", "nuget", "rubygems", "git"] as const;
export type Registry = (typeof REGISTRIES)[number];

/** Registry for a user-given name: deps.dev names plus a few common aliases (crates → cargo) */
export function toRegistry(name: string | undefined): Registry | undefined {
  const n = name?.toLowerCase();
  const alias: Record<string, Registry> = { crates: "cargo", "crates.io": "cargo", gem: "rubygems", gems: "rubygems", golang: "go", github: "git", swift: "git", swiftpm: "git" };
  return (REGISTRIES as readonly string[]).includes(n ?? "") ? (n as Registry) : n ? alias[n] : undefined;
}

export type PackageInfo = {
  name: string;
  registry: Registry;
  found: boolean;
  description?: string;
  version?: string;
  /** ISO date of the default (latest) version */
  lastRelease?: string;
  license?: string;
  deprecated?: string | null;
  repository?: string;
  /** The linked source repository (github.com/…, gitlab.com/…), when deps.dev knows it */
  project?: {
    id: string;
    stars: number;
    openIssues: number;
    license?: string;
    /** OpenSSF Scorecard, 0–10 */
    scorecard?: number;
    /** Scorecard "Maintained" check, 0–10: commits and issue activity in the last 90 days */
    maintained?: number;
    /** From GitHub search: deps.dev knows neither */
    archived?: boolean;
    pushedAt?: string;
  } | null;
  error?: string;
};

const UA = { "User-Agent": "architect-first-cli (library research)" };
const DEPS = "https://api.deps.dev/v3";
const enc = encodeURIComponent;

async function getJson(url: string): Promise<any | null> {
  try {
    const r = await fetch(url, { headers: { ...UA, Accept: "application/json" } });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

async function project(id: string): Promise<{ project: PackageInfo["project"]; description?: string }> {
  const p = await getJson(`${DEPS}/projects/${enc(id)}`);
  if (!p) return { project: null };
  const score = (n: unknown) => (typeof n === "number" && n >= 0 ? n : undefined);
  const project = {
    id,
    stars: p.starsCount ?? 0,
    openIssues: p.openIssuesCount ?? 0,
    license: p.license && p.license !== "non-standard" ? p.license : undefined,
    scorecard: score(p.scorecard?.overallScore),
    maintained: score(p.scorecard?.checks?.find((c: any) => c.name === "Maintained")?.score),
  };
  return { project, description: p.description || undefined };
}

/** Repository id (github.com/owner/repo) from a URL, owner/repo, or an id */
export function repoId(name: string): string {
  const s = name.trim().replace(/^git\+/, "").replace(/^[a-z]+:\/\//, "").replace(/^git@([^:]+):/, "$1/").replace(/\.git$/, "").replace(/\/+$/, "");
  return /^[^/]+\.[^/]+\//.test(s) ? s : `github.com/${s}`;
}

export async function packageInfo(registry: Registry, name: string): Promise<PackageInfo> {
  if (registry === "git") {
    // no package index: the repository is the package, and its project data is the evidence
    const id = repoId(name);
    const { project: proj, description } = await project(id);
    return proj ? { name: id, registry, found: true, license: proj.license, repository: `https://${id}`, description, project: proj } : { name: id, registry, found: false };
  }
  try {
    const pkg = await getJson(`${DEPS}/systems/${registry}/packages/${enc(name)}`);
    const versions: any[] = pkg?.versions ?? [];
    if (!versions.length) return { name, registry, found: false };
    const latest = versions.find((v) => v.isDefault) ?? versions.reduce((a, b) => ((a.publishedAt ?? "") > (b.publishedAt ?? "") ? a : b));
    const version: string = latest.versionKey.version;
    const v = (await getJson(`${DEPS}/systems/${registry}/packages/${enc(name)}/versions/${enc(version)}`)) ?? latest;
    const related: any[] = v.relatedProjects ?? [];
    const repoId = (related.find((r) => r.relationType === "SOURCE_REPO") ?? related[0])?.projectKey?.id as string | undefined;
    const { project: proj, description } = repoId ? await project(repoId) : { project: null, description: undefined };
    const licenses = (v.licenses ?? []).filter((l: string) => l && l !== "non-standard");
    return {
      name: pkg.packageKey?.name ?? name,
      registry,
      found: true,
      version,
      lastRelease: v.publishedAt ?? latest.publishedAt,
      license: licenses.length ? licenses.join(" AND ") : undefined,
      deprecated: v.isDeprecated ? v.deprecatedReason || "deprecated" : null,
      repository: repoId ? `https://${repoId}` : v.links?.find((l: any) => l.label === "SOURCE_REPO")?.url,
      description,
      project: proj,
    };
  } catch (e) {
    return { name, registry, found: false, error: (e as Error).message };
  }
}

/** Registries with their own keyword search API (deps.dev has none); every registry also gets GitHub search */
export const SEARCHABLE: readonly Registry[] = ["npm", "cargo"];

/** GitHub `language:` values per registry (several are ORed by GitHub) */
export const GITHUB_LANGUAGES: Record<Registry, string[]> = {
  npm: ["typescript", "javascript"],
  cargo: ["rust"],
  pypi: ["python"],
  go: ["go"],
  maven: ["java", "kotlin"],
  nuget: ["c#"],
  rubygems: ["ruby"],
  git: [],
};

let ghReady: boolean | null = null;
/** GitHub repository search, sorted by stars. null when GitHub can't be reached (offline, rate limit) */
export async function githubSearch(query: string, languages: string[], limit = 8): Promise<PackageInfo[] | null> {
  const q = [query, ...languages.map((l) => `language:"${l}"`)].join(" ");
  let data: any = null;
  if (ghReady === null) ghReady = Bun.which("gh") !== null && Bun.spawnSync(["gh", "auth", "status"]).exitCode === 0;
  if (ghReady) {
    const r = Bun.spawnSync(["gh", "api", "-X", "GET", "search/repositories", "-f", `q=${q}`, "-f", "sort=stars", "-f", `per_page=${limit}`], { stdout: "pipe", stderr: "pipe" });
    if (r.exitCode === 0) data = JSON.parse(r.stdout.toString());
  } else data = await getJson(`https://api.github.com/search/repositories?q=${enc(q)}&sort=stars&per_page=${limit}`);
  return data?.items ? data.items.map(fromGithubRepo) : null;
}

/** A GitHub search item (or repos/{owner}/{repo} response) as repository-level evidence */
export function fromGithubRepo(it: any): PackageInfo {
  const id = `github.com/${it.full_name}`;
  const license = it.license?.spdx_id && it.license.spdx_id !== "NOASSERTION" ? it.license.spdx_id : undefined;
  return {
    name: id,
    registry: "git",
    found: true,
    license,
    repository: it.html_url,
    description: it.description ?? undefined,
    project: { id, stars: it.stargazers_count ?? 0, openIssues: it.open_issues_count ?? 0, license, archived: !!it.archived, pushedAt: it.pushed_at },
  };
}

async function searchNames(registry: Registry, query: string, limit: number): Promise<string[]> {
  const q = enc(query);
  if (registry === "npm") return ((await getJson(`https://registry.npmjs.org/-/v1/search?text=${q}&size=${limit}`))?.objects ?? []).map((o: any) => o.package.name);
  if (registry === "cargo") return ((await getJson(`https://crates.io/api/v1/crates?q=${q}&per_page=${limit}&sort=relevance`))?.crates ?? []).map((c: any) => c.name);
  return [];
}

/** The registry's own keyword search (npm, cargo); empty for the others */
export async function searchPackages(registry: Registry, query: string, limit = 8): Promise<PackageInfo[]> {
  const infos = await Promise.all((await searchNames(registry, query, limit)).map((n) => packageInfo(registry, n)));
  // registry relevance is noisy; adoption is a better first ordering
  return infos.sort((a, b) => (b.project?.stars ?? 0) - (a.project?.stars ?? 0));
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
  if (p.project?.archived) reject.push("repository archived");
  const pushed = monthsSince(p.project?.pushedAt, now);
  const active = (p.project?.maintained ?? 0) > 0 || pushed < 3;
  // repository-only evidence ("git") has no releases: judge the last push the same way
  const [age, what] = p.registry === "git" ? [pushed, "last push"] : [monthsSince(p.lastRelease, now), "last release"];
  if (p.registry === "git" && !p.project?.pushedAt) {
    // deps.dev project data has no push date; the Maintained check below covers activity
  } else if (age > pol.maxMonthsSinceRelease * 2) reject.push(`${what} ${Math.round(age)} months ago`);
  // a quiet but active repo (recent commits) is less worrying than a dead one
  else if (age > pol.maxMonthsSinceRelease) warn.push(`${what} ${Math.round(age)} months ago${active && p.registry !== "git" ? " (repo still active)" : ""}`);
  if (!p.project) warn.push(p.repository ? "repo stats unknown" : "no repository link");
  else {
    if (p.project.stars < pol.minStars) warn.push(`${p.project.stars} stars (< ${pol.minStars})`);
    // archived repos show up here too: deps.dev has no archived flag
    if (p.project.maintained === 0) warn.push("no commits or issue activity in 90 days");
  }
  const license = p.license ?? p.project?.license;
  if (!license) warn.push("no license declared");
  else if (!pol.licenses.some((l) => l.toLowerCase() === license.toLowerCase())) warn.push(`license ${license} not in policy`);
  const notes = isMonorepo(p) ? [`stars are for the whole ${p.project!.id.split("/").slice(1).join("/")} repo`] : [];
  return { level: reject.length ? "reject" : warn.length ? "warn" : "ok", reasons: [...reject, ...warn], notes };
}

/** The package lives in a repo named after something else, so the stars describe the whole project */
export function isMonorepo(p: PackageInfo): boolean {
  const repoName = p.project?.id.split("/").pop();
  if (!repoName) return false;
  const norm = (s: string) => s.toLowerCase().replace(/[-_.]/g, "");
  const repo = norm(repoName);
  const pkg = norm(p.name.replace(/^@[^/]+\//, "").split(/[/:]/).pop()!);
  return !repo.startsWith(pkg) && !pkg.startsWith(repo);
}

const compact = (n: number | undefined) =>
  n === undefined ? "?" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n);

/** One compact line per package: verdict, name, version, stars, last release, scorecard, license, reasons */
export function formatRow(p: PackageInfo, v: Verdict): string {
  const mark = { ok: "✓", warn: "!", reject: "✗" }[v.level];
  // repositories show as owner/repo (what `af libs check --registry git` accepts)
  const name = p.registry === "git" ? p.name.replace(/^github\.com\//, "") : p.name;
  if (!p.found) return `${mark} ${name.padEnd(28)} ${v.reasons.join("; ")}`;
  const sc = p.project?.scorecard;
  const cols = [
    `${mark} ${name.padEnd(28)}`,
    (p.registry === "git" ? "-" : (p.version ?? "?")).padEnd(10),
    `★${compact(p.project?.stars)}`.padEnd(8),
    (p.registry === "git" ? `push ${p.project?.pushedAt?.slice(0, 10) ?? "?"}` : `rel ${p.lastRelease?.slice(0, 10) ?? "?"}`).padEnd(15),
    `score ${sc === undefined ? "?" : sc.toFixed(1)}`.padEnd(10),
    (p.license ?? p.project?.license ?? "?").padEnd(12),
  ];
  const why = [...v.reasons, ...v.notes.map((n) => `(${n})`)];
  return cols.join(" ") + (why.length ? ` ${why.join("; ")}` : "") + (p.description ? `\n    ${p.description.slice(0, 110)}` : "");
}
