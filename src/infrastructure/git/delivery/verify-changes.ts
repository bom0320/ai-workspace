import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getRepositoryHead } from "../repository/repository.js";
import { getWorkspaceChangedPaths } from "../workspace/changed-paths.js";

export function assertDeliveryRepositoryIdle(root: string): void {
  if (
    [
      "GIT_DIR",
      "GIT_WORK_TREE",
      "GIT_COMMON_DIR",
      "GIT_INDEX_FILE",
      "GIT_NAMESPACE",
      "GIT_OBJECT_DIRECTORY",
      "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    ].some((name) => process.env[name] !== undefined)
  )
    throw new Error(
      "Git repository overrides are unsupported for accepted delivery."
    );
  const worktree = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
  }).replace(/\n$/, "");
  if (realpathSync(worktree) !== realpathSync(root))
    throw new Error("Git working tree differs from the accepted repository.");
  for (const state of [
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-apply",
    "rebase-merge",
    "sequencer",
  ]) {
    const path = execFileSync("git", ["rev-parse", "--git-path", state], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    }).trimEnd();
    if (existsSync(resolve(root, path)))
      throw new Error("Repository has an in-progress Git operation.");
  }
}

export function verifyDeliveryChanges(
  root: string,
  base: string,
  paths: string[],
  patch: Buffer
): string {
  const directory = mkdtempSync(join(tmpdir(), "delivery-index-"));
  const git = (args: string[], index?: string, input?: Buffer) =>
    execFileSync("git", args, {
      cwd: root,
      env: index ? { ...process.env, GIT_INDEX_FILE: index } : process.env,
      encoding: "utf8",
      stdio: "pipe",
      input,
    }).trim();
  try {
    if (getRepositoryHead(root) !== base)
      throw new Error("Repository HEAD differs from the approved base.");
    const baseTree = git(["rev-parse", `${base}^{tree}`]);
    if (git(["write-tree"]) !== baseTree)
      throw new Error("Repository already contains staged changes.");
    if (
      JSON.stringify(getWorkspaceChangedPaths(root, base)) !==
      JSON.stringify(paths)
    )
      throw new Error("Working tree paths differ from the approved changes.");

    const expectedIndex = join(directory, "expected");
    git(["read-tree", base], expectedIndex);
    git(["apply", "--cached", "--", "-"], expectedIndex, patch);
    const expectedTree = git(["write-tree"], expectedIndex);

    const actualIndex = join(directory, "actual");
    git(["read-tree", base], actualIndex);
    git(["--literal-pathspecs", "add", "--", ...paths], actualIndex);
    if (git(["write-tree"], actualIndex) !== expectedTree)
      throw new Error("Working tree content differs from the approved patch.");
    return expectedTree;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
