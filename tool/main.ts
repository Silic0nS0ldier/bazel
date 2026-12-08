// CLI for enacting formulas. Run with `node tool/main.ts <command> --help`.
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { build } from "./build.ts";
import {
  listChangedFormulas,
  listFormulas,
  loadFormula,
  parseCommitSha,
  parseFormulaName,
  resolveFormula,
  type Formula,
} from "./formula.ts";
import { releaseExists, setOutput } from "./github.ts";

const USAGE = `Usage: node tool/main.ts <command> [options]

Commands:
  list [--evergreen] [--changed-since <rev>]
      Print formula names (one per line); output 'formulas' as a JSON array.

  plan (--formula <name>... | --changed-since <rev>) [--repo <owner/name>] [--force]
      Resolve formulas to upstream commits, skipping those already released in --repo
      (default: $GITHUB_REPOSITORY) unless --force; output 'formulas' as a JSON array.

  build --formula <name> [--commit <sha>] [--out <dir>] [--work-dir <dir>]
      Build Bazel for the formula on this platform, writing the binary and its
      checksum to --out (default: dist).
`;

const OPTIONS = {
  "changed-since": { type: "string" },
  commit: { type: "string" },
  evergreen: { type: "boolean", default: false },
  force: { type: "boolean", default: false },
  formula: { type: "string", multiple: true, default: [] },
  help: { type: "boolean", short: "h", default: false },
  out: { type: "string", default: "dist" },
  repo: { type: "string" },
  "work-dir": { type: "string" },
} satisfies ParseArgsOptionsConfig;

type Options = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

async function selectFormulas(values: Options): Promise<Formula[]> {
  const since = values["changed-since"];
  if (values.formula.length > 0 && since !== undefined) {
    throw new Error("--formula and --changed-since are mutually exclusive");
  }
  if (values.formula.length > 0) {
    return Promise.all(values.formula.map((name) => loadFormula(parseFormulaName(name))));
  }
  return since === undefined ? listFormulas() : listChangedFormulas(since);
}

async function list(values: Options): Promise<void> {
  const formulas = (await selectFormulas(values)).filter((f) => !values.evergreen || f.evergreen);
  const names = formulas.map((f) => f.name);
  for (const name of names) {
    console.log(name);
  }
  await setOutput("formulas", JSON.stringify(names));
}

async function plan(values: Options): Promise<void> {
  if (values.formula.length === 0 && values["changed-since"] === undefined) {
    throw new Error("plan requires --formula or --changed-since");
  }
  const repo = values.repo ?? process.env["GITHUB_REPOSITORY"];
  if (repo === undefined && !values.force) {
    throw new Error("plan requires --repo (or $GITHUB_REPOSITORY) unless --force is given");
  }

  const planned = [];
  for (const formula of await selectFormulas(values)) {
    const resolved = await resolveFormula(formula);
    if (!values.force && (await releaseExists(repo!, resolved.tag))) {
      console.error(`Skipping ${formula.name}: ${resolved.tag} is already released`);
      continue;
    }
    console.error(`Planned ${formula.name}: ${resolved.branch} @ ${resolved.commit}`);
    planned.push(resolved);
  }
  console.log(JSON.stringify(planned, null, 2));
  await setOutput("formulas", JSON.stringify(planned));
}

async function buildCommand(values: Options): Promise<void> {
  const [name, ...rest] = values.formula;
  if (name === undefined || rest.length > 0) {
    throw new Error("build requires exactly one --formula");
  }
  const formula = await loadFormula(parseFormulaName(name));
  // Pin the commit when given, so every platform builds the same source.
  const resolved = await resolveFormula(
    formula,
    values.commit === undefined ? undefined : parseCommitSha(values.commit),
  );
  const workDir = values["work-dir"] ?? (await mkdtemp(path.join(os.tmpdir(), "formula-")));
  const result = await build(resolved, workDir, path.resolve(values.out));
  console.log(JSON.stringify({ ...resolved, ...result }, null, 2));
}

const COMMANDS = { list, plan, build: buildCommand } as const;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ options: OPTIONS, allowPositionals: true });
  const [command, ...extra] = positionals;
  if (values.help || command === undefined) {
    console.log(USAGE);
    return;
  }
  if (!Object.hasOwn(COMMANDS, command) || extra.length > 0) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  await COMMANDS[command as keyof typeof COMMANDS](values);
}

await main();
