import { governanceDigest } from "@/services/governance-records/index.js";
import type { RepositoryGovernance } from "../../../records/ledger/ledger.js";
import { organizationExecutionPolicy } from "../../organization/execution-policy.js";
import {
  executionSystemPolicySchema,
  type ExecutionSystemPolicy,
} from "./repository-execution-policy.js";

export function executionPolicyRuleViolation(
  policy: ExecutionSystemPolicy
): string | undefined {
  const { rules } = organizationExecutionPolicy;
  const values = {
    ...policy.budget,
    maxDelegationDurationMs: policy.maxDelegationDurationMs,
  };
  for (const name of Object.keys(rules) as (keyof typeof rules)[]) {
    if (values[name] > rules[name])
      return `Execution Policy ${name} exceeds the Organization limit of ${rules[name]}.`;
  }
}

export function validateExecutionPolicyConfiguration(
  input: unknown
): ExecutionSystemPolicy {
  const policy = executionSystemPolicySchema.parse(input);
  const violation = executionPolicyRuleViolation(policy);
  if (violation) throw new Error(violation);
  return policy;
}

export function executionPolicyBinding(
  repositoryRoot: string,
  version: number,
  policy: ExecutionSystemPolicy | null
): string {
  return governanceDigest({
    action: "configure-execution-policy",
    repositoryRoot,
    version,
    policy,
  });
}

export function hasValidExecutionPolicyRecords(
  repositoryKey: string,
  entry: RepositoryGovernance,
  approvalIds: Set<string>,
  staffingConfirmationIds: ReadonlySet<string>,
  directionConfirmationCounts: ReadonlyMap<string, number>
): boolean {
  const policies = entry.executionPolicies ?? [];
  for (const [index, record] of policies.entries()) {
    const previous = policies[index - 1];
    if (
      record.version !== index + 1 ||
      governanceDigest(record.repositoryRoot) !== repositoryKey ||
      record.binding !==
        executionPolicyBinding(
          record.repositoryRoot,
          record.version,
          record.policy
        ) ||
      record.approval.uid !== process.getuid?.() ||
      approvalIds.has(record.approval.id) ||
      staffingConfirmationIds.has(record.approval.id) ||
      directionConfirmationCounts.has(record.approval.id) ||
      Date.parse(record.approval.confirmedAt) >
        Date.parse(record.configuredAt) ||
      (previous &&
        Date.parse(previous.configuredAt) > Date.parse(record.configuredAt))
    )
      return false;
    approvalIds.add(record.approval.id);
  }

  return true;
}
