import { realpathSync } from "node:fs";
import {
  END,
  START,
  StateGraph,
  MemorySaver,
  isGraphInterrupt,
} from "@langchain/langgraph";
import { verifyPhaseBHandoff } from "@/application/governance/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { createPhaseAGraph, type PhaseAGraphOptions } from "./phase-a/index.js";
import { createPhaseBGraph, type PhaseBGraphOptions } from "./phase-b/index.js";
import { phaseATermination, phaseBTermination } from "./routing.js";
import {
  developmentOrganizationInput,
  developmentOrganizationState,
} from "./state.js";
import type { OrganizationOutcome } from "./contracts/organization-outcome.js";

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
    .addNode("validate-goal", ({ goal, repositoryPath }) => {
      const reset = {
        outcome: undefined,
        phaseA: undefined,
        phaseB: undefined,
        handoff: undefined,
        phaseAEndedAt: undefined,
        phaseBStartedAt: undefined,
        termination: undefined,
        startedAt: performance.now(),
      };
      try {
        const root = realpathSync(repositoryPath);
        if (realpathSync(goal.targetRepository) !== root)
          throw new Error("Repository mismatch.");
        return { ...reset, repositoryPath: root };
      } catch {
        return {
          ...reset,
          termination: {
            stage: "validate-goal",
            status: "blocked" as const,
            reason:
              "Goal and workflow repository must refer to the same accessible directory.",
          },
        };
      }
    })
    .addNode(
      "phase-a",
      async ({ goal, repositoryPath }, config) => {
        try {
          return {
            phaseA: await decision.invoke({
              goal: { ...goal, targetRepository: repositoryPath },
              repositoryPath,
            }),
            phaseAEndedAt: performance.now(),
          };
        } catch (error) {
          if (isGraphInterrupt(error)) throw error;
          const checkpoint =
            config && (await decision.getState(config).catch(() => undefined));
          return {
            ...(checkpoint && {
              phaseA:
                checkpoint.values as import("./phase-a/index.js").PhaseAState,
            }),
            phaseAEndedAt: performance.now(),
            termination: {
              stage: "phase-a",
              status: "failed" as const,
              reason: "Phase A execution failed unexpectedly.",
            },
          };
        }
      },
      { subgraphs: [decision] }
    )
    .addNode("verify-handoff", ({ goal, repositoryPath, phaseA: state }) => {
      const handoff = state?.phaseACompletion;
      if (handoff?.status !== "completed")
        return { termination: phaseATermination(state!) };
      try {
        const verified = verifyPhaseBHandoff(handoff);
        if (
          verified.snapshot.repositoryRoot !== repositoryPath ||
          governanceDigest(verified.context.goal) !==
            governanceDigest({ ...goal, targetRepository: repositoryPath })
        )
          throw new Error("Handoff belongs to another Goal.");
        return { handoff, phaseBStartedAt: performance.now() };
      } catch {
        return {
          termination: {
            stage: "verify-handoff",
            status: "blocked" as const,
            reason:
              "Phase B requires a current joint approval for this Goal and repository.",
          },
        };
      }
    })
    .addNode(
      "phase-b",
      async ({ handoff }, config) => {
        try {
          return { phaseB: await execution.invoke({ handoff: handoff! }) };
        } catch (error) {
          if (isGraphInterrupt(error)) throw error;
          const checkpoint =
            config && (await execution.getState(config).catch(() => undefined));
          return {
            ...(checkpoint && {
              phaseB:
                checkpoint.values as import("./phase-b/index.js").PhaseBState,
            }),
            termination: {
              stage: "phase-b",
              status: "failed" as const,
              reason: "Phase B execution failed unexpectedly.",
            },
          };
        }
      },
      { subgraphs: [execution] }
    )
    .addNode("organization-outcome", (state) => {
      const b = state.phaseB;
      const end = performance.now();
      const acceptance = b?.finalReviewResult?.status;
      const result: OrganizationOutcome = {
        termination: state.termination ?? phaseBTermination(b!),
        acceptance:
          acceptance === "accepted" ||
          acceptance === "rejected" ||
          acceptance === "deferred"
            ? acceptance
            : "unresolved",
        goalStatus:
          b?.resultReview?.status === "unsatisfied"
            ? "unsatisfied"
            : b?.resultReview?.status === "satisfied" &&
                !b.resultReview.failure &&
                b.executiveReport?.status === "reported" &&
                b.executiveReport.facts.canComplete
              ? "satisfied"
              : "undetermined",
        phaseB: state.handoff ? "started" : "not-started",
        elapsedMs: {
          total: Math.round(end - state.startedAt!),
          ...(state.phaseAEndedAt !== undefined && {
            phaseA: Math.round(state.phaseAEndedAt - state.startedAt!),
          }),
          ...(state.phaseBStartedAt !== undefined && {
            phaseB: Math.round(end - state.phaseBStartedAt),
          }),
        },
      };
      return { outcome: result };
    })
    .addEdge(START, "validate-goal")
    .addConditionalEdges(
      "validate-goal",
      (s) => (s.termination ? "organization-outcome" : "phase-a"),
      ["organization-outcome", "phase-a"]
    )
    .addConditionalEdges(
      "phase-a",
      (s) => (s.termination ? "organization-outcome" : "verify-handoff"),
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
