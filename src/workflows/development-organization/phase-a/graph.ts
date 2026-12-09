import { finishPhaseA } from "./outcome.js";
import { humanDirectionReview } from "./features/governance/nodes/direction-review/human-direction-review.js";
import {
  createFinalizeDirectionReviewNode,
  type DirectionConfirmationOptions,
} from "./features/governance/nodes/direction-review/finalize-direction-review.js";
import { createRunCEOSynthesisNode } from "./features/decision-support/synthesis/nodes/run-ceo-synthesis.js";
import type { RunSynthesisOptions } from "@/application/management/decision-support/synthesis/index.js";
import type { ExecutionDelegationProposalAgent } from "@/application/governance/index.js";
import { END, START, StateGraph, MemorySaver } from "@langchain/langgraph";
import { phaseAState } from "./state.js";
import {
  createRunStaffingNode,
  type StaffingExecutionOptions,
} from "./features/analysis-assignment/nodes/run-staffing.js";
import { evaluateStaffingApproval } from "./features/governance/nodes/staffing-approval/evaluate-staffing-approval.js";
import { loadSystemPolicy } from "./features/governance/nodes/system-policy/load-system-policy.js";

import { preflightSpecialistDecisionsNode } from "./features/specialist-analysis/nodes/preflight-specialist-decisions.js";
import { executeNextSpecialist } from "./features/specialist-analysis/nodes/execute-next-specialist.js";
import { compareSpecialistDecisions } from "./features/decision-support/comparison/nodes/compare-specialist-decisions.js";
import type { AssessmentAgent } from "@/application/management/decision-support/analysis-review/index.js";
import { createAssessAnalysisNode } from "./features/decision-support/analysis-review/nodes/assess-analysis.js";
import { prepareRefinementNode } from "./features/decision-support/analysis-review/nodes/prepare-refinement.js";

import {
  routeAfterStaffingApproval,
  routeAfterSpecialistExecution,
  routeAfterComparison,
  routeAfterSynthesis,
} from "./routing.js";

export type PhaseAGraphOptions = StaffingExecutionOptions &
  DirectionConfirmationOptions & {
    expectedStaffingPolicyDigest?: string;
    directionApproval?: "joint" | "direction-only";
    synthesis?: RunSynthesisOptions;
    executionDelegationProposalAgent?: ExecutionDelegationProposalAgent;
    assessmentAgent?: AssessmentAgent;
  };

export function createPhaseAGraph(
  options: PhaseAGraphOptions = {},
  checkpoint: "standalone" | "inherit" = "standalone"
) {
  const requireHandoff = options.directionApproval !== "direction-only";

  // 1. Register Workflow Nodes
  const graph = new StateGraph(phaseAState)
    .addNode("load-system-policy", (state) => ({
      ...loadSystemPolicy(state, options.expectedStaffingPolicyDigest),
      phaseOutcome: undefined,
    }))
    .addNode("run-staffing", createRunStaffingNode(options))
    .addNode("evaluate-staffing-approval", evaluateStaffingApproval)
    .addNode("preflight-specialist-decisions", preflightSpecialistDecisionsNode)
    .addNode("execute-next-specialist", executeNextSpecialist)
    .addNode("compare-specialist-decisions", compareSpecialistDecisions)
    .addNode(
      "assess-analysis",
      createAssessAnalysisNode(options.assessmentAgent)
    )
    .addNode("prepare-refinement", (state) =>
      prepareRefinementNode(state, options.assessmentAgent)
    )
    .addNode(
      "run-ceo-synthesis",
      createRunCEOSynthesisNode(options.synthesis, {
        requireHandoff,
        executionDelegationProposalAgent:
          options.executionDelegationProposalAgent,
      })
    )
    .addNode("human-direction-review", (state) =>
      humanDirectionReview(state, requireHandoff)
    )
    .addNode(
      "finalize-direction-review",
      createFinalizeDirectionReviewNode(
        options.confirmDirection,
        requireHandoff
      )
    )
    .addNode("finish-phase-a", ({ phaseOutcome }) => ({ phaseOutcome }));

  // 2. Connect Execution Edges
  graph.addEdge(START, "load-system-policy");
  graph.addEdge("finish-phase-a", END);
  graph.addConditionalEdges(
    "load-system-policy",
    (state) =>
      state.policyLookup?.status === "ready"
        ? "run-staffing"
        : finishPhaseA("load-system-policy", state),
    ["run-staffing", "finish-phase-a"]
  );
  graph.addConditionalEdges(
    "run-staffing",
    (state) =>
      state.staffingResult?.status === "proposed"
        ? "evaluate-staffing-approval"
        : finishPhaseA("run-staffing", state),
    ["evaluate-staffing-approval", "finish-phase-a"]
  );
  graph.addConditionalEdges(
    "prepare-refinement",
    (state) =>
      state.analysisRefinement?.status === "ready"
        ? "execute-next-specialist"
        : finishPhaseA("prepare-refinement", state),
    ["execute-next-specialist", "finish-phase-a"]
  );
  graph.addConditionalEdges(
    "evaluate-staffing-approval",
    (state) => {
      const next = routeAfterStaffingApproval(state);
      return next === END
        ? finishPhaseA("evaluate-staffing-approval", state)
        : next;
    },
    ["preflight-specialist-decisions", "finish-phase-a"]
  );
  graph.addConditionalEdges(
    "preflight-specialist-decisions",
    (state) =>
      state.specialistDecisionsResult?.status === "failed"
        ? finishPhaseA("preflight-specialist-decisions", state)
        : "execute-next-specialist",
    ["finish-phase-a", "execute-next-specialist"]
  );
  // Sequential repetition and fail-fast belong to the Graph, never to a Node loop.
  graph.addConditionalEdges(
    "execute-next-specialist",
    (state) => {
      const next = routeAfterSpecialistExecution(state);
      return next === END
        ? finishPhaseA("execute-next-specialist", state)
        : next;
    },
    [
      "finish-phase-a",
      "execute-next-specialist",
      "compare-specialist-decisions",
    ]
  );
  // Stage 4 failure never enters Synthesis, and only supported analysis reaches Synthesis.
  graph.addConditionalEdges(
    "compare-specialist-decisions",
    (state) => {
      const next = routeAfterComparison(state);
      return next === END
        ? finishPhaseA("compare-specialist-decisions", state)
        : next;
    },
    ["assess-analysis", "finish-phase-a"]
  );
  graph.addConditionalEdges(
    "assess-analysis",
    (state) =>
      state.analysisAssessment?.status === "sufficient"
        ? "run-ceo-synthesis"
        : state.analysisAssessment?.status === "refinement-required"
          ? "prepare-refinement"
          : finishPhaseA("assess-analysis", state),
    ["run-ceo-synthesis", "prepare-refinement", "finish-phase-a"]
  );
  graph.addConditionalEdges(
    "run-ceo-synthesis",
    (state) => {
      const next = routeAfterSynthesis(state, requireHandoff);
      return next === END ? finishPhaseA("run-ceo-synthesis", state) : next;
    },
    ["human-direction-review", "finish-phase-a"]
  );
  graph.addConditionalEdges(
    "human-direction-review",
    (state) =>
      state.directionAction && !state.directionGovernanceResult
        ? "finalize-direction-review"
        : finishPhaseA("human-direction-review", state),
    ["finalize-direction-review", "finish-phase-a"]
  );
  graph.addConditionalEdges(
    "finalize-direction-review",
    (state) =>
      state.directionGovernanceResult?.status === "revision-requested"
        ? "run-ceo-synthesis"
        : finishPhaseA("finalize-direction-review", state),
    ["run-ceo-synthesis", "finish-phase-a"]
  );

  // No automatic retry. Memory checkpoints support only same-process Human Resume;
  // persisted Governance records remain the approval authority.
  // 3. Compile Graph
  // The finite Assignment cursor bounds repetition. LangGraph's default 25 steps
  // must not become an additional Invocation budget; callers may set a lower limit.
  return graph
    .compile(
      checkpoint === "standalone"
        ? { checkpointer: new MemorySaver() }
        : undefined
    )
    .withConfig({ recursionLimit: Number.MAX_SAFE_INTEGER });
}
