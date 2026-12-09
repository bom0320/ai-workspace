import { isCancel, select, text } from "@clack/prompts";
import { initializeOrganization } from "@/application/governance/index.js";
import { chooseHumanAction } from "@/infrastructure/terminal/index.js";
import { codexWorktreeModeNotice } from "@/application/governance/policy/execution/execution-system-policy.js";
import type { OrganizationInput } from "../../commands/organization/organization-input.js";

export async function collectGoalSubmission(
  defaults: Partial<OrganizationInput>
) {
  const repository =
    defaults.repositoryPath ??
    (await text({
      message: "Repository",
      defaultValue: process.cwd(),
    }));
  if (isCancel(repository)) return null;
  const objective =
    defaults.goal?.objective ??
    (await text({
      message: "Goal",
      validate: (value) => (value.trim() ? undefined : "Enter an objective."),
    }));
  if (isCancel(objective)) return null;
  const constraint = defaults.goal
    ? ""
    : await text({
        message: "Constraint (optional)",
        defaultValue: "",
      });
  if (isCancel(constraint)) return null;
  const mode =
    defaults.allowWriteProposal !== undefined
      ? defaults.allowWriteProposal
        ? "write"
        : "read"
      : await select({
          message: "Maximum scope for a future proposal",
          initialValue: "read",
          options: [
            { value: "read", label: "Read only" },
            {
              value: "write",
              label: "Allow a separately approved write proposal",
            },
          ],
        });
  if (isCancel(mode)) return null;

  const submission = {
    goal: {
      targetRepository: repository,
      objective,
      constraints:
        defaults.goal?.constraints ??
        (constraint.trim() ? [constraint] : undefined),
    },
    paths: defaults.analysisPaths,
    allowWriteProposal: mode === "write",
    sharePaths: defaults.sharePaths,
  };
  const prepared = initializeOrganization(submission);
  if (prepared.status !== "confirmation-required") return null;
  const confirm = chooseHumanAction(
    [
      "Goal Submission",
      `Repository: ${prepared.root}`,
      `Commit: ${prepared.commit}`,
      `Goal: ${submission.goal.objective}`,
      `Constraints: ${submission.goal.constraints?.join(", ") || "none"}`,
      `Staffing read access: ${prepared.readScopes.map(({ kind, path }) => (kind === "directory" ? `${path}/` : path)).join(", ")}`,
      `Review sharing: ${submission.sharePaths?.join(", ") || "none"} (subject to policy)`,
      "Initial analysis does not authorize file changes or shell commands.",
      `Execution policy read ceiling: ${prepared.executionBounds.readScopes.map(({ kind, path }) => (kind === "directory" ? `${path}/` : path)).join(", ") || "none"}`,
      `Execution policy write ceiling: ${prepared.executionBounds.writeScopes.map(({ kind, path }) => (kind === "directory" ? `${path}/` : path)).join(", ") || "none"}`,
      submission.allowWriteProposal
        ? `A separate Direction Approval can authorize changes within the confirmed execution policy. ${codexWorktreeModeNotice}`
        : "Phase B is limited to read-only work.",
      prepared.reuse
        ? "Existing compatible policies will be reused."
        : "Missing policies will be initialized within this scope. A new analysis delegation lasts 24 hours.",
    ].join("\n"),
    [
      {
        label: "Submit Goal and authorize this initial scope",
        resolve: () => ({ action: submission, binding: prepared.binding }),
      },
    ]
  );
  if (!confirm) return null;
  const result = initializeOrganization(confirm.action, confirm.receipt);
  if (result.status !== "ready") return null;
  return {
    expectedStaffingPolicyDigest: result.policyDigest,
    repositoryPath: result.root,
    goal: { ...submission.goal, targetRepository: result.root },
    sharePaths: result.sharePaths,
  };
}
