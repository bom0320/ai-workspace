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
  canComplete: false,
  delegation: {
    expiresAt: date,
    remainingExecutions: 2,
    maxTimeoutMs: 1000,
    readScopeCount: 1,
    writeScopeCount: 1,
  },
};
const pending = {
  action: "continue",
  rationale: "The assigned work can start.",
  targets: [
    {
      kind: "work",
      workItemId: "work",
      assignmentId: "assignment",
      reason: "No completed execution is recorded.",
    },
  ],
  references: [{ kind: "observation", index: 0 }],
  uncertainties: [],
};
beforeEach(() => {
  vi.mocked(prepareCeoEvaluationContext).mockReset().mockReturnValue(context);
});
afterEach(() => vi.useRealTimers());

it("binds a continue judgment to the Plan and exact Review", async () => {
  const agent = vi.fn().mockResolvedValue(pending);
  await expect(runCeoEvaluation(input, agent)).resolves.toMatchObject({
    status: "evaluated",
    action: "continue",
    planId: input.planId,
    reviewDigest: governanceDigest(input.resultReview),
  });
  expect(agent).toHaveBeenCalledExactlyOnceWith(context);
});

it.each([
  { ...pending, references: [{ kind: "observation", index: 3 }] },
  { ...pending, targets: [{ ...pending.targets[0], workItemId: "other" }] },
  { ...pending, targets: [{ ...pending.targets[0], assignmentId: "other" }] },
  { ...pending, targets: [...pending.targets, ...pending.targets] },
  { ...pending, action: "complete", targets: [] },
  { ...pending, action: "escalate" },
  { ...pending, planId: "forged" },
])("blocks unsupported judgments %#", async (candidate) => {
  await expect(
    runCeoEvaluation(input, async () => candidate)
  ).resolves.toMatchObject({
    status: "blocked",
    failure: "invalid-evaluation",
  });
});

it.each(["rework", "reassign", "escalate"] as const)(
  "allows grounded %s",
  async (action) => {
    const finding = {
      requirementId: "assignment:0:objective",
      workItemId: "work",
      assignmentId: "assignment",
      status: "unsatisfied" as const,
      description:
        "Assignment requires accessibility expertise not covered by the current role.",
      evidence: [{ sourceId: "execution" }],
    };
    const resultReview = {
      ...input.resultReview,
      status: "unsatisfied" as const,
      findings: [finding],
      observations: [
        {
          ...input.resultReview.observations![0],
          status: "failed",
          failure: action === "escalate" ? "authority" : "execution",
        },
      ],
    };
    vi.mocked(prepareCeoEvaluationContext).mockReturnValue({
      ...context,
      resultReview,
      assignments: [{ ...context.assignments[0], status: "failed" }],
    });
    await expect(
      runCeoEvaluation({ ...input, resultReview }, async () => ({
        ...pending,
        action,
        references: [
          { kind: "finding", requirementId: finding.requirementId },
          { kind: "observation", index: 0 },
        ],
      }))
    ).resolves.toMatchObject({ status: "evaluated", action });
  }
);

it("never retries failed work with continue or treats review failure as implementation failure", async () => {
  vi.mocked(prepareCeoEvaluationContext).mockReturnValue({
    ...context,
    assignments: [{ ...context.assignments[0], status: "failed" }],
  });
  await expect(
    runCeoEvaluation(input, async () => pending)
  ).resolves.toMatchObject({
    status: "blocked",
    failure: "invalid-evaluation",
  });
  const resultReview = { ...input.resultReview, failure: "timeout" as const };
  vi.mocked(prepareCeoEvaluationContext).mockReturnValue({
    ...context,
    resultReview,
  });
  await expect(
    runCeoEvaluation({ ...input, resultReview }, async () => ({
      ...pending,
      action: "rework",
    }))
  ).resolves.toMatchObject({
    status: "blocked",
    failure: "invalid-evaluation",
  });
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
