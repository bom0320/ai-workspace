import {
  assignmentPlanningTimeoutMs,
  runCodexCEOAssignment,
} from "../ceo/codex-ceo.js";
import {
  ceoAssignmentDecisionSchema,
  type AssignmentPlanAgent,
  type AssignmentPlanningContext,
} from "../protocol/ceo.js";
import type { CreateAssignmentPlanInput } from "../data-flow/input.js";
import type { AssignmentPlanningOutput } from "../data-flow/output.js";
import {
  AssignmentRegistrationError,
  getAssignmentPlanContext,
  registerAssignmentPlan,
} from "@/application/governance/index.js";
import { executionAssignmentsSchema } from "@/contracts/management/execution-assignment.js";
import { validateAssignmentProposal } from "@/contracts/management/validate-assignment-proposal.js";

const failureReasons = {
  agent: "Assignment Planning agent failed.",
  proposal:
    "Assignment proposal did not match the selected Work Items or contract.",
  provenance:
    "Assignment Plan approval provenance or Snapshot could not be verified.",
  ledger: "Assignment Plan could not be recorded.",
};

function denied(failure: keyof typeof failureReasons) {
  return {
    status: "denied" as const,
    failure,
    reason: failureReasons[failure],
  };
}

export async function createAssignmentPlan(
  { handoff, proposal }: CreateAssignmentPlanInput,
  agent?: AssignmentPlanAgent
): Promise<AssignmentPlanningOutput> {
  const { workItems } = proposal;
  const selection = workItems.map(({ id }) => id);
  const deadline = Date.now() + assignmentPlanningTimeoutMs;
  let revision: AssignmentPlanningContext["revision"];
  for (let round = 0; round < 2; round++) {
    let context: ReturnType<typeof getAssignmentPlanContext>;
    try {
      context = getAssignmentPlanContext(handoff, proposal);
    } catch {
      return denied("provenance");
    }
    const timeoutMs = deadline - Date.now();
    if (timeoutMs <= 0) return denied("agent");
    const candidateContext: AssignmentPlanningContext = {
      ...context,
      workItems,
      ...(revision && { revision }),
      repositoryAccessGuidance: {
        read: "Choose read for analysis, research, design or review that requires no repository changes.",
        write:
          "Choose write only when the assignment objective and deliverable call for implementing or modifying repository files.",
      },
    };
    let input: unknown;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (Buffer.byteLength(JSON.stringify(candidateContext)) > 128 * 1024)
        return {
          ...denied("proposal"),
          reason: "Assignment Planning Context exceeds its size limit.",
        };
      input = await Promise.race([
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Assignment Planning timed out.")),
            timeoutMs
          );
        }),
        (agent ?? ((value) => runCodexCEOAssignment(value, timeoutMs)))(
          structuredClone(candidateContext)
        ),
      ]);
    } catch {
      return denied("agent");
    } finally {
      clearTimeout(timer);
    }
    if (Date.now() >= deadline) return denied("agent");

    const decision = ceoAssignmentDecisionSchema.safeParse(input);
    if (decision.success && decision.data.type === "blocked")
      return { ...denied("proposal"), reason: decision.data.reason };
    const parsed = executionAssignmentsSchema.safeParse(
      decision.success && decision.data.type === "propose"
        ? decision.data.assignments
        : input
    );
    if (!parsed.success) return denied("proposal");

    let reason = validateAssignmentProposal(parsed.data, workItems, {
      specialistIds: context.specialists.map(({ id }) => id),
      repositoryAccessCeilings: context.repositoryAccessCeilings,
    });
    if (!reason) {
      try {
        return {
          status: "prepared",
          plan: registerAssignmentPlan(
            handoff,
            proposal,
            parsed.data,
            selection,
            true
          ),
        };
      } catch (error) {
        if (!(error instanceof AssignmentRegistrationError))
          return denied("ledger");
        if (error.failure !== "proposal" || !error.revisionReason)
          return denied(error.failure);
        reason = error.revisionReason;
      }
    }
    revision = { previousProposal: parsed.data, reason };
  }
  return { ...denied("proposal"), reason: revision!.reason };
}
