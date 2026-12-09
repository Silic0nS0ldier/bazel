// Builds Bazel for a resolved formula on the current platform.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { patchesDir, UPSTREAM_REPOSITORY, type ResolvedFormula } from "./formula.ts";

export type BuildResult = {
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

/**
 * Flags selecting upstream's hermetic LLVM toolchain (`--config=llvm` in Bazel's `.bazelrc`),
 * so the binary targets the toolchain's minimum glibc (2.28) and bundles libc++, rather than
 * linking against the build host's glibc and libstdc++.
 */
async function hermeticToolchainFlags(sourceDir: string): Promise<string[]> {
  if (process.platform !== "linux") {
    return [];
  }
  const bazelrc = await readFile(path.join(sourceDir, ".bazelrc"), "utf8");
  if (!/^common:llvm\s/m.test(bazelrc)) {
    throw new Error("Upstream .bazelrc lacks `--config=llvm`; cannot build a portable Linux binary");
  }
  const cpu = ({ x64: "x86_64", arm64: "aarch64" } as Record<string, string>)[process.arch];
  if (cpu === undefined) {
    throw new Error(`Unsupported architecture: ${process.arch}`);
  }
  return ["--config=llvm", `--platforms=@llvm//platforms:linux_${cpu}`];
}

async function checkout(formula: ResolvedFormula, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await run("git", ["init", "--quiet"], dir);
  await run("git", ["fetch", "--depth=1", "--no-tags", UPSTREAM_REPOSITORY, formula.commit], dir);
  await run("git", ["checkout", "--quiet", "--detach", "FETCH_HEAD"], dir);
  for (const patch of formula.patches) {
    await run("git", ["apply", "--verbose", path.join(patchesDir(formula.name), patch.file)], dir);
  }
}

export async function build(formula: ResolvedFormula, workDir: string, outDir: string): Promise<BuildResult> {
  const sourceDir = path.join(workDir, "src");
  await checkout(formula, sourceDir);

  // `bazel` is expected to be Bazelisk, honouring the checkout's `.bazelversion`.
  await run(
    "bazel",
    [
      "build",
      "//src:bazel",
      "--compilation_mode=opt",
      "--stamp",
      // The tag is a valid Bazel version, preserving `bazel_compatibility` semantics (see `releaseTag`).
      `--embed_label=${formula.tag}`,
      ...(await hermeticToolchainFlags(sourceDir)),
    ],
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

  return { binary, checksum };
}
