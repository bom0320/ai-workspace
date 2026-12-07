import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";

// The reverse inspection includes the old side of a rename or copy. Neither
// invocation applies the patch or opens the target Repository.
export function getPatchPaths(patch: Buffer): string[] {
  const paths = [[], ["-R"]].flatMap((direction) =>
    execFileSync("git", ["apply", ...direction, "--numstat", "-z", "-"], {
      cwd: tmpdir(),
      input: patch,
      encoding: "utf8",
      timeout: 5000,
      stdio: "pipe",
    })
      .split("\0")
      .filter(Boolean)
      .map((entry) => {
        const match = /^(?:\d+|-)\t(?:\d+|-)\t(.+)$/.exec(entry);
        if (!match) throw new Error("Invalid patch path metadata.");
        return match[1];
      })
  );
  return [...new Set(paths)].sort();
}
