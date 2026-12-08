import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { getRepositoryHead } from "../repository/repository.js";
import { isRepositoryClean } from "../repository/status.js";

export class PatchApplyError extends Error {
  constructor(
    public readonly stage: "dirty" | "check" | "apply",
    message: string,
    cause?: unknown
  ) {
    super(message, { cause });
    this.name = "PatchApplyError";
  }
}

export function applyPatch(
  repositoryRoot: string,
  patchPath: string | Buffer,
  baseCommit?: string
): void {
  if (!isRepositoryClean(repositoryRoot)) {
    throw new PatchApplyError(
      "dirty",
      "Original repository has uncommitted changes."
    );
  }
  if (baseCommit && getRepositoryHead(repositoryRoot) !== baseCommit)
    throw new PatchApplyError(
      "check",
      "Repository HEAD differs from the approved base."
    );
  const patch = typeof patchPath === "string" ? resolve(patchPath) : "-";
  const options = {
    cwd: repositoryRoot,
    stdio: "pipe" as const,
    input: typeof patchPath === "string" ? undefined : patchPath,
  };
  try {
    execFileSync(
      "git",
      ["apply", "--check", ...(baseCommit ? ["--index"] : []), "--", patch],
      options
    );
  } catch (cause) {
    throw new PatchApplyError(
      "check",
      "Patch no longer applies cleanly to the original repository.",
      cause
    );
  }
  if (
    baseCommit &&
    (getRepositoryHead(repositoryRoot) !== baseCommit ||
      !isRepositoryClean(repositoryRoot))
  )
    throw new PatchApplyError(
      "dirty",
      "Repository changed during patch validation."
    );
  try {
    execFileSync("git", ["apply", "--", patch], options);
  } catch (cause) {
    throw new PatchApplyError(
      "apply",
      "Unable to apply patch to the original repository.",
      cause
    );
  }
}
