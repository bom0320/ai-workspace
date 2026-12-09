import { validateGoal } from "./nodes/validate-goal.js";
import { createRunPhaseA } from "./nodes/run-phase-a.js";
import { verifyHandoff } from "./nodes/verify-handoff.js";
import { createRunPhaseB } from "./nodes/run-phase-b.js";
import { buildOrganizationOutcome } from "./nodes/build-organization-outcome.js";
import { END, START, StateGraph, MemorySaver } from "@langchain/langgraph";
import { createPhaseAGraph, type PhaseAGraphOptions } from "./phase-a/index.js";
import { createPhaseBGraph, type PhaseBGraphOptions } from "./phase-b/index.js";
import {
  developmentOrganizationInput,
  developmentOrganizationState,
} from "./state.js";

export type DevelopmentOrganizationOptions = {
  phaseA?: PhaseAGraphOptions;
  phaseB?: PhaseBGraphOptions;
};

export function createDevelopmentOrganizationGraph({
  phaseA,
  phaseB,
}: DevelopmentOrganizationOptions = {}) {
  const decision = createPhaseAGraph(phaseA, "inherit");
  const execution = createPhaseBGraph(
    {
      ...phaseB,
      assignmentPlanning: phaseB?.assignmentPlanning ?? true,
      assignmentExecution: phaseB?.assignmentExecution ?? {},
      assignmentIntegration: true,
      workItemIntegration: true,
      resultReview: phaseB?.resultReview ?? true,
      ceoEvaluation: phaseB?.ceoEvaluation ?? true,
      executiveReporting: true,
      finalReview: phaseB?.finalReview ?? true,
    },
    "inherit"
  );

  return new StateGraph({
    state: developmentOrganizationState,
    input: developmentOrganizationInput,
  })
    .addNode("validate-goal", validateGoal)
    .addNode("phase-a", createRunPhaseA(decision), { subgraphs: [decision] })
    .addNode("verify-handoff", verifyHandoff)
    .addNode("phase-b", createRunPhaseB(execution), { subgraphs: [execution] })
    .addNode("organization-outcome", buildOrganizationOutcome)
    .addEdge(START, "validate-goal")
    .addConditionalEdges(
      "validate-goal",
      (s) => (s.termination ? "organization-outcome" : "phase-a"),
      ["organization-outcome", "phase-a"]
    )
    .addConditionalEdges(
      "phase-a",
      (s) =>
        s.phaseA?.completion?.status === "completed" &&
        s.phaseA.termination.status === "finished"
          ? "verify-handoff"
          : "organization-outcome",
      ["organization-outcome", "verify-handoff"]
    )
    .addConditionalEdges(
      "verify-handoff",
      (s) => (s.handoff ? "phase-b" : "organization-outcome"),
      ["phase-b", "organization-outcome"]
    )
    .addEdge("phase-b", "organization-outcome")
    .addEdge("organization-outcome", END)
    .compile({ checkpointer: new MemorySaver() })
    .withConfig({ recursionLimit: Number.MAX_SAFE_INTEGER });
}
