// Loading, validation and resolution of formulas (see `formula.schema.json`).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const UPSTREAM_REPOSITORY = "https://github.com/bazelbuild/bazel.git";
const UPSTREAM_RAW_URL = "https://raw.githubusercontent.com/bazelbuild/bazel";
export const FORMULAS_DIR = path.join(import.meta.dirname, "..", "formulas");

export type FormulaName = string & { __FormulaName: unknown };
export type CommitSha = string & { __CommitSha: unknown };

export type Formula = {
  name: FormulaName;
  evergreen: boolean;
  branch: string;
};

/** A formula pinned to a specific upstream commit. */
export type ResolvedFormula = Formula & {
  commit: CommitSha;
  /** Upstream `MODULE.bazel` version at `commit`. */
  version: string;
  /** Hash of the formula's build inputs. */
  hash: string;
  /**
   * Release tag, Bazelisk fork version (`<owner>/<tag>`) and embedded Bazel version.
   * Shaped as `X.Y.Z-<word>` as Bazelisk accepts no other free-form fork versions.
   */
  tag: string;
};

// Restricted so tags stay within Bazelisk's `X.Y.Z-<word>` version pattern.
const NAME_PATTERN = /^[A-Za-z0-9_]+$/;
const SHA_PATTERN = /^[0-9a-f]{40}$/;

export function parseFormulaName(value: string): FormulaName {
  // Accept `formulas/foo.json` for convenience.
  const name = path.basename(value, ".json");
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`Invalid formula name: ${JSON.stringify(value)}`);
  }
  return name as FormulaName;
}

export function parseCommitSha(value: string): CommitSha {
  if (!SHA_PATTERN.test(value)) {
    throw new Error(`Invalid commit SHA: ${JSON.stringify(value)}`);
  }
  return value as CommitSha;
}

export function formulaPath(name: FormulaName): string {
  return path.join(FORMULAS_DIR, `${name}.json`);
}

/** Validates against `formula.schema.json` (kept in sync by hand to avoid dependencies). */
function validate(name: FormulaName, data: unknown): Formula {
  const fail = (reason: string): never => {
    throw new Error(`Formula ${name} is invalid: ${reason}`);
  };
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return fail("expected an object");
  }
  const { branch, evergreen = false } = data as Record<string, unknown>;
  if (typeof branch !== "string" || branch === "") {
    fail("`branch` must be a non-empty string");
  }
  if (typeof evergreen !== "boolean") {
    fail("`evergreen` must be a boolean");
  }
  return { name, branch: branch as string, evergreen: evergreen as boolean };
}

export async function loadFormula(name: FormulaName): Promise<Formula> {
  const text = await readFile(formulaPath(name), "utf8");
  return validate(name, JSON.parse(text));
}

export async function listFormulas(): Promise<Formula[]> {
  const entries = await readdir(FORMULAS_DIR);
  const names = entries
    .filter((entry) => entry.endsWith(".json"))
    .map(parseFormulaName)
    .sort();
  return Promise.all(names.map(loadFormula));
}

/** Formulas added or modified between `base` and `HEAD` (deletions are ignored). */
export async function listChangedFormulas(base: string): Promise<Formula[]> {
  const { stdout } = await execFileAsync(
    "git",
    ["diff", "--name-only", "--diff-filter=AMR", base, "HEAD", "--", "*.json"],
    { cwd: FORMULAS_DIR },
  );
  const names = stdout
    .split("\n")
    .filter((line) => line.startsWith("formulas/") && line.endsWith(".json"))
    .map(parseFormulaName);
  return Promise.all([...new Set(names)].sort().map(loadFormula));
}

export async function resolveBranch(branch: string): Promise<CommitSha> {
  const { stdout } = await execFileAsync("git", [
    "ls-remote",
    "--exit-code",
    UPSTREAM_REPOSITORY,
    `refs/heads/${branch}`,
  ]).catch((cause: unknown) => {
    throw new Error(`Branch ${branch} not found in ${UPSTREAM_REPOSITORY}`, { cause });
  });
  const [sha = ""] = stdout.trim().split(/\s+/);
  return parseCommitSha(sha);
}

/** Fields which don't affect the build, so changing them doesn't warrant a new release. */
const UNHASHED_FIELDS: ReadonlySet<string> = new Set<keyof Formula>(["name", "evergreen"]);

/** Short hash over the formula's build inputs, serialised with sorted keys so it's order-independent. */
export function formulaHash(formula: Formula): string {
  const inputs = Object.entries(formula)
    .filter(([key]) => !UNHASHED_FIELDS.has(key))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(inputs)).digest("hex").slice(0, 8);
}

export async function resolveVersion(commit: CommitSha): Promise<string> {
  const url = `${UPSTREAM_RAW_URL}/${commit}/MODULE.bazel`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  }
  const version = /module\([^)]*?\bversion\s*=\s*"([^"]+)"/s.exec(await response.text())?.[1];
  if (version === undefined) {
    throw new Error(`Could not determine Bazel version from ${url}`);
  }
  return version;
}

/**
 * `<X.Y.Z>-[pre_]<name>_<commit>_<hash>`, e.g. `10.0.0-evergreen_10_870553694227_58b2dd0f`.
 * - Bazelisk only accepts `X.Y.Z-<word>` (`\w` characters) for an arbitrary fork release.
 * - Bazel compares any suffix as equal to the release, except `-pre*`, which marks a prerelease;
 *   `pre_` keeps that for upstream prerelease versions (e.g. `10.0.0-prerelease`).
 */
export function releaseTag(name: FormulaName, version: string, commit: CommitSha, hash: string): string {
  const match = /^(\d+\.\d+\.\d+)(.*)$/.exec(version);
  if (match === null) {
    throw new Error(`Unsupported upstream version: ${JSON.stringify(version)}`);
  }
  const [, release, suffix] = match;
  const pre = suffix === "" ? "" : "pre_";
  return `${release}-${pre}${name}_${commit.slice(0, 12)}_${hash}`;
}

export async function resolveFormula(formula: Formula, commit?: CommitSha): Promise<ResolvedFormula> {
  const pinned = commit ?? (await resolveBranch(formula.branch));
  const version = await resolveVersion(pinned);
  const hash = formulaHash(formula);
  return { ...formula, commit: pinned, version, hash, tag: releaseTag(formula.name, version, pinned, hash) };
}
