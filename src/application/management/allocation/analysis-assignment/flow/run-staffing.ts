import { assertContextBudget } from "./inspection/context-policy.js";
import { assertRepositoryMatchesSnapshot } from "@/services/repository-snapshot/index.js";

import type { StaffingSystemPolicy } from "@/contracts/governance/staffing-system-policy.js";
import type { StaffingRunResult } from "../data-flow/output.js";
import { staffingDraftSchema } from "../protocol/ceo.js";
import {
  runStaffingLoop,
  type StaffingLoopOptions,
} from "./orchestration/run-staffing-loop.js";
import { buildStaffingProposal } from "./transformation/build-staffing-proposal.js";
import {
  prepareProposalInput,
  validateProposal,
  ProposalPolicyError,
  coversStaffingDelegation,
} from "./validation/validate-proposal.js";

import type { RunStaffingOptions } from "../data-flow/input.js";

export async function runStaffing(
  options: RunStaffingOptions
): Promise<StaffingRunResult> {
  let runOptions: StaffingLoopOptions;
  let systemPolicy: StaffingSystemPolicy;
  try {
    ({ runOptions, systemPolicy } = prepareProposalInput(options));
  } catch {
    return {
      status: "failed",
      failure: "invalid-input",
      reason: "Invalid Harness System Policy or run inputs.",
      rounds: 0,
    };
  }

  let accepted: StaffingRunResult | undefined;
  const result = await runStaffingLoop(
    runOptions,
    options.checkDelegation
      ? (candidate) => {
          const finalized = finalizeProposal(candidate, systemPolicy);
          if (finalized.status === "failed") return finalized;
          if (
            !runOptions.assignmentConstraints ||
            !coversStaffingDelegation(
              candidate.draft,
              runOptions.assignmentConstraints
            )
          )
            return {
              status: "failed",
              failure: "delegation-scope",
              rounds: candidate.rounds,
              reason:
                "Proposal exceeds the current delegated Specialist, Context or analysis budget. Propose a covered alternative that preserves the Human Goal and Constraints, or escalate if none is possible.",
            };
          accepted = finalized;
        }
      : undefined
  );
  if (result.status !== "proposed") return result;
  return accepted ?? finalizeProposal(result, systemPolicy);
}

function finalizeProposal(
  result: Extract<
    Awaited<ReturnType<typeof runStaffingLoop>>,
    { status: "proposed" }
  >,
  systemPolicy: StaffingSystemPolicy
): StaffingRunResult {
  const { state, rounds } = result;
  const drift = (): StaffingRunResult => ({
    status: "failed",
    failure: "snapshot-drift",
    reason: "Repository no longer matches the staffing Run Snapshot.",
    rounds,
  });
  try {
    assertRepositoryMatchesSnapshot(state.snapshot);
  } catch {
    return drift();
  }
  try {
    const draft = staffingDraftSchema.parse(result.draft);
    const inspectedFiles = validateProposal(
      draft,
      {
        goal: state.context.goal,
        snapshot: state.snapshot,
        files: state.files,
        fileTree: state.context.repository.fileTree,
      },
      systemPolicy
    );
    // Preserve the actual CEO metadata/projection budget independently of the
    // assignment budget. No reconstructed inspection state is needed elsewhere.
    assertContextBudget({ ...state.context, inspectedFiles });
    assertRepositoryMatchesSnapshot(state.snapshot);
    const proposal = buildStaffingProposal(
      draft,
      state.context.goal,
      state.snapshot
    );
    assertRepositoryMatchesSnapshot(state.snapshot);
    return {
      status: "proposed",
      proposal,
      rounds,
    };
  } catch (error) {
    try {
      assertRepositoryMatchesSnapshot(state.snapshot);
    } catch {
      return drift();
    }
    // Policy diagnostics below contain no supplied paths, content or root.
    return {
      status: "failed",
      failure: "policy-validation",
      reason:
        error instanceof ProposalPolicyError
          ? error.message
          : "Staffing proposal validation failed.",
      rounds,
    };
  }
}
