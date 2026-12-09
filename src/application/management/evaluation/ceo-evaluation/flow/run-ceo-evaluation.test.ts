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
const assessment = {
  summary: "The lifecycle is incomplete.",
  findings: [
    {
      area: "goalAlignment",
      kind: "achievement",
      description: "The registered goal is preserved.",
      sourceIds: ["L1"],
    },
  ],
  limitations: ["Decision quality is undetermined with the available records."],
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
    findings: [{ ...assessment.findings[0], sourceIds: ["goal"] }],
    limitations: [...context.limitations, ...assessment.limitations],
  });
  expect(agent).toHaveBeenCalledExactlyOnceWith({
    ...context,
    sources: context.sources.map((source, index) => ({
      ...source,
      id: `L${index + 1}`,
    })),
  });
});

it.each([
  ["malformed-json", "not JSON"],
  ["invalid-schema", { ...assessment, readiness: "ready-for-review" }],
  [
    "invalid-reference",
    {
      ...assessment,
      findings: [{ ...assessment.findings[0], sourceIds: ["another-plan"] }],
    },
    { code: "unknown-source", findingIndex: 0, sourceIndex: 0 },
  ],
  [
    "invalid-reference",
    {
      ...assessment,
      findings: [{ ...assessment.findings[0], sourceIds: ["L1", "L1"] }],
    },
    { code: "duplicate-source", findingIndex: 0, sourceIndex: 1 },
  ],
  [
    "insufficient-evidence",
    {
      ...assessment,
      findings: [
        {
          ...assessment.findings[0],
          area: "decisionQuality",
          sourceIds: ["L2"],
        },
      ],
    },
  ],
])(
  "reports %s without retaining the raw response",
  async (failure, candidate, referenceIssue?) => {
    await expect(
      runCeoEvaluation(input, async () => candidate)
    ).resolves.toMatchObject({
      status: "blocked",
      failure,
      ...(referenceIssue && { referenceIssue }),
    });
  }
);

it("reports a limitation without blocking evaluation when sources are limited", async () => {
  await expect(
    runCeoEvaluation(input, async () => ({
      ...assessment,
      findings: [
        {
          area: "decisionQuality",
          kind: "improvement",
          description: "Preserve the decision rationale.",
          sourceIds: ["L2"],
        },
      ],
    }))
  ).resolves.toMatchObject({ status: "evaluated" });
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
