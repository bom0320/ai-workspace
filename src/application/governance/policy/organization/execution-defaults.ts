export const executionDefaults = {
  budget: { maxExecutions: 8, maxTimeoutMs: 120000 },
  maxDelegationDurationMs: 60 * 60_000,
  workerMode: "codex-worktree",
  verificationCommand: "git diff --check",
} as const;
