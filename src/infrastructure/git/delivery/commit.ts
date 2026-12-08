import { execFileSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";

export function stagePaths(repositoryRoot: string, paths: string[]): void {
  if (
    paths.length === 0 ||
    paths.some((path) => {
      const normalized = normalize(path);
      const target = join(repositoryRoot, path);
      return (
        (existsSync(target) && lstatSync(target).isDirectory()) ||
        !path ||
        isAbsolute(path) ||
        normalized === "." ||
        normalized === ".." ||
        normalized.startsWith(`..${sep}`)
      );
    })
  ) {
    throw new Error(
      "Cannot stage changes: non-empty repository-relative file paths are required."
    );
  }
  try {
    const staged = execFileSync(
      "git",
      ["diff", "--cached", "--name-only", "-z"],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        stdio: "pipe",
      }
    );
    if (staged.length > 0)
      throw new Error("Repository already contains staged changes.");
    execFileSync(
      "git",
      ["--literal-pathspecs", "add", "--", ...new Set(paths)],
      {
        cwd: repositoryRoot,
        stdio: "pipe",
      }
    );
  } catch (cause) {
    throw new Error(
      "Unable to stage execution changes. Existing staged changes must be committed separately.",
      { cause }
    );
  }
}

export function commitChanges(
  repositoryRoot: string,
  message: string,
  expected?: { branch: string; base: string; tree: string }
): string {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: repositoryRoot,
      encoding: "utf8",
      stdio: "pipe",
    }).trimEnd();
  try {
    if (!expected) {
      git("commit", "-m", message);
      return git("rev-parse", "HEAD");
    }
    const ref = `refs/heads/${expected.branch}`;
    const assertUnchanged = () => {
      if (
        git("symbolic-ref", "HEAD") !== ref ||
        git("rev-parse", "HEAD") !== expected.base ||
        git("write-tree") !== expected.tree
      )
        throw new Error("Staged content or HEAD changed before commit.");
    };
    assertUnchanged();
    // The object is constructed from the approved tree. A concurrent ref
    // update cannot attach it to a different parent or advance another branch.
    const signing = git(
      "config",
      "--type=bool",
      "--default=false",
      "--get",
      "commit.gpgsign"
    );
    const sha = git(
      "commit-tree",
      expected.tree,
      "-p",
      expected.base,
      ...(signing === "true" ? ["-S"] : []),
      "-m",
      message
    );
    assertUnchanged();
    git(
      "update-ref",
      "-m",
      "commit: accepted final result",
      ref,
      sha,
      expected.base
    );
    return sha;
  } catch (cause) {
    throw new Error(
      "Unable to commit execution changes. Working tree changes were preserved.",
      { cause }
    );
  }
}
