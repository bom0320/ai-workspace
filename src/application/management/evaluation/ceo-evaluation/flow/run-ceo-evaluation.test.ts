import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  CeoEvaluationContextError,
  prepareCeoEvaluationContext,
} from "@/application/governance/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import type { CeoEvaluationInput } from "../data-flow/input.js";
import type { CeoEvaluationContext } from "../protocol/ceo-evaluation.js";
import { ceoEvaluationTimeoutMs } from "../agent/invoke-ceo-evaluation.js";
import { runCeoEvaluation } from "./run-ceo-evaluation.js";

vi.mock("@/application/governance/index.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/application/governance/index.js")
  >()),
  prepareCeoEvaluationContext: vi.fn(),
}));

const date = "2026-01-01T00:00:00.000Z";
const handoffFixture = {
  planId: "a".repeat(64),
  handoff: {
    decision: {
      id: "decision",
      reviewId: "review",
      reviewBinding: "binding",
      approvalRecordId: "receipt",
    },
    executionDelegation: {
      id: "delegation",
      approvedDecisionId: "decision",
      repositoryRoot: "/private/repo",
      grant: {
        readPaths: ["README.md"],
        writePaths: ["README.md"],
        shellCommands: [],
        budget: { maxExecutions: 2, maxTimeoutMs: 1000 },
        expiresAt: date,
        policyVersion: 1,
      },
      status: "active",
      approvalRecordId: "receipt",
      confirmationBinding: "binding",
      approval: { id: "receipt", uid: 1, confirmedAt: date },
      issuedAt: date,
    },
  },
};

const input: CeoEvaluationInput = {
  ...handoffFixture,
  handoff: {
    ...handoffFixture.handoff,
    executionDelegation: {
      ...handoffFixture.handoff.executionDelegation,
      status: "active",
    },
  },
  resultReview: {
    planId: handoffFixture.planId,
    inputDigest: "b".repeat(64),
    status: "undetermined",
    summary: "First work item is pending.",
    findings: [],
    uncertainties: [],
    sources: [
      {
        id: "execution",
        kind: "execution",
        workItemId: "work",
        assignmentId: "assignment",
      },
    ],
    observations: [
      {
        origin: "workflow",
        status: "pending",
        workItemId: "work",
        assignmentId: "assignment",
      },
    ],
  },
};
const context: CeoEvaluationContext = {
  goal: { objective: "Display a warning" },
  approvedDirection: "Update the task UI",
  workItems: [
    { id: "work", objective: "Show warning", deliverable: "UX", dependsOn: [] },
  ],
  assignments: [
    {
      id: "assignment",
      workItemId: "work",
      specialistId: "ux",
      objective: "Display a warning",
      deliverable: "UI",
      dependsOn: [],
      status: "pending",
    },
  ],
  resultReview: input.resultReview,
  sources: [
    { id: "goal", category: "goal", availability: "available", data: {} },
    {
      id: "comparison",
      category: "comparison",
      availability: "limited",
      data: {},
    },
    { id: "review", category: "review", availability: "available", data: {} },
    { id: "metrics", category: "metrics", availability: "available", data: {} },
  ],
  limitations: ["Lifecycle duration and tokens were not measured."],
  canComplete: false,
  delegation: {
    expiresAt: date,
    remainingExecutions: 2,
    maxTimeoutMs: 1000,
    readScopeCount: 1,
    writeScopeCount: 1,
  },
};
const uncertain = {
  status: "undetermined",
  rationale: "Evidence is limited.",
  references: [],
};
const assessment = {
  summary: "The lifecycle is incomplete.",
  assessments: {
    goalAlignment: {
      status: "satisfactory",
      rationale: "The registered goal is preserved.",
      references: [{ kind: "lifecycle", sourceId: "goal" }],
    },
    decisionQuality: uncertain,
    organizationalEffectiveness: uncertain,
    executionEfficiency: {
      ...uncertain,
      references: [{ kind: "lifecycle", sourceId: "metrics" }],
    },
    governanceAndRisk: uncertain,
    outcomeReadiness: uncertain,
  },
  findings: [],
  lessonsLearned: [],
  limitations: [],
  readiness: "undetermined",
};
beforeEach(() => {
  vi.mocked(prepareCeoEvaluationContext).mockReset().mockReturnValue(context);
});
afterEach(() => vi.useRealTimers());

it("evaluates an incomplete lifecycle once and binds the output to the verified inputs", async () => {
  const agent = vi.fn().mockResolvedValue(assessment);
  await expect(runCeoEvaluation(input, agent)).resolves.toMatchObject({
    status: "evaluated",
    planId: input.planId,
    reviewDigest: governanceDigest(input.resultReview),
    contextDigest: governanceDigest(context),
    readiness: "undetermined",
    assessments: assessment.assessments,
    limitations: context.limitations,
  });
  expect(agent).toHaveBeenCalledExactlyOnceWith(context);
});

it.each([
  { ...assessment, action: "complete" },
  {
    ...assessment,
    readiness: "ready-for-review",
    assessments: {
      ...assessment.assessments,
      outcomeReadiness: {
        ...uncertain,
        status: "satisfactory",
        references: [{ kind: "lifecycle", sourceId: "review" }],
      },
    },
  },
  {
    ...assessment,
    assessments: { ...assessment.assessments, executionEfficiency: undefined },
  },
  {
    ...assessment,
    assessments: {
      ...assessment.assessments,
      decisionQuality: {
        status: "satisfactory",
        rationale: "Guess",
        references: [{ kind: "lifecycle", sourceId: "comparison" }],
      },
    },
  },
  {
    ...assessment,
    assessments: {
      ...assessment.assessments,
      goalAlignment: {
        ...assessment.assessments.goalAlignment,
        references: [{ kind: "lifecycle", sourceId: "another-plan" }],
      },
    },
  },
  {
    ...assessment,
    lessonsLearned: [
      {
        description: "Invalid source",
        references: [{ kind: "observation", index: 999 }],
      },
    ],
  },
  {
    ...assessment,
    assessments: {
      ...assessment.assessments,
      outcomeReadiness: {
        ...uncertain,
        status: "concern",
        references: [{ kind: "observation", index: 0 }],
      },
    },
  },
])("rejects invalid lifecycle output %#", async (candidate) => {
  await expect(
    runCeoEvaluation(input, async () => candidate)
  ).resolves.toMatchObject({
    status: "blocked",
    failure: "invalid-evaluation",
  });
});

it("accepts a grounded adverse lifecycle assessment and blocking finding", async () => {
  const references = [{ kind: "observation", index: 0 }];
  await expect(
    runCeoEvaluation(input, async () => ({
      ...assessment,
      readiness: "not-ready",
      assessments: {
        ...assessment.assessments,
        outcomeReadiness: {
          status: "concern",
          rationale: "Work remains pending.",
          references,
        },
      },
      findings: [
        {
          area: "outcomeReadiness",
          kind: "unresolved",
          description: "Required execution is pending.",
          references,
          blocksReadiness: true,
        },
      ],
    }))
  ).resolves.toMatchObject({ status: "evaluated", readiness: "not-ready" });
});

it("blocks cross-Plan reuse or stale sharing before invoking the agent", async () => {
  const agent = vi.fn();
  await expect(
    runCeoEvaluation({ ...input, planId: "c".repeat(64) }, agent)
  ).resolves.toMatchObject({ status: "blocked", failure: "source" });
  expect(prepareCeoEvaluationContext).not.toHaveBeenCalled();
  vi.mocked(prepareCeoEvaluationContext).mockImplementation(() => {
    throw new CeoEvaluationContextError("sharing-authority");
  });
  await expect(runCeoEvaluation(input, agent)).resolves.toMatchObject({
    status: "blocked",
    failure: "sharing-authority",
  });
  expect(agent).not.toHaveBeenCalled();
});

it("bounds evaluation time and distinguishes transport failure", async () => {
  await expect(
    runCeoEvaluation(input, async () => {
      throw new Error("transport");
    })
  ).resolves.toMatchObject({ status: "blocked", failure: "agent" });
  vi.useFakeTimers();
  const result = runCeoEvaluation(input, () => new Promise(() => {}));
  await vi.advanceTimersByTimeAsync(ceoEvaluationTimeoutMs);
  await expect(result).resolves.toMatchObject({
    status: "blocked",
    failure: "timeout",
  });
});
