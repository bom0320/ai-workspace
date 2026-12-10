export const organizationExecutionPolicy = {
  rules: {
    maxExecutions: 32,
    maxTimeoutMs: 600000,
    maxDelegationDurationMs: 4 * 60 * 60_000,
  },
  defaults: {
    budget: { maxExecutions: 8, maxTimeoutMs: 120000 },
    maxDelegationDurationMs: 60 * 60_000,
    workerMode: "codex-worktree",
    verificationCommand: "git diff --check",
  },
} as const;
