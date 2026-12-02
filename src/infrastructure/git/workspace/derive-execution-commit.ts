import { execFileSync } from "node:child_process";

export function retainExecutionCommit(
  workspace: string,
  base: string,
  remaining: () => number
) {
  const git = (args: string[], input?: string) =>
    execFileSync("git", ["--no-replace-objects", ...args], {
      cwd: workspace,
      encoding: "utf8",
      stdio: "pipe",
      timeout: remaining(),
      input,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "AI Workspace",
        GIT_AUTHOR_EMAIL: "runtime@localhost",
        GIT_COMMITTER_NAME: "AI Workspace",
        GIT_COMMITTER_EMAIL: "runtime@localhost",
        GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
        GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
      },
    }).trim();
  const tree = git(["write-tree"]);
  const commit = git(
    ["-c", "commit.gpgSign=false", "commit-tree", tree, "-p", base],
    "Governed execution base\n"
  );
  // Content-addressed private ref keeps the commit reachable after worktree cleanup.
  git(["update-ref", `refs/ai-workspace/execution-bases/${commit}`, commit]);
  return commit;
}
