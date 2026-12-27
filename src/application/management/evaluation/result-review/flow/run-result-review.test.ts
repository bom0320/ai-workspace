import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  prepareResultReviewContext,
  ResultReviewArtifactError,
} from "@/application/governance/index.js";
import { runContextOnlyCodex } from "@/infrastructure/codex/index.js";
import type { ResultReviewInput } from "../data-flow/input.js";
import type { ResultReviewContext } from "../protocol/result-review.js";
import { resultReviewTimeoutMs } from "../agent/invoke-result-review.js";
import { validateResultReviewReferences } from "./validation/validate-result-review-references.js";
import { runResultReview } from "./run-result-review.js";

vi.mock("@/application/governance/index.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/application/governance/index.js")
  >()),
  prepareResultReviewContext: vi.fn(),
}));
vi.mock("@/infrastructure/codex/index.js", () => ({
  runContextOnlyCodex: vi.fn(),
}));

const date = "2026-01-01T00:00:00.000Z";
const input: ResultReviewInput = {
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
const context: ResultReviewContext = {
  requirements: [
    {
      id: "requirement",
      text: "Display a warning",
      workItemId: "work",
      assignmentId: "assignment",
    },
  ],
  evidence: [
    {
      id: "change",
      kind: "change",
      workItemId: "work",
      assignmentId: "assignment",
      content: { patch: "+Saved", verificationPassed: true },
    },
    {
      id: "execution",
      kind: "execution",
      workItemId: "work",
      assignmentId: "assignment",
      content: { status: "write-completed" },
    },
  ],
  limitations: [],
};
const finding = {
  requirementId: "requirement",
  status: "unsatisfied",
  description: "The patch shows confirmation and no warning.",
  evidence: [{ sourceId: "change" }],
};
const assessment = {
  status: "unsatisfied",
  summary: "The warning is missing.",
  findings: [finding],
  uncertainties: [],
};
const inputDigest = "b".repeat(64);
const shareScopeDigest = "c".repeat(64);
beforeEach(() => {
  vi.mocked(prepareResultReviewContext).mockReset().mockReturnValue({
    context,
    inputDigest,
    shareScopeDigest,
    sharingAuthorized: true,
  });
});
afterEach(() => vi.useRealTimers());

it("retains an unmet requirement even after technical verification passes", async () => {
  const agent = vi.fn().mockResolvedValue(assessment);
  const result = await runResultReview(input, agent);
  expect(result).toMatchObject({
    ...assessment,
    findings: [{ ...finding, workItemId: "work", assignmentId: "assignment" }],
    planId: input.planId,
    inputDigest,
  });
  expect(result.sources[0]).toEqual({
    id: "change",
    kind: "change",
    workItemId: "work",
    assignmentId: "assignment",
  });
});

it.each([
  [
    "unknown-requirement",
    [{ ...finding, requirementId: "invented" }],
    0,
    undefined,
  ],
  ["duplicate-requirement", [finding, finding], 1, undefined],
  [
    "unknown-evidence",
    [{ ...finding, evidence: [{ sourceId: "invented" }] }],
    0,
    0,
  ],
  [
    "duplicate-evidence",
    [{ ...finding, evidence: [finding.evidence[0], finding.evidence[0]] }],
    0,
    1,
  ],
  [
    "evidence-scope",
    [{ ...finding, evidence: [{ sourceId: "other-work" }] }],
    0,
    0,
  ],
  [
    "evidence-scope",
    [{ ...finding, evidence: [{ sourceId: "other-assignment" }] }],
    0,
    0,
  ],
])(
  "reports %s with a safe location",
  async (code, findings, findingIndex, evidenceIndex) => {
    vi.mocked(prepareResultReviewContext).mockReturnValue({
      context: {
        ...context,
        evidence: [
          ...context.evidence,
          {
            id: "other-work",
            kind: "analysis",
            workItemId: "other",
            assignmentId: "assignment",
            content: {},
          },
          {
            id: "other-assignment",
            kind: "analysis",
            workItemId: "work",
            assignmentId: "other",
            content: {},
          },
        ],
      },
      inputDigest,
      shareScopeDigest,
      sharingAuthorized: true,
    });
    const result = await runResultReview(input, async () => ({
      ...assessment,
      findings,
    }));
    expect(result).toMatchObject({
      status: "undetermined",
      failure: "invalid-reference",
      referenceIssue: {
        code,
        findingIndex,
        ...(evidenceIndex !== undefined && { evidenceIndex }),
      },
    });
    expect(JSON.stringify(result.referenceIssue)).not.toContain("invented");
  }
);

it("rejects model-supplied scope and independently verifies recorded scope", async () => {
  const wrongScope = {
    ...assessment,
    findings: [{ ...finding, workItemId: "wrong" }],
  };
  await expect(
    runResultReview(input, async () => wrongScope)
  ).resolves.toMatchObject({
    failure: "invalid-schema",
  });
  expect(
    validateResultReviewReferences(
      {
        ...wrongScope,
        status: "unsatisfied",
        findings: [{ ...wrongScope.findings[0], status: "unsatisfied" }],
      },
      context,
      "verify"
    )
  ).toMatchObject({
    failure: "invalid-reference",
    referenceIssue: { code: "requirement-scope", findingIndex: 0 },
  });
});

it("requires substantive evidence for satisfaction and prevents satisfaction for partial results", async () => {
  const satisfied = (sourceId: string) => ({
    ...assessment,
    status: "satisfied",
    findings: [{ ...finding, status: "satisfied", evidence: [{ sourceId }] }],
  });
  await expect(
    runResultReview(input, async () => satisfied("execution"))
  ).resolves.toMatchObject({
    status: "undetermined",
    failure: "insufficient-evidence",
  });
  vi.mocked(prepareResultReviewContext).mockReturnValue({
    context: { ...context, limitations: ["Required integration failed."] },
    inputDigest,
    shareScopeDigest,
    sharingAuthorized: true,
  });
  await expect(
    runResultReview(input, async () => satisfied("change"))
  ).resolves.toMatchObject({
    status: "undetermined",
    failure: "insufficient-evidence",
  });
});

it("skips the agent when evidence is unavailable or an artifact is tampered", async () => {
  const agent = vi.fn();
  vi.mocked(prepareResultReviewContext).mockReturnValue({
    context: {
      ...context,
      evidence: context.evidence.slice(1),
      limitations: ["Code is outside the sharing scope."],
    },
    inputDigest,
    shareScopeDigest,
    sharingAuthorized: true,
  });
  await expect(runResultReview(input, agent)).resolves.toMatchObject({
    status: "undetermined",
    failure: "insufficient-evidence",
    uncertainties: ["Code is outside the sharing scope."],
  });
  vi.mocked(prepareResultReviewContext).mockImplementation(() => {
    throw new ResultReviewArtifactError();
  });
  await expect(runResultReview(input, agent)).resolves.toMatchObject({
    status: "undetermined",
    failure: "artifact",
  });
  expect(agent).not.toHaveBeenCalled();
});

it("uses the context-only transport and rejects malformed agent output", async () => {
  vi.mocked(runContextOnlyCodex).mockResolvedValue({
    stdout: "invalid JSON",
    stderr: "",
    exitCode: 0,
    timedOut: false,
  });
  await expect(runResultReview(input)).resolves.toMatchObject({
    status: "undetermined",
    failure: "malformed-json",
  });
  expect(runContextOnlyCodex).toHaveBeenCalledWith(
    expect.stringContaining("ResultReviewContext:"),
    resultReviewTimeoutMs
  );
  expect(vi.mocked(runContextOnlyCodex).mock.calls[0]?.[0]).not.toContain(
    "/private/repo"
  );
});

it("times out a stalled agent without reporting a semantic failure", async () => {
  vi.useFakeTimers();
  const pending = runResultReview(input, () => new Promise(() => {}));
  await vi.advanceTimersByTimeAsync(resultReviewTimeoutMs);
  await expect(pending).resolves.toMatchObject({
    status: "undetermined",
    failure: "timeout",
  });
});

it("uses recorded authority for a matching constraint and analysis for a read deliverable", async () => {
  const authority = {
    id: "grant",
    kind: "governance" as const,
    digest: "c".repeat(64),
    content: { approvedShellCommandCount: 0 },
  };
  const readContext: ResultReviewContext = {
    requirements: [
      { id: "goal", text: "Identify the missing prerequisite" },
      { id: "constraint:0", text: "Do not request shell authority" },
    ],
    evidence: [
      authority,
      { id: "analysis", kind: "analysis", content: { prerequisite: "pnpm" } },
    ],
    limitations: [],
  };
  vi.mocked(prepareResultReviewContext).mockReturnValue({
    context: readContext,
    inputDigest,
    shareScopeDigest,
    sharingAuthorized: true,
  });
  const findings = [
    {
      requirementId: "goal",
      description: "The README analysis identifies pnpm.",
      status: "satisfied",
      evidence: [{ sourceId: "analysis" }],
    },
    {
      requirementId: "constraint:0",
      description: "The approved grant includes no shell commands.",
      status: "satisfied",
      evidence: [{ sourceId: "grant" }],
    },
  ];
  const review = { ...assessment, status: "satisfied", findings };
  await expect(
    runResultReview(input, async () => review)
  ).resolves.toMatchObject({
    status: "satisfied",
  });
  await expect(
    runResultReview(input, async () => ({
      ...review,
      findings: [
        { ...findings[0], evidence: [{ sourceId: "grant" }] },
        findings[1],
      ],
    }))
  ).resolves.toMatchObject({
    status: "undetermined",
    failure: "insufficient-evidence",
  });
  await expect(
    runResultReview(input, async () => ({
      ...review,
      findings: [
        findings[0],
        {
          ...findings[1],
          status: "undetermined",
          description:
            "The record does not cover the requested side-effect observation.",
          evidence: [],
        },
      ],
      status: "undetermined",
    }))
  ).resolves.toMatchObject({
    status: "undetermined",
    findings: expect.any(Array),
  });
  await expect(
    runResultReview(input, async () => ({
      ...review,
      findings: [findings[0]],
    }))
  ).resolves.toMatchObject({ failure: "inconsistent-assessment" });
  await expect(
    runResultReview(input, async () => ({
      ...review,
      status: "complete",
    }))
  ).resolves.toMatchObject({ failure: "invalid-schema" });
});

it("supplies the same scope boundary that derive and verify enforce", async () => {
  const eligibleContext: ResultReviewContext = {
    requirements: [
      { id: "goal", text: "Display a warning" },
      { id: "constraint:0", text: "Work within the approved scope" },
      { id: "direction", text: "Keep the existing UI" },
      { id: "work:0:deliverable", text: "A warning", workItemId: "work" },
      ...context.requirements,
      {
        id: "orphan",
        text: "Review the other assignment",
        workItemId: "work",
        assignmentId: "no-evidence",
      },
    ],
    evidence: [
      { id: "grant", kind: "governance", content: {} },
      { id: "final", level: "final", kind: "integration", content: {} },
      { id: "work-item", kind: "integration", workItemId: "work", content: {} },
      {
        id: "sibling",
        kind: "analysis",
        workItemId: "work",
        assignmentId: "sibling",
        content: {},
      },
      { id: "other-work", kind: "analysis", workItemId: "other", content: {} },
      ...context.evidence,
    ],
    limitations: [],
  };
  vi.mocked(prepareResultReviewContext).mockReturnValue({
    context: eligibleContext,
    inputDigest,
    shareScopeDigest,
    sharingAuthorized: true,
  });
  const result = await runResultReview(
    input,
    async ({ requirements, evidence }) => {
      expect(evidence).toEqual(eligibleContext.evidence);
      const global = evidence.map(({ id }) => id);
      expect(
        requirements.map(({ eligibleSourceIds }) => eligibleSourceIds)
      ).toEqual([
        global,
        global,
        global,
        ["work-item", "sibling", "change", "execution"],
        ["change", "execution"],
        [],
      ]);
      return {
        status: "undetermined",
        summary: "The other assignment has no evidence.",
        findings: [
          {
            requirementId: "work:0:deliverable",
            status: "satisfied",
            description:
              "An analysis from this Work Item supports its outcome.",
            evidence: [{ sourceId: "sibling" }],
          },
          { ...finding, status: "satisfied" },
          {
            requirementId: "orphan",
            status: "undetermined",
            description: "No evidence belongs to this assignment.",
            evidence: [],
          },
        ],
        uncertainties: [],
      };
    }
  );
  expect(result).toMatchObject({ status: "undetermined" });
  expect(result.failure).toBeUndefined();
  expect(result.findings).toHaveLength(3);
  expect(
    validateResultReviewReferences(result, eligibleContext, "verify").failure
  ).toBeUndefined();
  for (const sourceId of [
    "grant",
    "final",
    "work-item",
    "sibling",
    "other-work",
  ]) {
    const rejected = {
      ...result,
      findings: result.findings.map((entry) =>
        entry.requirementId === finding.requirementId
          ? { ...entry, evidence: [{ sourceId }] }
          : entry
      ),
    };
    for (const mode of ["derive", "verify"] as const)
      expect(
        validateResultReviewReferences(rejected, eligibleContext, mode)
      ).toMatchObject({
        failure: "invalid-reference",
        referenceIssue: {
          code: "evidence-scope",
          findingIndex: 1,
          evidenceIndex: 0,
        },
      });
  }
});
