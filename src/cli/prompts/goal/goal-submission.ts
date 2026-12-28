import { isCancel, text } from "@clack/prompts";
import { initializeOrganization } from "@/application/governance/index.js";
import { chooseHumanAction } from "@/infrastructure/terminal/index.js";
import { codexWorktreeModeNotice } from "@/application/governance/policy/repository/execution/repository-execution-policy.js";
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
  const submission = {
    goal: {
      targetRepository: repository,
      objective,
      constraints:
        defaults.goal?.constraints ??
        (constraint.trim() ? [constraint] : undefined),
    },
    paths: defaults.analysisPaths,
    sharePaths: defaults.sharePaths,
  };
  let result = initializeOrganization(submission);
  if (result.status === "confirmation-required") {
    const prepared = result;
    const delegation = prepared.analysisDelegation;
    const confirm = chooseHumanAction(
      [
        "Governance Approval",
        `Repository: ${prepared.root}`,
        `Commit: ${prepared.commit}`,
        `Goal: ${submission.goal.objective}`,
        `Constraints: ${submission.goal.constraints?.join(", ") || "none"}`,
        `Staffing read access: ${prepared.readScopes.map(({ kind, path }) => (kind === "directory" ? `${path}/` : path)).join(", ")}`,
        `Analysis delegation initial invocation limit: ${delegation.maxAgentInvocations}`,
        `Analysis delegation total invocation limit: ${delegation.maxTotalAnalysisInvocations ?? delegation.maxAgentInvocations}`,
        "durationMs" in delegation
          ? `New analysis delegation validity: ${delegation.durationMs / (60 * 60_000)} hours from issuance`
          : `Existing analysis delegation expires at: ${delegation.expiresAt}`,
        `Review sharing: ${submission.sharePaths?.join(", ") || "none"} (subject to policy)`,
        "Initial analysis does not authorize file changes or shell commands.",
        `Execution policy read ceiling: ${prepared.executionBounds.readScopes.map(({ kind, path }) => (kind === "directory" ? `${path}/` : path)).join(", ") || "none"}`,
        `Execution policy write ceiling: ${prepared.executionBounds.writeScopes.map(({ kind, path }) => (kind === "directory" ? `${path}/` : path)).join(", ") || "none"}`,
        `Execution policy verification commands: ${prepared.executionPolicy.shellCommands.join(", ") || "none"}`,
        "The organization proposes the execution permissions it needs after analysis. Direction Approval is required before any execution delegation is issued.",
        ...(prepared.executionPolicy.workerMode
          ? [codexWorktreeModeNotice]
          : []),
        prepared.renewal
          ? "The expired analysis delegation will be renewed with the same scope and budgets."
          : "Missing policies or delegation will be initialized within the confirmed terms.",
      ].join("\n"),
      [
        {
          label: "Approve the proposed policies and delegation",
          resolve: () => ({ action: submission, binding: prepared.binding }),
        },
      ]
    );
    if (!confirm) return null;
    result = initializeOrganization(confirm.action, confirm.receipt);
  }
  if (result.status !== "ready") return null;
  return {
    expectedStaffingPolicyDigest: result.policyDigest,
    repositoryPath: result.root,
    goal: { ...submission.goal, targetRepository: result.root },
    sharePaths: result.sharePaths,
  };
}
