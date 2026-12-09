export type CommitResult =
  | { status: "committed"; commitSha: string }
  | { status: "skipped" }
  | { status: "blocked" | "failed"; reason: string };

export function isValidCommitMessage(message: string): boolean {
  return (
    !/[\r\n]/.test(message) &&
    /^(feat|fix|docs|refactor|perf|test|chore)(\([^()\s:]+\))?: \S[^\r\n]*$/.test(
      message
    )
  );
}
