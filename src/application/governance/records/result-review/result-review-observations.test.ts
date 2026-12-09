import { expect, it } from "vitest";
import { resultReviewObservations } from "./result-review-observations.js";

it("preserves reported conflict and pending reasons without forwarding errors or unbound paths", () => {
  const source = {
    workItemId: "work",
    assignmentId: "edit",
    digest: "d".repeat(64),
  };
  const conflict = {
    source,
    expectedPaths: ["public.md", "secret.md", "unrelated.md"],
    earlierChanges: [{ path: "public.md", sources: [source] }],
    gitError: "/private/repo destructive diagnostics",
  };
  const input = {
    finalResult: {
      planId: "plan",
      status: "failed",
      failure: "patch",
      conflict,
    },
    pendingAssignments: [
      { workItemId: "work", assignmentId: "edit", reason: "dependency-failed" },
    ],
    pendingWorkItems: [{ workItemId: "work", reason: "dependency-failed" }],
  } satisfies Parameters<typeof resultReviewObservations>[0];
  const historical = {
    plan: {
      id: "plan",
      selectedWorkItemIds: ["work"],
      assignments: [{ id: "edit", workItemId: "work" }],
    },
    delegation: { id: "grant" },
    entry: {
      assignmentExecutions: [
        {
          delegationId: "grant",
          request: { planId: "plan", assignmentId: "edit" },
          result: { digest: source.digest },
          execution: { writePaths: ["public.md", "secret.md"] },
        },
      ],
    },
  } as unknown as Parameters<typeof resultReviewObservations>[1];
  const observations = resultReviewObservations(
    input,
    historical,
    [],
    (paths) => !paths.includes("secret.md")
  );
  expect(observations).toEqual([
    {
      origin: "workflow",
      assignmentId: "edit",
      workItemId: "work",
      status: "pending",
      reason: "dependency-failed",
    },
    {
      origin: "workflow",
      workItemId: "work",
      status: "pending",
      reason: "dependency-failed",
    },
    {
      origin: "workflow",
      level: "final",
      status: "failed",
      failure: "patch",
      missingWorkItemIds: ["work"],
      conflict: {
        source,
        paths: ["public.md"],
        earlierChanges: [{ path: "public.md", sources: [source] }],
      },
    },
  ]);
});

it.each([
  ["read-completed", undefined, false],
  ["read-completed", "failed", true],
  ["failed", "failed", false],
  ["failed", "denied", true],
] as const)(
  "compares recorded %s with workflow %s",
  (status, reported, disagrees) => {
    const history = {
      plan: {
        id: "plan",
        selectedWorkItemIds: ["work"],
        assignments: [{ id: "read", workItemId: "work" }],
      },
      delegation: { id: "grant" },
      entry: {},
    } as Parameters<typeof resultReviewObservations>[1];
    const observations = resultReviewObservations(
      {
        executionStatuses: reported
          ? [{ assignmentId: "read", status: reported }]
          : [],
      },
      history,
      [
        {
          id: "execution",
          kind: "execution",
          assignmentId: "read",
          workItemId: "work",
          digest: "d".repeat(64),
          content: { status },
        },
      ],
      () => true
    );
    expect(!!observations[0]?.discrepancies).toBe(disagrees);
  }
);
