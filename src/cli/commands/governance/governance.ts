import { readFileSync } from "node:fs";
import {
  getStaffingSystemPolicy,
  configureHumanDelegation,
  configureExecutionSystemPolicy,
  configureStaffingSystemPolicy,
} from "@/application/governance/index.js";
import {
  confirmHumanAction,
  type HumanConfirmation,
} from "@/infrastructure/terminal/index.js";
import { formatGovernanceReview } from "../../presenters/governance/approval-review.js";

function readGovernanceCommand(args: string[]) {
  const [action, path, extra] = args;
  if (
    !["setup", "setup-execution", "delegate", "revoke", "status"].includes(
      action
    )
  )
    throw new Error("Unsupported Governance command.");
  const load = (file: string | undefined): unknown => {
    if (!file) throw new Error("JSON file is required.");
    return JSON.parse(readFileSync(file, "utf8"));
  };
  const input =
    action === "revoke" || action === "status"
      ? null
      : load(
          action === "delegate" || action === "setup-execution" ? extra : path
        );
  return { action, path, input };
}

function executeGovernanceCommand(
  command: ReturnType<typeof readGovernanceCommand>,
  receipt?: HumanConfirmation
) {
  const { action, path, input } = command;
  if (action === "setup") return configureStaffingSystemPolicy(input, receipt);
  if (action === "delegate" || action === "revoke") {
    if (!path) throw new Error("Repository is required.");
    return configureHumanDelegation(path, input, receipt);
  }
  if (action === "setup-execution") {
    if (!path) throw new Error("Repository is required.");
    return configureExecutionSystemPolicy(path, input, receipt);
  }
  if (action === "status" && path) return getStaffingSystemPolicy(path, true);
  throw new Error(
    "Use governance setup <system.json> | setup-execution <repository> <policy.json> | delegate <repository> <policy.json> | revoke <repository> | status <repository>."
  );
}

// Policy changes and revocation are separate from normal Organization runs.
export async function runGovernanceCli(args: string[]): Promise<number> {
  try {
    const command = readGovernanceCommand(args);
    let result = executeGovernanceCommand(command);
    if (
      result.status === "confirmation-required" ||
      result.status === "approval-required"
    ) {
      const review =
        result.status === "approval-required"
          ? formatGovernanceReview(result)
          : JSON.stringify(
              {
                repository: result.repositoryRoot,
                version: result.version,
                policy: result.policy,
                workerModeNotice: result.workerModeNotice,
              },
              null,
              2
            );
      const receipt = confirmHumanAction(result.binding, review);
      if (!receipt) {
        console.log(
          "Governance: rejected or interactive terminal unavailable."
        );
        return 1;
      }
      result = executeGovernanceCommand(command, receipt);
    }
    console.log(JSON.stringify(result, null, 2));
    return result.status === "ready" || result.status === "configured" ? 0 : 1;
  } catch {
    console.error(
      "Governance command failed; check configuration, trusted records and repository state."
    );
    return 1;
  }
}
