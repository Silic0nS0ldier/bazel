// Builds Bazel for a resolved formula on the current platform.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { UPSTREAM_REPOSITORY, type ResolvedFormula } from "./formula.ts";

export type BuildResult = {
  label: string;
  binary: string;
  checksum: string;
};

/** Platform suffix matching upstream (and Bazelisk's) asset naming, e.g. `linux-x86_64`. */
export function platformSuffix(): string {
  const os = ({ linux: "linux", darwin: "darwin", win32: "windows" } as Record<string, string>)[process.platform];
  const arch = ({ x64: "x86_64", arm64: "arm64" } as Record<string, string>)[process.arch];
  if (os === undefined || arch === undefined) {
    throw new Error(`Unsupported platform: ${process.platform}-${process.arch}`);
  }
  return `${os}-${arch}`;
}

function run(command: string, args: string[], cwd: string): Promise<void> {
  console.error(`$ ${command} ${args.join(" ")}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${command} exited with ${signal ?? code}`)),
    );
  });
}

async function checkout(formula: ResolvedFormula, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await run("git", ["init", "--quiet"], dir);
  await run("git", ["fetch", "--depth=1", "--no-tags", UPSTREAM_REPOSITORY, formula.commit], dir);
  await run("git", ["checkout", "--quiet", "--detach", "FETCH_HEAD"], dir);
}

/**
 * Version embedded in the binary.
 * Keeps the upstream release number so `bazel_compatibility` checks still apply; the
 * `+...` suffix compares equal to no suffix (see upstream `BazelVersion`).
 */
async function embedLabel(formula: ResolvedFormula, dir: string): Promise<string> {
  const moduleFile = await readFile(path.join(dir, "MODULE.bazel"), "utf8");
  const version = /module\([^)]*?\bversion\s*=\s*"([^"]+)"/s.exec(moduleFile)?.[1];
  if (version === undefined) {
    throw new Error("Could not determine Bazel version from MODULE.bazel");
  }
  return `${version}+${formula.tag}`;
}

export async function build(formula: ResolvedFormula, workDir: string, outDir: string): Promise<BuildResult> {
  const sourceDir = path.join(workDir, "src");
  await checkout(formula, sourceDir);
  const label = await embedLabel(formula, sourceDir);

  // `bazel` is expected to be Bazelisk, honouring the checkout's `.bazelversion`.
  await run(
    "bazel",
    ["build", "//src:bazel", "--compilation_mode=opt", "--stamp", `--embed_label=${label}`],
    sourceDir,
  );

  const exe = process.platform === "win32" ? ".exe" : "";
  // Asset name matches what Bazelisk expects for `<fork>/<version>` downloads.
  const binary = path.join(outDir, `bazel-${formula.tag}-${platformSuffix()}${exe}`);
  await mkdir(outDir, { recursive: true });
  await copyFile(path.join(sourceDir, "bazel-bin", "src", `bazel${exe}`), binary);

  const digest = createHash("sha256").update(await readFile(binary)).digest("hex");
  const checksum = `${binary}.sha256`;
  await writeFile(checksum, `${digest}  ${path.basename(binary)}\n`);

  return { label, binary, checksum };
}
