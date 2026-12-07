import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function readBoundExecutionPatch(
  artifacts: { directory: string; patchDigest?: string; resultDigest: string },
  commitSha: string,
  reportBase: (report: Record<string, unknown>) => string | undefined
) {
  const read = (name: string) => {
    const path = join(artifacts.directory, name);
    if (!lstatSync(path).isFile()) throw new Error("Invalid artifact file.");
    return readFileSync(path);
  };
  const digest = (bytes: Buffer) =>
    createHash("sha256").update(bytes).digest("hex");
  const patch = read("changes.patch");
  const report = read("result.json");
  if (
    !patch.length ||
    digest(patch) !== artifacts.patchDigest ||
    digest(report) !== artifacts.resultDigest ||
    read("base-commit.txt").toString("utf8") !== `${commitSha}\n` ||
    reportBase(JSON.parse(report.toString("utf8"))) !== commitSha
  )
    throw new Error("Artifact binding mismatch.");
  return patch;
}
