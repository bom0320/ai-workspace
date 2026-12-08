import { runContextOnlyCodex } from "@/infrastructure/codex/index.js";
import { beforeEach, expect, it, vi } from "vitest";
import {
  AssignmentRegistrationError,
  getAssignmentPlanContext,
  registerAssignmentPlan,
} from "@/application/governance/index.js";
import { createAssignmentPlan } from "./create-assignment-plan.js";

vi.mock("@/application/governance/index.js", () => ({
  AssignmentRegistrationError: class extends Error {
    constructor(public readonly failure: "provenance" | "proposal" | "ledger") {
      super("Private Ledger path");
    }
  },
  getAssignmentPlanContext: vi.fn(),
  registerAssignmentPlan: vi.fn(),
}));

vi.mock("@/infrastructure/codex/index.js", () => ({
  runContextOnlyCodex: vi.fn(),
}));

const handoff = {} as Parameters<typeof createAssignmentPlan>[0]["handoff"];
const workItem = {
  id: "work",
  objective: "Analyze",
  deliverable: "Findings",
  dependsOn: [],
};
const proposal = {
  status: "proposed" as const,
  approvedDecisionId: "decision",
  workItems: [workItem],
};
const input = { handoff, proposal, selectedWorkItemIds: ["work"] };
const assignment = {
  id: "review",
  workItemId: "work",
  specialistId: "reviewer",
  repositoryAccessCeiling: "read",
  objective: "Analyze",
  deliverable: "Findings",
  dependsOn: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getAssignmentPlanContext).mockReturnValue({
    analysis: {
      goal: {
        objective: "Review login",
        targetRepository: "example",
        constraints: ["Preserve behavior"],
      },
      approvedDecision: {
        id: "decision",
        reviewId: "review",
        reviewBinding: "binding",
        approvalRecordId: "approval",
      },
      synthesis: {
        direction: { text: "Clarify login behavior", sources: [] },
        rationale: [],
        alternatives: [],
        tradeoffs: [],
        risks: [],
        unresolvedIssues: [],
        humanReviewItems: [],
      },
      decisions: [
        {
          specialistId: "reviewer",
          recommendation: "Preserve the retry path",
          evidence: [],
          risks: [],
          uncertainty: [],
        },
      ],
      comparison: { status: "skipped", reason: "insufficient-decisions" },
      assignments: [
        {
          assignmentId: "analysis",
          objective: "Study retry behavior",
          specialistId: "reviewer",
        },
      ],
    },
    executionLimits: {
      readScopes: [],
      writeScopes: [],
      shellCommands: [],
      maxExecutions: 2,
      remainingExecutions: 2,
      maxTimeoutMs: 5000,
      expiresAt: "2030-01-01T00:00:00Z",
    },
    specialists: [{ id: "reviewer", role: "Review", objective: "Analyze" }],
    repositoryAccessCeilings: ["read"],
  });
});

it("classifies agent failures without exposing internal detail", async () => {
  const agent = vi.fn().mockRejectedValue(new Error("/private/repository"));
  const result = await createAssignmentPlan(input, agent);
  expect(result).toMatchObject({ status: "denied", failure: "agent" });
  expect(JSON.stringify(result)).not.toContain("/private/repository");
  expect(registerAssignmentPlan).not.toHaveBeenCalled();
});

it("rejects invalid proposals before registration", async () => {
  const result = await createAssignmentPlan(input, async () => [
    { ...assignment, dependsOn: ["unknown"] },
  ]);
  expect(result).toMatchObject({ status: "denied", failure: "proposal" });
  expect(registerAssignmentPlan).not.toHaveBeenCalled();
});

it("does not call the agent when the current approval cannot be resolved", async () => {
  vi.mocked(getAssignmentPlanContext).mockImplementation(() => {
    throw new Error("Snapshot drift");
  });
  const agent = vi.fn();
  await expect(createAssignmentPlan(input, agent)).resolves.toMatchObject({
    status: "denied",
    failure: "provenance",
  });
  expect(agent).not.toHaveBeenCalled();
});

it.each(["provenance", "proposal", "ledger"] as const)(
  "retains sanitized %s failures from registration",
  async (failure) => {
    vi.mocked(registerAssignmentPlan).mockImplementation(() => {
      throw new AssignmentRegistrationError(failure);
    });
    const result = await createAssignmentPlan(input, async () => [assignment]);
    expect(result).toMatchObject({ status: "denied", failure });
    expect(JSON.stringify(result)).not.toContain("Private Ledger path");
  }
);

it("rejects an unknown Specialist before writing the Plan", async () => {
  await expect(
    createAssignmentPlan(input, async () => [
      { ...assignment, specialistId: "invented" },
    ])
  ).resolves.toMatchObject({ status: "denied", failure: "proposal" });
  expect(registerAssignmentPlan).not.toHaveBeenCalled();
});

const rationale = {
  specialist: "Knows login flows",
  access: "Analysis only",
  dependencies: [],
};

it("uses the default Context-only CEO with the verified analysis and registers its candidate", async () => {
  const assignments = [
    {
      ...assignment,
      rationale,
      contextRequest: {
        readScopes: [{ kind: "file", path: "README.md" }],
        initialReadPaths: ["README.md"],
      },
    },
  ];
  vi.mocked(runContextOnlyCodex).mockResolvedValue({
    stdout: JSON.stringify({ type: "propose", assignments }),
    stderr: "",
    exitCode: 0,
    timedOut: false,
  });
  await expect(createAssignmentPlan(input)).resolves.toMatchObject({
    status: "prepared",
  });
  const [prompt] = vi.mocked(runContextOnlyCodex).mock.calls[0]!;
  const context = JSON.parse(prompt.split("AssignmentPlanningContext:\n")[1]!);
  expect(context.analysis).toMatchObject({
    goal: { objective: "Review login" },
    synthesis: { direction: { text: "Clarify login behavior" } },
    decisions: [{ recommendation: "Preserve the retry path" }],
    assignments: [{ assignmentId: "analysis" }],
  });
  expect(context.workItems).toEqual([workItem]);
  expect(registerAssignmentPlan).toHaveBeenCalledExactlyOnceWith(
    handoff,
    proposal,
    assignments,
    ["work"],
    true
  );
});

it("does not register an explicit block or mismatched dependency rationale", async () => {
  await expect(
    createAssignmentPlan(input, async () => ({
      type: "blocked",
      reason: "The work items do not expose the required API contract.",
    }))
  ).resolves.toMatchObject({
    status: "denied",
    reason: "The work items do not expose the required API contract.",
  });
  await expect(
    createAssignmentPlan(input, async () => [
      assignment,
      { ...assignment, id: "follow-up", dependsOn: ["review"], rationale },
    ])
  ).resolves.toMatchObject({ status: "denied", failure: "proposal" });
  expect(registerAssignmentPlan).not.toHaveBeenCalled();
});

it("accepts different structurally valid dependencies for the same access combination", async () => {
  const context = getAssignmentPlanContext(handoff, proposal);
  vi.mocked(getAssignmentPlanContext).mockReturnValue({
    ...context,
    repositoryAccessCeilings: ["read", "write"],
  });
  const proposalFor = (dependsOn: string[]) => [
    assignment,
    {
      ...assignment,
      id: "implement",
      repositoryAccessCeiling: "write",
      objective: "Implement the approved API",
      deliverable: "API responses",
      dependsOn,
      rationale: {
        specialist: "API experience",
        access: "Needs source changes",
        dependencies: dependsOn.map((assignmentId) => ({
          assignmentId,
          reason: "Requires review findings",
          requiredDeliverable: "Findings",
        })),
      },
    },
  ];
  const securityRequirements = {
    ...assignment,
    id: "security-requirements",
    objective: "Analyze security requirements",
  };
  const finalReview = {
    ...assignment,
    id: "implementation-review",
    objective: "Review the implemented API",
    dependsOn: ["implement"],
    rationale: {
      ...rationale,
      dependencies: [
        {
          assignmentId: "implement",
          reason: "Review the implementation's behavior",
          requiredDeliverable: "Changed API code",
        },
      ],
    },
  };
  for (const candidate of [
    proposalFor(["review"]),
    proposalFor([]),
    [
      ...proposalFor(["review", "security-requirements"]),
      securityRequirements,
      finalReview,
    ],
  ]) {
    await expect(
      createAssignmentPlan(input, async () => candidate)
    ).resolves.toMatchObject({ status: "prepared" });
    expect(registerAssignmentPlan).toHaveBeenLastCalledWith(
      handoff,
      proposal,
      candidate,
      ["work"],
      true
    );
  }
});

it("revises one rejected candidate with the original work and failure reason", async () => {
  const invalid = { ...assignment, specialistId: "unapproved" };
  const agent = vi
    .fn()
    .mockResolvedValueOnce([invalid])
    .mockResolvedValueOnce([assignment]);
  expect((await createAssignmentPlan(input, agent)).status).toBe("prepared");
  expect(agent).toHaveBeenCalledTimes(2);
  expect(agent.mock.calls[1][0]).toMatchObject({
    workItems: [workItem],
    revision: {
      previousProposal: [invalid],
      reason: expect.stringContaining("Specialist"),
    },
  });
});

it("does not request a revision when current Governance cannot be verified", async () => {
  const existing = vi.mocked(getAssignmentPlanContext).getMockImplementation()!(
    handoff,
    proposal
  );
  vi.mocked(getAssignmentPlanContext)
    .mockReturnValueOnce(existing)
    .mockImplementationOnce(() => {
      throw new Error("Governance changed");
    });
  const agent = vi
    .fn()
    .mockResolvedValue([{ ...assignment, specialistId: "unapproved" }]);
  await expect(createAssignmentPlan(input, agent)).resolves.toMatchObject({
    status: "denied",
    failure: "provenance",
  });
  expect(agent).toHaveBeenCalledOnce();
  expect(registerAssignmentPlan).not.toHaveBeenCalled();
});
