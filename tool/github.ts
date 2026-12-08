// GitHub interactions, via the `gh` CLI (preinstalled on GitHub-hosted runners).
import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function releaseExists(repo: string, tag: string): Promise<boolean> {
  try {
    await execFileAsync("gh", ["api", `repos/${repo}/releases/tags/${encodeURIComponent(tag)}`]);
    return true;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? "";
    if (stderr.includes("HTTP 404")) {
      return false;
    }
    throw error;
  }
}

/** Sets a step output when running in GitHub Actions. */
export async function setOutput(name: string, value: string): Promise<void> {
  const file = process.env["GITHUB_OUTPUT"];
  if (file === undefined) {
    return;
  }
  if (value.includes("\n")) {
    throw new Error(`Output ${name} must be a single line`);
  }
  await appendFile(file, `${name}=${value}\n`);
}
