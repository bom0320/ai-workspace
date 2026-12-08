import { execFileSync } from "node:child_process";
import { getRepositoryHead } from "../repository/repository.js";

export class PushBlockedError extends Error {}

const gitText = (root: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
  }).replace(/\n$/, "");

export function getCurrentBranch(repositoryRoot: string): string {
  try {
    return gitText(
      repositoryRoot,
      "symbolic-ref",
      "--quiet",
      "--short",
      "HEAD"
    );
  } catch (cause) {
    throw new PushBlockedError(
      "Cannot identify current branch; detached HEAD cannot be pushed.",
      { cause }
    );
  }
}

export function getPushDestination(repositoryRoot: string, commitSha: string) {
  const branch = getCurrentBranch(repositoryRoot);
  if (!commitSha || getRepositoryHead(repositoryRoot) !== commitSha)
    throw new PushBlockedError(
      "Current HEAD does not match the delivery commit."
    );
  try {
    gitText(repositoryRoot, "rev-parse", "--verify", "@{upstream}");
    const remote = gitText(
      repositoryRoot,
      "config",
      "--get-all",
      `branch.${branch}.remote`
    );
    const target = gitText(
      repositoryRoot,
      "config",
      "--get-all",
      `branch.${branch}.merge`
    );
    if (
      !remote ||
      remote === "." ||
      remote.includes("\n") ||
      !target.startsWith("refs/heads/") ||
      target.includes("\n")
    )
      throw new Error("Invalid upstream");
    const urls = gitText(
      repositoryRoot,
      "remote",
      "get-url",
      "--push",
      "--all",
      "--",
      remote
    ).split("\n");
    if (urls.length !== 1 || !urls[0]) throw new Error("Ambiguous push URLs");
    return { branch, remote, target, url: urls[0] };
  } catch (cause) {
    throw new PushBlockedError(
      "Current branch has no unambiguous remote upstream.",
      { cause }
    );
  }
}

export function pushCurrentBranch(
  repositoryRoot: string,
  commitSha: string,
  approved?: ReturnType<typeof getPushDestination>
): void {
  const destination = getPushDestination(repositoryRoot, commitSha);
  if (
    approved &&
    (approved.branch !== destination.branch ||
      approved.remote !== destination.remote ||
      approved.target !== destination.target ||
      approved.url !== destination.url)
  )
    throw new PushBlockedError("Push destination changed after approval.");
  const { remote, target } = destination;
  try {
    execFileSync(
      "git",
      [
        "-c",
        `remote.${remote}.mirror=false`,
        "push",
        "--no-force",
        "--no-follow-tags",
        "--recurse-submodules=no",
        "--",
        remote,
        `${commitSha}:${target}`,
      ],
      { cwd: repositoryRoot, stdio: "pipe" }
    );
  } catch (cause) {
    throw new Error("Unable to push commit. Local commit was preserved.", {
      cause,
    });
  }
}
